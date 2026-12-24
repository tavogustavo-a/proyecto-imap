"""API Partner propia de la tienda.

Montada en /api/partner/v1. Autenticación JWT firmada (itsdangerous) con las
credenciales de usuario de la tienda. Seguridad: interruptor global, lista
blanca de IPs (exactas o CIDR) y límites de uso por usuario.

La documentación (/api/partner/v1/docs/) se genera EN VIVO desde la base de
datos: productos con stock, botones de Códigos (solo nombres), límites y
estado. Cualquier cambio en botones o productos se refleja solo, sin editar
nada a mano.

Envelope de respuestas:
  éxito → {"data": ...}
  error → {"error": {"code": "...", "message": "..."}}
"""

from __future__ import annotations

import hmac
import re
import secrets
import threading
import time
from collections import deque
from datetime import datetime
from functools import wraps

from flask import Blueprint, current_app, flash, jsonify, redirect, render_template, request, session, url_for
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash

from app.extensions import db
from app.models.user import LinkedProject, User
from app.store.partner_hwid import is_hwid_token, normalize_hwid_token, verified_hwid_from_request
from app.store.models import StoreSetting

partner_api_bp = Blueprint('partner_api_bp', __name__)

# ---------------------------------------------------------------------------
# Configuración y límites (documentados en /docs/)
# ---------------------------------------------------------------------------

PARTNER_SETTING_KEY = 'partner_api_settings'

ACCESS_TOKEN_MAX_AGE = 30 * 60          # 30 minutos
REFRESH_TOKEN_MAX_AGE = 7 * 24 * 3600   # 7 días

LIMIT_PURCHASES_PER_MIN = 30   # cuentas compradas por minuto (igual que MP)
LIMIT_CART_LINES = 20          # líneas por pedido (igual que MP)
LIMIT_CODES_PER_MIN = 60       # consultas de códigos por minuto
LIMIT_CODES_HWID_PER_MIN = 6000  # Cambios plataformas: solo buzón BD, muchas conexiones
LIMIT_GENERAL_PER_MIN = 120    # peticiones generales por minuto
LIMIT_AUTH_PER_MIN = 10        # intentos de login por IP y minuto

_SALT_ACCESS = 'partner-api-access'
_SALT_REFRESH = 'partner-api-refresh'


def _csrf_exempt(func):
    """API externa con Bearer: sin CSRF de sesión."""
    func._csrf_exempt = True
    return func


# ---------------------------------------------------------------------------
# Ajustes (interruptor + lista blanca de IPs) en StoreSetting
# ---------------------------------------------------------------------------

def get_partner_settings():
    import json

    row = StoreSetting.query.filter_by(key=PARTNER_SETTING_KEY).first()
    data = {}
    if row and row.value:
        try:
            data = json.loads(row.value)
        except (ValueError, TypeError):
            data = {}
    enabled = bool(data.get('enabled', True))
    raw_wl = data.get('ip_whitelist') or []
    if not isinstance(raw_wl, list):
        raw_wl = []
    return {'enabled': enabled, 'ip_whitelist': _coerce_ip_bindings(raw_wl)}


def drop_partner_ips_for_user_ids(user_ids) -> int:
    """Quita de la lista blanca las IPs de usuarios que se van a borrar. No hace commit."""
    import json

    ids = set()
    for raw in user_ids or []:
        try:
            ids.add(int(raw))
        except (TypeError, ValueError):
            continue
    if not ids:
        return 0
    settings = get_partner_settings()
    kept = []
    removed = 0
    for entry in settings.get('ip_whitelist') or []:
        try:
            uid = int(entry.get('user_id') or 0)
        except (TypeError, ValueError):
            uid = 0
        if uid in ids:
            removed += 1
            continue
        kept.append(entry)
    if not removed:
        return 0
    row = StoreSetting.query.filter_by(key=PARTNER_SETTING_KEY).first()
    if row is None:
        return 0
    row.value = json.dumps(
        {'enabled': bool(settings.get('enabled', True)), 'ip_whitelist': kept},
        ensure_ascii=False,
    )
    db.session.add(row)
    return removed


def save_partner_settings(enabled, ip_whitelist):
    import json

    payload = json.dumps(
        {'enabled': bool(enabled), 'ip_whitelist': list(ip_whitelist)},
        ensure_ascii=False,
    )
    row = StoreSetting.query.filter_by(key=PARTNER_SETTING_KEY).first()
    if row is None:
        row = StoreSetting(key=PARTNER_SETTING_KEY, value=payload)
        db.session.add(row)
    else:
        row.value = payload
    db.session.commit()


def upsert_partner_ip_for_user(user, ip_raw):
    """Añade o actualiza una IP vinculada a ese usuario en Documentación API."""
    if not user:
        return None, "Falta el usuario dueño."
    bound = _bind_ip_entry({
        'ip': ip_raw,
        'user_id': user.id,
        'username': user.username,
    })
    if not bound or not bound.get('user_id'):
        return None, "IP o rango CIDR no válido."
    settings = get_partner_settings()
    cleaned = []
    seen = set()
    for entry in settings.get('ip_whitelist') or []:
        existing = _bind_ip_entry(entry)
        if not existing or not existing.get('ip'):
            continue
        if existing['ip'] == bound['ip']:
            bound['allow_codes'] = existing.get('allow_codes', True)
            bound['allow_licenses'] = existing.get('allow_licenses', True)
            continue
        if existing['ip'] in seen:
            continue
        seen.add(existing['ip'])
        cleaned.append(existing)
    cleaned.append(bound)
    save_partner_settings(settings.get('enabled', True), cleaned)
    return bound, None


def partner_ips_for_user(user):
    """IPs de Documentación API vinculadas a este usuario (en orden de lista)."""
    if not user:
        return []
    try:
        uid = int(user.id)
    except (TypeError, ValueError):
        return []
    ips = []
    seen = set()
    for entry in get_partner_settings().get('ip_whitelist') or []:
        bound = _bind_ip_entry(entry)
        if not bound or bound.get('user_id') != uid:
            continue
        ip = bound.get('ip')
        if not ip or ip in seen:
            continue
        seen.add(ip)
        ips.append(ip)
    return ips


def _entry_ip(entry):
    if isinstance(entry, dict):
        return str(entry.get('ip') or '').strip()
    return str(entry or '').strip()


def _scope_flag(raw, key):
    """Sin la clave, el permiso queda activo (entradas viejas siguen sirviendo)."""
    if not isinstance(raw, dict) or key not in raw:
        return True
    return bool(raw.get(key))


def _entry_scopes(raw):
    return {
        'allow_codes': _scope_flag(raw, 'allow_codes'),
        'allow_licenses': _scope_flag(raw, 'allow_licenses'),
    }


def _coerce_ip_bindings(raw_list):
    """Normaliza la lista guardada a IP, dueño y permisos de códigos/licencias."""
    out = []
    seen = set()
    for raw in raw_list or []:
        if isinstance(raw, dict):
            ip = str(raw.get('ip') or '').strip()
            uid = raw.get('user_id')
            uname = str(raw.get('username') or '').strip()
            try:
                uid = int(uid) if uid not in (None, '', 0, '0') else None
            except (TypeError, ValueError):
                uid = None
            scopes = _entry_scopes(raw)
        else:
            ip = str(raw or '').strip()
            uid, uname = None, ''
            scopes = _entry_scopes({})
        if not ip or ip in seen:
            continue
        seen.add(ip)
        item = {'ip': ip, 'user_id': uid, 'username': uname}
        item.update(scopes)
        out.append(item)
    return out


def _bind_ip_entry(raw):
    """Valida IP/CIDR y resuelve el usuario dueño. None si la IP no es válida."""
    if isinstance(raw, dict):
        ip = _normalize_ip_entry(raw.get('ip'))
        uid = raw.get('user_id')
        uname = str(raw.get('username') or '').strip()
    else:
        ip = _normalize_ip_entry(raw)
        uid, uname = None, ''
    if not ip:
        return None
    user = None
    if uid not in (None, '', 0, '0'):
        try:
            user = User.query.get(int(uid))
        except (TypeError, ValueError):
            user = None
    if user is None and uname:
        user = User.query.filter_by(username=uname).first()
    if user is not None and getattr(user, 'parent_id', None):
        parent = User.query.get(user.parent_id)
        if parent:
            user = parent
    scopes = _entry_scopes(raw if isinstance(raw, dict) else {})
    if user:
        bound = {'ip': ip, 'user_id': int(user.id), 'username': user.username}
    else:
        bound = {'ip': ip, 'user_id': None, 'username': uname}
    bound.update(scopes)
    return bound


def _partner_ip_bind_users():
    """Usuarios principales habilitados (no sub-usuarios) para vincular una IP."""
    rows = (
        User.query.filter(User.parent_id.is_(None))
        .order_by(User.username.asc())
        .all()
    )
    out = []
    for u in rows:
        if getattr(u, 'enabled', True) is False:
            continue
        out.append({'id': int(u.id), 'username': u.username, 'full_name': getattr(u, 'full_name', None) or ''})
    return out


def _whitelist_owner_is_enabled(entry, enabled_cache=None):
    """False si no hay dueño o el usuario está apagado (Observador / admin)."""
    if not isinstance(entry, dict):
        return False
    uid = entry.get('user_id')
    if uid in (None, '', 0, '0'):
        return False
    try:
        uid = int(uid)
    except (TypeError, ValueError):
        return False
    if enabled_cache is not None and uid in enabled_cache:
        return enabled_cache[uid]
    user = User.query.get(uid)
    ok = bool(user and getattr(user, 'enabled', True))
    if enabled_cache is not None:
        enabled_cache[uid] = ok
    return ok


def _normalize_ip_entry(raw):
    """IP exacta, rango CIDR o token de lista blanca; None si no es válido."""
    import ipaddress

    s = str(raw or '').strip()
    if not s:
        return None
    hwid = normalize_hwid_token(s)
    if hwid:
        return hwid
    try:
        if '/' in s:
            return str(ipaddress.ip_network(s, strict=False))
        return str(ipaddress.ip_address(s))
    except ValueError:
        return None


def _allowlist_token_matches(token, client_ip, hwid=None):
    import ipaddress

    token = str(token or '').strip()
    if not token:
        return False
    token_hwid = normalize_hwid_token(token)
    if not token_hwid and len(token) > 64:
        token_hwid = normalize_hwid_token(token[:64])
    presented = normalize_hwid_token(hwid) if hwid else None
    if token_hwid and presented:
        if len(token_hwid) == len(presented):
            try:
                return hmac.compare_digest(token_hwid, presented)
            except (TypeError, ValueError):
                return token_hwid == presented
        return token_hwid == presented
    try:
        ip = ipaddress.ip_address(str(client_ip).strip())
    except ValueError:
        return False
    try:
        if '/' in token:
            return ip in ipaddress.ip_network(token, strict=False)
        if is_hwid_token(token) or token_hwid:
            return False
        return ip == ipaddress.ip_address(token)
    except ValueError:
        return False


def _ip_allowed(client_ip, whitelist, hwid=None):
    if not whitelist:
        return False
    enabled_cache = {}
    for entry in whitelist:
        if isinstance(entry, dict) and not entry.get('user_id'):
            continue
        token = _entry_ip(entry)
        if not token:
            continue
        if _allowlist_token_matches(token, client_ip, hwid) and _whitelist_owner_is_enabled(
            entry, enabled_cache
        ):
            return True
    return False


def _ip_allowed_for_user(client_ip, whitelist, user, hwid=None):
    """La entrada debe estar en la lista, vinculada a ese usuario y el usuario encendido."""
    if not user:
        return False
    if getattr(user, 'enabled', True) is False:
        return False
    try:
        uid = int(user.id)
    except (TypeError, ValueError):
        return False
    scoped = []
    for entry in whitelist or []:
        if not isinstance(entry, dict):
            continue
        try:
            if int(entry.get('user_id') or 0) == uid:
                scoped.append(entry)
        except (TypeError, ValueError):
            continue
    return _ip_allowed(client_ip, scoped, hwid=hwid)


def _ip_bound_to_disabled_owner(client_ip, whitelist, hwid=None):
    """True si la entrada coincide pero el dueño está apagado."""
    cache = {}
    for entry in whitelist or []:
        token = _entry_ip(entry)
        if not token:
            continue
        if _allowlist_token_matches(token, client_ip, hwid) and not _whitelist_owner_is_enabled(
            entry, cache
        ):
            return True
    return False


def _allowlist_status(user=None):
    """ok | owner_disabled | ip_not_allowed"""
    settings = get_partner_settings()
    wl = settings.get('ip_whitelist') or []
    ip = _client_ip()
    hwid = verified_hwid_from_request()
    if user is not None:
        if getattr(user, 'enabled', True) is False:
            return 'owner_disabled'
        if _ip_allowed_for_user(ip, wl, user, hwid=hwid):
            return 'ok'
        if _ip_bound_to_disabled_owner(ip, wl, hwid=hwid):
            return 'owner_disabled'
        return 'ip_not_allowed'
    if _ip_allowed(ip, wl, hwid=hwid):
        return 'ok'
    if _ip_bound_to_disabled_owner(ip, wl, hwid=hwid):
        return 'owner_disabled'
    return 'ip_not_allowed'


def _allowlist_error_tuple(status):
    if status == 'ok':
        return None
    if status == 'owner_disabled':
        return (
            jsonify(
                {
                    'error': (
                        'El usuario dueño de esta IP está apagado. '
                        'La IP no funciona en la API hasta que un administrador lo encienda.'
                    ),
                    'code': 'owner_disabled',
                }
            ),
            403,
        )
    return (
        jsonify(
            {
                'error': (
                    'Esta IP no está autorizada para usar la API. '
                    'El administrador debe vincularla a un usuario en Documentación API.'
                ),
                'code': 'ip_not_allowed',
            }
        ),
        403,
    )


def _allowlist_partner_err(status):
    if status == 'ok':
        return None
    if status == 'owner_disabled':
        return _err(
            'owner_disabled',
            'El usuario dueño de esta IP está apagado. La IP no funciona en la API hasta que lo enciendan.',
            403,
        )
    return _err('ip_not_allowed', 'Esta IP no está autorizada para usar la API.', 403)


def partner_external_ip_forbidden(user=None):
    """403 JSON para APIs de códigos/licencias si la IP no está en Documentación API."""
    return _allowlist_error_tuple(_allowlist_status(user))


def user_ip_scope_allowed(user, scope):
    """La IP del cliente debe estar vinculada a ese usuario y con ese permiso marcado."""
    if user is None or scope not in ('codes', 'licenses'):
        return False
    key = 'allow_licenses' if scope == 'licenses' else 'allow_codes'
    settings = get_partner_settings()
    scoped = []
    for entry in settings.get('ip_whitelist') or []:
        if not isinstance(entry, dict):
            continue
        if entry.get(key, True):
            scoped.append(entry)
    return _ip_allowed_for_user(
        _client_ip(), scoped, user, hwid=verified_hwid_from_request()
    )


def partner_external_scope_forbidden(user, scope):
    """403 si la IP no está, o está pero sin el permiso de códigos o de licencias."""
    denied = partner_external_ip_forbidden(user)
    if denied is not None:
        return denied
    if user_ip_scope_allowed(user, scope):
        return None
    label = 'licencias' if scope == 'licenses' else 'códigos'
    return (
        jsonify(
            {
                'error': (
                    f'Esta IP no tiene permiso de {label} para ese usuario. '
                    'Márcalo en IPs permitidas.'
                ),
                'code': 'scope_not_allowed',
            }
        ),
        403,
    )


def _client_ip():
    from app.api import get_client_ip

    return get_client_ip()


# ---------------------------------------------------------------------------
# Envelope y errores
# ---------------------------------------------------------------------------

def _ok(data, status=200, message=None):
    body = {'success': True, 'data': data}
    if message:
        body['message'] = message
    return jsonify(body), status


def _err(code, message, status, extra=None):
    body = {'success': False, 'error': {'code': code, 'message': message}}
    if extra:
        body['error'].update(extra)
    return jsonify(body), status


# ---------------------------------------------------------------------------
# Límites de uso (memoria del proceso)
# ---------------------------------------------------------------------------

_rl_lock = threading.Lock()
_rl_buckets = {}


def _rate_limit(bucket, limit, weight=1, window=60):
    """True si la petición cabe en la ventana; False si excede el límite."""
    now = time.time()
    with _rl_lock:
        dq = _rl_buckets.setdefault(bucket, deque())
        while dq and dq[0][0] <= now - window:
            dq.popleft()
        used = sum(w for _, w in dq)
        if used + weight > limit:
            return False
        dq.append((now, weight))
    return True


# ---------------------------------------------------------------------------
# Tokens (itsdangerous, firmados con SECRET_KEY)
# ---------------------------------------------------------------------------

def _serializer(salt):
    return URLSafeTimedSerializer(current_app.config['SECRET_KEY'], salt=salt)


def _pw_fingerprint(user):
    import hashlib

    return hashlib.sha256((user.password or '').encode('utf-8')).hexdigest()[:16]


def _issue_tokens(user):
    payload = {'uid': int(user.id), 'pw': _pw_fingerprint(user)}
    return (
        _serializer(_SALT_ACCESS).dumps(payload),
        _serializer(_SALT_REFRESH).dumps(payload),
    )


def _user_from_token(token, salt, max_age):
    """(user, None) o (None, 'token_expired'|'token_invalid')."""
    try:
        payload = _serializer(salt).loads(token, max_age=max_age)
    except SignatureExpired:
        return None, 'token_expired'
    except BadSignature:
        return None, 'token_invalid'
    try:
        uid = int(payload.get('uid') or 0)
    except (TypeError, ValueError):
        uid = 0
    user = User.query.get(uid) if uid else None
    if not user or not user.enabled:
        return None, 'token_invalid'
    if _pw_fingerprint(user) != payload.get('pw'):
        # Cambió la contraseña: los tokens anteriores dejan de valer.
        return None, 'token_invalid'
    return user, None


# ---------------------------------------------------------------------------
# Guardia común (interruptor + IP + Bearer + límites)
# ---------------------------------------------------------------------------

def _gate_error():
    """Interruptor global + lista blanca de IPs. None si todo bien."""
    settings = get_partner_settings()
    if not settings['enabled']:
        return _err('api_disabled', 'La API está desactivada por el administrador.', 503)
    return _allowlist_partner_err(_allowlist_status())


def partner_auth_required(func=None, *, rate_bucket='gen', rate_limit=None):
    """Bearer + IP/HWID de siempre. rate_bucket separa el aviso del buzón del resto."""
    if rate_limit is None:
        rate_limit = LIMIT_GENERAL_PER_MIN

    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            gate = _gate_error()
            if gate is not None:
                return gate
            auth = request.headers.get('Authorization') or ''
            token = auth[7:].strip() if auth.lower().startswith('bearer ') else ''
            if not token:
                return _err('auth_required', 'Falta el token Bearer (Authorization).', 401)
            user, terr = _user_from_token(token, _SALT_ACCESS, ACCESS_TOKEN_MAX_AGE)
            if terr:
                msg = (
                    'El token de acceso expiró; usa /auth/token/refresh/.'
                    if terr == 'token_expired'
                    else 'Token inválido.'
                )
                return _err(terr, msg, 401)
            if _is_store_subuser(user):
                return _subuser_api_forbidden()
            scoped = _allowlist_partner_err(_allowlist_status(user))
            if scoped is not None:
                return scoped
            if not _partner_currency_or_none(user):
                return _partner_no_currency_error()
            if not _rate_limit(f'{rate_bucket}:{user.id}', rate_limit):
                return _err('rate_limited', 'Demasiadas peticiones; espera un momento.', 429)
            request.partner_user = user
            return f(user, *args, **kwargs)

        return wrapper

    if func is not None and callable(func):
        return decorator(func)
    return decorator


def _is_admin_session():
    """Solo el usuario admin configurado, y solo si no es sub-usuario."""
    if not session.get('logged_in'):
        return False
    user = _session_docs_user()
    if not user or getattr(user, 'parent_id', None) is not None:
        return False
    admin_name = (current_app.config.get('ADMIN_USER') or 'admin').strip()
    return (user.username or '').strip() == admin_name


def _is_store_subuser(user):
    """Sub-usuario de tienda (tiene padre). La API Partner de compra sigue siendo del principal."""
    if not user:
        return False
    parent_id = getattr(user, 'parent_id', None)
    if parent_id is None:
        return False
    try:
        return int(parent_id) != int(user.id)
    except (TypeError, ValueError):
        return True


def _subuser_api_forbidden():
    return _err(
        'forbidden',
        'Los sub-usuarios no pueden usar la API Partner. Usa el usuario principal.',
        403,
    )


def _partner_currency_or_none(user):
    """COP/USD efectivo del usuario (o del padre). Sin ese cuadrado la API no aplica."""
    from app.store.routes import catalog_products_for_store_user

    _, tipo = catalog_products_for_store_user(user)
    if tipo in ('USD', 'COP'):
        return tipo
    return None


def _partner_no_currency_error():
    return _err(
        'forbidden',
        'Tu usuario no tiene tipo de precio COP o USD; la API Partner no está disponible.',
        403,
    )


def _partner_saldo_payload(user, tipo=None, saldo_cop=None, saldo_usd=None):
    """Saldo solo en la moneda del cuadrado (nunca las dos a la vez)."""
    tipo = tipo or _partner_currency_or_none(user)
    if tipo == 'USD':
        val = float(user.saldo_usd or 0) if saldo_usd is None else float(saldo_usd or 0)
    elif tipo == 'COP':
        val = float(user.saldo_cop or 0) if saldo_cop is None else float(saldo_cop or 0)
    else:
        return None
    return {'currency': tipo, 'saldo': val}


VINCULO_PRODUCT = 'vinculo'


def user_by_master_token(token):
    """Usuario dueño de ese token, sin revelar si el valor existe por tiempos distintos."""
    import secrets

    token = (token or '').strip()
    if not token:
        return None
    found = None
    for user in User.query.filter(User.master_token.isnot(None)).all():
        stored = (user.master_token or '').strip()
        if stored and secrets.compare_digest(stored, token):
            found = user
    return found


def owner_scope_flags(user):
    """Permisos de códigos y licencias marcados en las IPs de ese usuario."""
    if not user:
        return False, False, False
    try:
        uid = int(user.id)
    except (TypeError, ValueError):
        return False, False, False
    allow_codes = False
    allow_licenses = False
    found = False
    for entry in (get_partner_settings() or {}).get('ip_whitelist') or []:
        if not isinstance(entry, dict):
            continue
        try:
            if int(entry.get('user_id') or 0) != uid:
                continue
        except (TypeError, ValueError):
            continue
        found = True
        allow_codes = allow_codes or bool(entry.get('allow_codes', True))
        allow_licenses = allow_licenses or bool(entry.get('allow_licenses', True))
    return found, allow_codes, allow_licenses


def _scope_label(allow_codes, allow_licenses):
    if allow_codes and allow_licenses:
        return 'Códigos · Licencias'
    if allow_codes:
        return 'Códigos'
    if allow_licenses:
        return 'Licencias'
    return 'Sin permiso'


def _vinculo_payload(project, *, include_token=False):
    _found, allow_codes, allow_licenses = owner_scope_flags(user_by_master_token(project.token))
    data = {
        'id': project.id,
        'name': project.name or '',
        'allow_codes': allow_codes,
        'allow_licenses': allow_licenses,
        'access_label': _scope_label(allow_codes, allow_licenses),
        'url': project.url or '',
    }
    if include_token:
        data['token'] = project.token or ''
    return data


def _session_docs_user():
    uid = session.get('user_id')
    if uid:
        user = User.query.get(uid)
        if user:
            return user
    uname = (session.get('username') or '').strip()
    if uname:
        return User.query.filter_by(username=uname).first()
    return None


# ---------------------------------------------------------------------------
# Sombras de sesión: reutilizar el checkout interno tal cual
# ---------------------------------------------------------------------------

class _session_as_user:
    """Presta la sesión al usuario del token y la restaura al salir."""

    def __init__(self, user):
        self.user = user
        self.snapshot = None

    def __enter__(self):
        self.snapshot = dict(session)
        session['username'] = self.user.username
        session['user_id'] = self.user.id
        session['logged_in'] = True

    def __exit__(self, exc_type, exc, tb):
        session.clear()
        session.update(self.snapshot or {})
        if not self.snapshot:
            session.modified = False
        return False


def _flask_response_payload(resp):
    """(json, status) de una respuesta Flask o tupla (resp, status)."""
    status = 200
    body = resp
    if isinstance(resp, tuple):
        body = resp[0]
        if len(resp) > 1:
            try:
                status = int(resp[1])
            except (TypeError, ValueError):
                status = 200
    else:
        status = getattr(resp, 'status_code', 200)
    data = body.get_json(silent=True) if hasattr(body, 'get_json') else None
    return (data or {}), status


# ---------------------------------------------------------------------------
# Autenticación
# ---------------------------------------------------------------------------

@partner_api_bp.route('/auth/token/', methods=['POST'])
@_csrf_exempt
def partner_auth_token():
    gate = _gate_error()
    if gate is not None:
        return gate
    if not _rate_limit(f'auth:{_client_ip()}', LIMIT_AUTH_PER_MIN):
        return _err('rate_limited', 'Demasiados intentos de login; espera un minuto.', 429)
    data = request.get_json(silent=True) or {}
    username = str(data.get('username') or '').strip()
    password = str(data.get('password') or '')
    if not username or not password:
        return _err('bad_request', 'Envía username y password.', 400)
    user = User.query.filter_by(username=username).first()
    if not user or not user.enabled or not check_password_hash(user.password, password):
        return _err('invalid_credentials', 'Usuario o contraseña incorrectos.', 401)
    if _is_store_subuser(user):
        return _subuser_api_forbidden()
    scoped = _allowlist_partner_err(_allowlist_status(user))
    if scoped is not None:
        return scoped
    tipo = _partner_currency_or_none(user)
    if not tipo:
        return _partner_no_currency_error()
    access, refresh = _issue_tokens(user)
    return _ok(
        {
            'tokens': {'access': access, 'refresh': refresh},
            'expires_in': ACCESS_TOKEN_MAX_AGE,
            'refresh_expires_in': REFRESH_TOKEN_MAX_AGE,
            'user': {'id': user.id, 'username': user.username, 'currency': tipo},
        }
    )


@partner_api_bp.route('/auth/token/refresh/', methods=['POST'])
@_csrf_exempt
def partner_auth_token_refresh():
    gate = _gate_error()
    if gate is not None:
        return gate
    data = request.get_json(silent=True) or {}
    refresh = str(data.get('refresh') or '').strip()
    if not refresh:
        return _err('bad_request', 'Envía el token refresh.', 400)
    user, terr = _user_from_token(refresh, _SALT_REFRESH, REFRESH_TOKEN_MAX_AGE)
    if terr:
        msg = (
            'El refresh expiró; vuelve a iniciar sesión en /auth/token/.'
            if terr == 'token_expired'
            else 'Refresh inválido.'
        )
        return _err(terr, msg, 401)
    if _is_store_subuser(user):
        return _subuser_api_forbidden()
    scoped = _allowlist_partner_err(_allowlist_status(user))
    if scoped is not None:
        return scoped
    access, new_refresh = _issue_tokens(user)
    return _ok({'access': access, 'refresh': new_refresh, 'expires_in': ACCESS_TOKEN_MAX_AGE})


@partner_api_bp.route('/auth/token/verify/', methods=['POST'])
@_csrf_exempt
def partner_auth_token_verify():
    """Comprueba si un access o refresh sigue válido."""
    gate = _gate_error()
    if gate is not None:
        return gate
    data = request.get_json(silent=True) or {}
    token = str(data.get('token') or data.get('access') or '').strip()
    if not token:
        return _err('bad_request', 'Envía token.', 400)
    user, terr = _user_from_token(token, _SALT_ACCESS, ACCESS_TOKEN_MAX_AGE)
    if user and not terr:
        return _ok({'valid': True, 'kind': 'access', 'user': {'id': user.id, 'username': user.username}})
    user, terr = _user_from_token(token, _SALT_REFRESH, REFRESH_TOKEN_MAX_AGE)
    if user and not terr:
        return _ok({'valid': True, 'kind': 'refresh', 'user': {'id': user.id, 'username': user.username}})
    return _err(terr or 'token_invalid', 'Token inválido o expirado.', 401)


@partner_api_bp.route('/me/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_me(user):
    tipo = _partner_currency_or_none(user)
    saldo = _partner_saldo_payload(user, tipo=tipo)
    balance = saldo['saldo'] if saldo else 0.0
    return _ok(
        {
            'user': {
                'id': user.id,
                'username': user.username,
                'email': getattr(user, 'email', None) or None,
                'currency': tipo,
                'currency_prefix': tipo,
                'saldo': balance,
                'balance': balance,
            }
        }
    )


# ---------------------------------------------------------------------------
# Tienda: productos con stock (en vivo)
# ---------------------------------------------------------------------------

def _license_row_for_product(product_id):
    from app.store.models import License

    return License.query.filter_by(product_id=int(product_id), enabled=True).first()


def _product_payload(product, tipo, with_stock=True, both_currencies=False):
    from app.store.routes_licencias import _compute_public_sellable_stock_for_product

    lic = _license_row_for_product(product.id)
    price_cop = max(
        0.0,
        float(product.price_cop or 0) - float(getattr(product, 'discount_cop_extra', 0) or 0),
    )
    price_usd = max(
        0.0,
        float(product.price_usd or 0) - float(getattr(product, 'discount_usd_extra', 0) or 0),
    )
    item = {
        'id': product.id,
        'name': product.name,
        'description': (product.description or '')[:500],
        'term_days': getattr(lic, 'license_term_days', None) if lic else None,
        'month_to_month': bool(getattr(lic, 'month_to_month', False)) if lic else False,
        'renewal': {
            'customer_account': bool(getattr(lic, 'renew_customer_account', False)) if lic else False,
            'inventory_search': True,
        },
    }
    if tipo in ('USD', 'COP'):
        item['currency'] = tipo
        item['price'] = round(price_usd if tipo == 'USD' else price_cop, 2)
    if both_currencies:
        item['price_cop'] = round(price_cop, 2)
        item['price_usd'] = round(price_usd, 2)
    if with_stock:
        try:
            item['stock'] = int(_compute_public_sellable_stock_for_product(product) or 0)
        except Exception:
            item['stock'] = 0
    return item


@partner_api_bp.route('/store/products/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_store_products(user):
    from app.store.routes import catalog_products_for_store_user

    products, tipo = catalog_products_for_store_user(user)
    q = (request.args.get('q') or '').strip().lower()
    out = []
    for p in products:
        if q and q not in (p.name or '').lower():
            continue
        out.append(_product_payload(p, tipo))
    return _ok({'currency': tipo or None, 'products': out})


# ---------------------------------------------------------------------------
# Tienda: compras (reutiliza el checkout interno completo)
# ---------------------------------------------------------------------------

def _normalize_purchase_items(raw_items):
    """Convierte items del partner al formato interno del checkout."""
    items = []
    total_accounts = 0
    for it in raw_items:
        if not isinstance(it, dict):
            return None, 0, 'Cada ítem debe ser un objeto JSON.'
        pid = it.get('product_id', it.get('plan_id', it.get('id')))
        try:
            pid = int(pid)
        except (TypeError, ValueError):
            return None, 0, 'Ítem sin product_id válido.'
        row = {'id': pid}
        if it.get('es_renovar_cuenta_cliente') or it.get('renew_customer_account'):
            row['es_renovar_cuenta_cliente'] = True
            row['cantidad'] = 1
            for src, dst in (
                ('customer_email', 'customer_email'),
                ('customer_password', 'customer_password'),
                ('customer_credential', 'customer_credential'),
            ):
                if it.get(src) is not None:
                    row[dst] = it.get(src)
            total_accounts += 1
        else:
            ren_ids = it.get('renovacion_account_ids') or it.get('renewal_account_ids') or []
            if isinstance(ren_ids, list) and ren_ids:
                clean = []
                for x in ren_ids:
                    try:
                        clean.append(int(x))
                    except (TypeError, ValueError):
                        continue
                if clean:
                    row['renovacion_account_ids'] = clean
                    row['cantidad'] = len(clean)
                    total_accounts += len(clean)
                    items.append(row)
                    continue
            try:
                qty = int(it.get('quantity', it.get('cantidad', 1)) or 1)
            except (TypeError, ValueError):
                qty = 1
            qty = max(1, qty)
            row['cantidad'] = qty
            total_accounts += qty
        items.append(row)
    return items, total_accounts, None


def _execute_partner_purchase(user, raw_items):
    from app.store.routes import _acquire_checkout_lock, _procesar_pago_core, _user_can_purchase_in_store

    if not _user_can_purchase_in_store(user):
        return _err(
            'forbidden',
            'Tu cuenta solo puede visualizar la tienda. No puedes comprar ni reservar.',
            403,
        )
    if not isinstance(raw_items, list) or not raw_items:
        return _err('bad_request', 'Envía items: [{product_id, quantity, ...}].', 400)
    if len(raw_items) > LIMIT_CART_LINES:
        return _err(
            'cart_limit',
            f'Máximo {LIMIT_CART_LINES} líneas por pedido.',
            400,
        )
    items, total_accounts, verr = _normalize_purchase_items(raw_items)
    if verr:
        return _err('bad_request', verr, 400)
    if total_accounts > LIMIT_PURCHASES_PER_MIN:
        return _err(
            'cart_limit',
            f'Máximo {LIMIT_PURCHASES_PER_MIN} cuentas por pedido.',
            400,
        )
    if not _rate_limit(f'buy:{user.id}', LIMIT_PURCHASES_PER_MIN, weight=total_accounts):
        return _err(
            'rate_limited',
            f'Límite de {LIMIT_PURCHASES_PER_MIN} cuentas por minuto alcanzado; espera e inténtalo de nuevo.',
            429,
        )

    lock = _acquire_checkout_lock(user.id)
    if lock is None:
        return _err('checkout_busy', 'Ya hay un pago en proceso; espera a que termine.', 429)
    try:
        request._cached_json = ({'productos': items}, {'productos': items})
        with _session_as_user(user):
            resp = _procesar_pago_core()
    finally:
        lock.release()

    payload, status = _flask_response_payload(resp)
    if payload.get('success'):
        tipo = _partner_currency_or_none(user)
        saldo = _partner_saldo_payload(
            user,
            tipo=tipo,
            saldo_cop=payload.get('new_saldo_cop'),
            saldo_usd=payload.get('new_saldo_usd'),
        )
        assigned = payload.get('cuentas_asignadas') or []
        return _ok(
            {
                'cuentas_asignadas': assigned,
                'purchases': assigned,
                'saldo': saldo or {'currency': tipo, 'saldo': 0.0},
                'balance': (saldo or {}).get('saldo'),
                'currency': tipo,
            }
        )
    extra = {}
    for k in ('renovacion_perdidas',):
        if payload.get(k):
            extra['detail'] = {k: payload.get(k)}
    return _err(
        'purchase_failed',
        payload.get('error') or 'No se pudo procesar la compra.',
        status if status >= 400 else 400,
        extra=extra or None,
    )


def _parse_cart_items_from_mp(data):
    """Acepta items de carrito MP ({plan_id, quantity}) o de tienda ({product_id})."""
    raw = data.get('items') or data.get('productos')
    if isinstance(raw, list) and raw:
        return raw
    plan_id = data.get('plan_id') or data.get('product_id')
    if plan_id is None:
        return None
    customers = data.get('customers')
    if isinstance(customers, list) and customers:
        return [{'product_id': plan_id, 'quantity': len(customers)}]
    qty = data.get('quantity') or data.get('cantidad') or 1
    return [{'product_id': plan_id, 'quantity': qty}]


def _partner_cart_preview(user, raw_items):
    from app.store.routes import catalog_products_for_store_user, _user_can_purchase_in_store

    if not isinstance(raw_items, list) or not raw_items:
        return _err('bad_request', 'Envía items: [{plan_id, quantity}].', 400)
    if len(raw_items) > LIMIT_CART_LINES:
        return _err('cart_limit', f'Máximo {LIMIT_CART_LINES} líneas por pedido.', 400)
    items, total_accounts, verr = _normalize_purchase_items(raw_items)
    if verr:
        return _err('bad_request', verr, 400)
    if total_accounts > LIMIT_PURCHASES_PER_MIN:
        return _err('cart_limit', f'Máximo {LIMIT_PURCHASES_PER_MIN} cuentas por pedido.', 400)

    products, tipo = catalog_products_for_store_user(user)
    by_id = {int(p.id): p for p in products}
    saldo = _partner_saldo_payload(user, tipo=tipo) or {'saldo': 0.0, 'currency': tipo}
    balance = float(saldo.get('saldo') or 0)
    lines = []
    total_price = 0.0
    stock_ok = True
    for row in items:
        pid = int(row['id'])
        qty = int(row.get('cantidad') or 1)
        product = by_id.get(pid)
        if product is None:
            return _err('not_found', f'El producto {pid} no está en tu catálogo.', 404)
        payload = _product_payload(product, tipo)
        unit = float(payload.get('price') or 0)
        stock = int(payload.get('stock') or 0)
        line_ok = stock >= qty
        if not line_ok:
            stock_ok = False
        line_total = round(unit * qty, 2)
        total_price += line_total
        lines.append(
            {
                'plan_id': pid,
                'product_id': pid,
                'plan_name': product.name,
                'platform_name': product.name,
                'quantity': qty,
                'unit_price': unit,
                'line_total': line_total,
                'stock': stock,
                'stock_sufficient': line_ok,
                'currency': tipo,
            }
        )
    total_price = round(total_price, 2)
    balance_ok = balance + 1e-9 >= total_price
    can_buy = bool(_user_can_purchase_in_store(user) and stock_ok and balance_ok)
    return _ok(
        {
            'lines': lines,
            'summary': {
                'line_count': len(lines),
                'total_accounts': total_accounts,
                'total_price': total_price,
                'balance': balance,
                'balance_after': round(balance - total_price, 2) if balance_ok else balance,
                'stock_sufficient': stock_ok,
                'balance_sufficient': balance_ok,
                'can_checkout': can_buy,
                'can_confirm': can_buy,
                'currency': tipo,
            },
        }
    )


@partner_api_bp.route('/store/purchases/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_store_purchases(user):
    data = request.get_json(silent=True) or {}
    raw_items = data.get('items') or data.get('productos') or []
    return _execute_partner_purchase(user, raw_items)


# ---------------------------------------------------------------------------
# Tienda: renovaciones
# ---------------------------------------------------------------------------

@partner_api_bp.route('/store/renewals/search/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_store_renewals_search(user):
    from app.store.routes import _lookup_store_renewal_accounts, _parse_renewal_email_tokens

    data = request.get_json(silent=True) or {}
    raw = str(data.get('q') or data.get('emails') or data.get('cuentas') or '').strip()
    if not raw:
        return _err('bad_request', 'Envía q con uno o más correos a renovar.', 400)
    emails = _parse_renewal_email_tokens(raw)
    if not emails:
        return _err('bad_request', 'No se encontraron correos en el texto.', 400)
    with _session_as_user(user):
        renewable, rejected = _lookup_store_renewal_accounts(emails)
    return _ok({'renewable': renewable, 'rejected': rejected})


# ---------------------------------------------------------------------------
# Tienda: reportes de cuentas (issues)
# ---------------------------------------------------------------------------

def _find_partner_account(user, account_id=None, email=None):
    from app.store.models import LicenseAccount

    qry = LicenseAccount.query.filter(
        LicenseAccount.assigned_to_user_id == int(user.id),
        LicenseAccount.status.in_(('assigned', 'sold')),
    )
    if account_id:
        try:
            qry = qry.filter(LicenseAccount.id == int(account_id))
        except (TypeError, ValueError):
            return None
    elif email:
        em = str(email).strip().lower()
        qry = qry.filter(db.func.lower(LicenseAccount.email) == em)
    else:
        return None
    return qry.order_by(LicenseAccount.assigned_at.desc().nullslast()).first()


@partner_api_bp.route('/store/issues/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_store_issues_list(user):
    from app.store.license_report_photos import (
        LicenseReportPhoto,
        ensure_report_photos_schema,
        photo_to_dict,
    )

    ensure_report_photos_schema()
    rows = (
        LicenseReportPhoto.query.filter_by(reporter_user_id=int(user.id))
        .order_by(LicenseReportPhoto.id.desc())
        .limit(100)
        .all()
    )
    issues = []
    for p in rows:
        item = photo_to_dict(p)
        item['platform'] = 'store'
        issues.append(item)
    return _ok({'issues': issues})


@partner_api_bp.route('/store/issues/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_store_issues_create(user):
    """Reporta una cuenta comprada. multipart/form-data con imagen opcional."""
    from app.store.license_report_photos import create_report_photo
    from app.store.store_event_notify import notify_admins_app
    from app.utils.timezone import utc_to_colombia

    if request.content_type and 'multipart' in (request.content_type or ''):
        form = request.form
        image = request.files.get('image')
    else:
        form = request.get_json(silent=True) or {}
        image = None

    issue_text = str(form.get('issue') or form.get('detalle') or '').strip()
    account_id = form.get('account_id') or form.get('count_id')
    email = form.get('email') or form.get('credential')
    status_label = str(form.get('status_label') or 'reportada').strip()[:120]
    if not issue_text:
        return _err('bad_request', 'Describe el problema en issue.', 400)
    if not account_id and not email:
        return _err('bad_request', 'Envía account_id (de la compra) o email de la cuenta.', 400)

    acc = _find_partner_account(user, account_id=account_id, email=email)
    if not acc:
        return _err('not_found', 'No se encontró esa cuenta entre tus compras.', 404)

    day = None
    if acc.assigned_at:
        try:
            day = int(utc_to_colombia(acc.assigned_at).day)
        except Exception:
            day = None
    if not day:
        day = int(utc_to_colombia(datetime.utcnow()).day)

    photo_info = None
    if image is not None and getattr(image, 'filename', ''):
        photo, perr = create_report_photo(
            license_id=acc.license_id,
            calendar_day=day,
            row_ordinal=None,
            account_id=acc.id,
            cred_hint=(acc.email or acc.account_identifier or '')[:300],
            status_label=status_label,
            uploader_user=user,
            reporter_user_id=user.id,
            file_storage=image,
        )
        if perr:
            return _err('bad_request', perr, 400)
        db.session.flush()
        photo_info = {'photo_id': photo.id, 'status': photo.status}

    cred_show = acc.email or acc.account_identifier or f'cuenta #{acc.id}'
    notify_admins_app(
        kind='store_report',
        title=f'Reporte por API: {cred_show}',
        body=f'{user.username}: {issue_text[:400]}',
        payload={
            'source': 'partner_api',
            'account_id': acc.id,
            'license_id': acc.license_id,
            'calendar_day': day,
            'status_label': status_label,
            'issue': issue_text[:1000],
        },
    )
    db.session.commit()

    return _ok(
        {
            'reported': True,
            'account_id': acc.id,
            'credential': cred_show,
            'status_label': status_label,
            'photo': photo_info,
            'note': 'El reporte quedó registrado y el administrador fue notificado.',
        },
        status=201,
    )


# ---------------------------------------------------------------------------
# Códigos: botones (solo nombres) + consulta que entrega lo extraído
# ---------------------------------------------------------------------------

def _partner_visible_services():
    from app.api import _codigos_service_visible
    from app.models.service import ServiceModel

    out = []
    for s in ServiceModel.query.all():
        try:
            if _codigos_service_visible(s, logged_in=True, is_admin=False):
                out.append(s)
        except Exception:
            continue
    out.sort(key=lambda s: (abs(s.position or 0) * 2 + (1 if (s.position or 0) > 0 else 0)))
    return out


@partner_api_bp.route('/codes/services/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_codes_services(user):
    """Solo id y nombre: los filtros y regex internos no se exponen."""
    services = [{'id': s.id, 'name': s.name} for s in _partner_visible_services()]
    return _ok({'services': services})


def _partner_extra_payloads(service, email, user, from_cambios):
    """2FA/SMS extra del botón: mismas reglas que la página y /api/external/search."""
    if from_cambios or not service:
        return None, None
    if not getattr(service, 'consult_sms_2fa', False):
        return None, None
    if (getattr(service, 'visibility_mode', None) or '') == 'sms':
        return None, None
    from app.api import _button_extra_payload

    extra = _button_extra_payload(service, email, user, for_api=True) or {}
    extra_sms = extra.get('extra_sms') or {}
    msgs = []
    for m in extra_sms.get('sms_messages') or []:
        body = (m or {}).get('message_body')
        if body:
            msgs.append(str(body))
    sms_payload = None
    if msgs:
        sms_payload = {
            'type': 'sms',
            'code': msgs[0],
            'messages': msgs,
        }
    totp_payload = None
    twofa = extra.get('twofa') or {}
    if extra.get('fetch_2fa') and twofa.get('code'):
        remain = twofa.get('time_remaining')
        totp_payload = {
            'type': 'totp',
            'code': twofa['code'],
            'time_remaining': remain,
            'remaining': remain,
        }
    return sms_payload, totp_payload


def _mail_delivery_payload(mail):
    if not mail:
        return None
    if mail.get('is_sms_result'):
        msgs = []
        for m in mail.get('sms_messages') or []:
            body = (m or {}).get('message_body')
            if body:
                msgs.append(str(body))
        return {
            'type': 'sms',
            'code': msgs[0] if msgs else None,
            'messages': msgs,
        }
    matches = []
    for arr in (mail.get('regex_matches') or {}).values():
        for v in arr or []:
            if v and v not in matches:
                matches.append(v)
    code = mail.get('filter_code') or (matches[0] if matches else None)
    link = None
    for raw in matches + [code]:
        text = str(raw or '').strip()
        if text.lower().startswith(('http://', 'https://')):
            link = text
            break
    return {
        'type': 'mail',
        'subject': mail.get('subject'),
        'from': mail.get('from'),
        'to': mail.get('to'),
        'date': mail.get('formatted_date') or mail.get('date'),
        'code': code,
        'link': link,
        'matches': matches,
        'regex_matches': mail.get('regex_matches') or {},
        'text': mail.get('text'),
        'html': mail.get('html'),
    }


@partner_api_bp.route('/codes/search/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='codes', rate_limit=LIMIT_CODES_HWID_PER_MIN)
def partner_codes_search(user):
    from app.api import EMAIL_REGEX
    from app.services.search_service import search_and_apply_filters
    from app.store.partner_hwid import verified_hwid_app_from_request

    app_id, _hwid = verified_hwid_app_from_request()
    from_cambios = (app_id or '').strip().lower() == 'cambios-plataformas'
    if from_cambios:
        if not _rate_limit(f'codes-hwid:{user.id}', LIMIT_CODES_HWID_PER_MIN):
            return _err(
                'rate_limited',
                f'Límite de {LIMIT_CODES_HWID_PER_MIN} consultas por minuto alcanzado.',
                429,
            )
    else:
        if not _rate_limit(f'codes:{user.id}', LIMIT_CODES_PER_MIN):
            return _err(
                'rate_limited',
                f'Límite de {LIMIT_CODES_PER_MIN} consultas por minuto alcanzado.',
                429,
            )

    data = request.get_json(silent=True) or {}
    email = str(data.get('email') or '').strip().lower()
    if not email or not EMAIL_REGEX.match(email):
        return _err('bad_request', 'Envía un email válido a consultar.', 400)

    services = _partner_visible_services()
    service = None
    sid = data.get('service_id')
    sname = str(data.get('service') or data.get('service_name') or '').strip().lower()
    if sid is not None:
        try:
            sid = int(sid)
        except (TypeError, ValueError):
            return _err('bad_request', 'service_id inválido.', 400)
        service = next((s for s in services if s.id == sid), None)
    elif sname:
        service = next((s for s in services if (s.name or '').strip().lower() == sname), None)
    else:
        return _err('bad_request', 'Envía service_id o service (nombre del botón).', 400)
    if service is None:
        return _err('not_found', 'Ese botón no existe o no está disponible.', 404)

    # Página de Códigos: can_search_any / lista. El resto de la API (token
    # externo) sigue pidiendo el correo en la lista. Cambios-plataformas usa
    # las mismas reglas que la web; los correos únicos de otro usuario siguen
    # bloqueados. Gmail user+tag cuenta como el Gmail padre de la lista.
    from app.api import (
        MAIL_PERMISSION_MESSAGE,
        _email_reserved_for_other_user,
        _is_site_admin,
        user_mail_not_on_list,
    )
    from app.services.search_service import MailPermissionDenied, search_linked_projects_only

    if not _is_site_admin(user) and _email_reserved_for_other_user(user, email):
        return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
    if user_mail_not_on_list(user, email, require_link=not from_cambios):
        try:
            linked = search_linked_projects_only(email, user, service_id=service.id)
        except MailPermissionDenied:
            return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
        if not linked:
            return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
        return _ok(
            {
                'service': {'id': service.id, 'name': service.name},
                'email': email,
                'found': True,
                'result': _mail_delivery_payload(linked),
            }
        )

    mail = None
    try:
        mail = search_and_apply_filters(
            email,
            service_id=service.id,
            user=user,
            mailbox_only=from_cambios,
            api_buttons_only=True,
        )
    except MailPermissionDenied:
        return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
    except Exception:
        current_app.logger.exception('partner codes search %s/%s', service.id, email)
        mail = None

    extra_sms, extra_totp = _partner_extra_payloads(service, email, user, from_cambios)

    if mail:
        result = _mail_delivery_payload(mail)
        if extra_totp:
            result['twofa'] = extra_totp
        if extra_sms:
            result['extra_sms'] = extra_sms
        return _ok(
            {
                'service': {'id': service.id, 'name': service.name},
                'email': email,
                'found': True,
                'result': result,
            }
        )

    if extra_sms:
        return _ok(
            {
                'service': {'id': service.id, 'name': service.name},
                'email': email,
                'found': True,
                'result': extra_sms,
            }
        )
    if extra_totp:
        return _ok(
            {
                'service': {'id': service.id, 'name': service.name},
                'email': email,
                'found': True,
                'result': extra_totp,
            }
        )

    from app.api import _user_can_use_email_2fa
    from app.services.subuser_extra_consult import may_consult_twofa

    if not from_cambios and _user_can_use_email_2fa(user) and may_consult_twofa(user):
        totp = _partner_totp_for_email(email)
        if totp:
            return _ok(
                {
                    'service': {'id': service.id, 'name': service.name},
                    'email': email,
                    'found': True,
                    'result': totp,
                }
            )

    return _ok(
        {
            'service': {'id': service.id, 'name': service.name},
            'email': email,
            'found': False,
            'result': None,
        }
    )


def _partner_is_root(user):
    """Solo la cuenta raíz puede prestar el buzón a Bloc."""
    if not user or getattr(user, 'parent_id', None) is not None:
        return False
    admin_name = (current_app.config.get('ADMIN_USER') or 'admin').strip()
    if (getattr(user, 'username', None) or '').strip() == admin_name:
        return True
    try:
        return int(user.id) == 1
    except (TypeError, ValueError):
        return False


@partner_api_bp.route('/mailbox/recent/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='mailbox', rate_limit=30)
def partner_mailbox_recent(user):
    """Correos recientes del buzón. La IP ya tuvo que estar aprobada y el token es de la cuenta raíz."""
    from app.models.email_buzon import ReceivedEmail

    if not _partner_is_root(user):
        return _err('forbidden', 'Solo el proyecto Bloc del administrador puede consultar el buzón.', 403)
    data = request.get_json(silent=True) or {}
    try:
        limit = int(data.get('limit') or 30)
    except (TypeError, ValueError):
        limit = 30
    limit = max(1, min(limit, 40))
    rows = (
        ReceivedEmail.query.filter(ReceivedEmail.deleted.is_(False))
        .order_by(ReceivedEmail.received_at.desc(), ReceivedEmail.id.desc())
        .limit(limit)
        .all()
    )
    messages = []
    for email in rows:
        text = (email.content_text or '')[:2000]
        when = email.received_at.isoformat() if email.received_at else ''
        messages.append({
            'id': email.id,
            'from': email.from_email or '',
            'to': email.original_to_email or email.to_email or '',
            'subject': (email.subject or '')[:180],
            'text': text,
            'receivedAt': when,
        })
    return _ok({'messages': messages})


BLOC_COUPON_QUEUE_KEY = 'partner_bloc_coupon_queue'


def _bloc_coupon_queue_load():
    import json as _json

    row = StoreSetting.query.filter_by(key=BLOC_COUPON_QUEUE_KEY).first()
    if not row or not row.value:
        return []
    try:
        data = _json.loads(row.value)
    except Exception:
        return []
    return data if isinstance(data, list) else []


def _bloc_coupon_queue_save(items):
    import json as _json

    row = StoreSetting.query.filter_by(key=BLOC_COUPON_QUEUE_KEY).first()
    payload = _json.dumps(items[:200], ensure_ascii=False)
    if row:
        row.value = payload
    else:
        db.session.add(StoreSetting(key=BLOC_COUPON_QUEUE_KEY, value=payload))
    db.session.commit()


def _bloc_project_name():
    host = (request.host or '').split(':', 1)[0].strip().lower()
    if host:
        return host
    return str(current_app.config.get('SERVER_NAME') or 'tupremiumm.com').strip().lower()


@partner_api_bp.route('/bloc/coupons/pending/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='mailbox', rate_limit=30)
def partner_bloc_coupons_pending(user):
    if not _partner_is_root(user):
        return _err('forbidden', 'Solo el proyecto Bloc del administrador puede consultar cupones.', 403)
    pending = [item for item in _bloc_coupon_queue_load() if not item.get('linked')]
    return _ok({'requests': pending[:50]})


@partner_api_bp.route('/bloc/coupons/link/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='mailbox', rate_limit=30)
def partner_bloc_coupons_link(user):
    if not _partner_is_root(user):
        return _err('forbidden', 'Solo el proyecto Bloc puede marcar cupones vinculados.', 403)
    data = request.get_json(silent=True) or {}
    req_id = str(data.get('id') or '').strip()
    if not req_id:
        return _err('bad_request', 'Falta el id de la solicitud.', 400)
    items = _bloc_coupon_queue_load()
    touched = False
    for item in items:
        if str(item.get('id') or '') == req_id:
            item['linked'] = True
            item['linkedCode'] = str(data.get('code') or '')[:16]
            item['linkedAt'] = int(time.time() * 1000)
            touched = True
            break
    if not touched:
        return _err('not_found', 'Solicitud no encontrada.', 404)
    _bloc_coupon_queue_save(items)
    return _ok({'id': req_id, 'linked': True})


@partner_api_bp.route('/bloc/coupons/used/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='mailbox', rate_limit=30)
def partner_bloc_coupons_used(user):
    """El bloc avisa que alguien usó el cupón. Queda en el historial de compras."""
    if not _partner_is_root(user):
        return _err('forbidden', 'Solo el proyecto Bloc puede marcar cupones usados.', 403)
    from app.store.balance_coupons import ensure_balance_coupon_schema, mark_coupon_used

    if not ensure_balance_coupon_schema():
        return _err('error', 'No se pudo guardar el uso.', 500)
    data = request.get_json(silent=True) or {}
    code = re.sub(r'[^A-Za-z0-9]', '', str(data.get('code') or '')).upper()[:16]
    if not code:
        return _err('bad_request', 'Falta el código.', 400)
    row = mark_coupon_used(code, data.get('username') or '', data.get('role') or 'registro')
    if not row:
        return _err('not_found', 'Ese cupón no está pendiente.', 404)
    return _ok({'code': code, 'status': 'used'})


@partner_api_bp.route('/bloc/coupons/request/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='gen', rate_limit=60)
def partner_bloc_coupons_request(user):
    """Encola un cupón creado en este proyecto para que Bloc lo vincule."""
    if _is_store_subuser(user):
        return _subuser_api_forbidden()
    data = request.get_json(silent=True) or {}
    try:
        amount = float(data.get('amount') or 0)
    except (TypeError, ValueError):
        amount = 0
    if amount <= 0:
        return _err('bad_request', 'Escribe un monto válido.', 400)
    currency = 'USD' if str(data.get('currency') or '').upper() == 'USD' else 'COP'
    code = re.sub(r'[^A-Za-z0-9]', '', str(data.get('code') or '')).upper()[:16]
    actor = str(data.get('actor') or user.username or user.email or 'Usuario').strip()[:40]
    project = str(data.get('project') or _bloc_project_name()).strip()[:80]
    row = {
        'id': secrets.token_hex(6),
        'actor': actor,
        'project': project,
        'amount': amount,
        'currency': currency,
        'code': code,
        'at': int(time.time() * 1000),
        'linked': False,
    }
    items = _bloc_coupon_queue_load()
    items.insert(0, row)
    _bloc_coupon_queue_save(items)
    return _ok({'request': row})


@partner_api_bp.route('/project/balance/', methods=['POST'])
@_csrf_exempt
@partner_auth_required(rate_bucket='mailbox', rate_limit=30)
def partner_project_balance(user):
    """Saldo del proyecto vinculado. Lo escribe el admin en IMAP; el otro proyecto solo lo lee."""
    data = request.get_json(silent=True) or {}
    code = (data.get('product_code') or 'bloc_notas').strip()
    project = (
        LinkedProject.query.filter_by(user_id=user.id, product_code=code, enabled=True)
        .order_by(LinkedProject.id.desc())
        .first()
    )
    if not project:
        return _err(
            'not_found',
            'Este usuario no tiene ese proyecto vinculado en IMAP.',
            404,
        )
    prices = user.user_prices if isinstance(getattr(user, 'user_prices', None), dict) else {}
    currency = 'USD' if str(prices.get('tipo_precio') or 'COP').strip().upper() == 'USD' else 'COP'
    wallet = user.saldo_usd if currency == 'USD' else user.saldo_cop
    return _ok({
        'product_code': project.product_code,
        'balance': round(float(wallet or 0), 2),
        'currency': currency,
        'channel': 'buzon' if project.product_code == 'bloc_notas' else '',
    })


def _partner_totp_for_email(email):
    """Igual que la web: si el correo no trae mail, generar el TOTP actual."""
    import base64
    import pyotp

    email_normalized = (email or '').strip().lower()
    if not email_normalized or '@' not in email_normalized:
        return None
    secret = None
    try:
        from app.store.models import TwoFAConfig

        for cfg in TwoFAConfig.query.filter_by(is_enabled=True).all():
            if email_normalized in (cfg.get_emails_list() or []):
                secret = cfg.secret_key
                break
    except Exception:
        secret = None
    if not secret:
        try:
            from app.models.imap2 import IMAP2TwoFAConfig

            for cfg in IMAP2TwoFAConfig.query.filter_by(is_enabled=True).all():
                if email_normalized in (cfg.get_emails_list() or []):
                    secret = cfg.secret_key
                    break
        except Exception:
            secret = None
    if not secret:
        return None
    raw = str(secret).strip().upper().replace(' ', '').replace('-', '')
    code = None
    try:
        code = pyotp.TOTP(raw).now()
    except Exception:
        try:
            s_b32 = base64.b32encode(raw.encode()).decode().replace('=', '')
            code = pyotp.TOTP(s_b32).now()
        except Exception:
            return None
    remain = 30 - (int(time.time()) % 30)
    return {
        'type': 'totp',
        'code': code,
        'time_remaining': remain,
        'remaining': remain,
    }


@partner_api_bp.route('/codes/2fa/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_codes_2fa(user):
    from app.api import (
        EMAIL_REGEX,
        MAIL_PERMISSION_MESSAGE,
        _email_reserved_for_other_user,
        _is_site_admin,
        _user_has_allowed_email,
    )

    if not _rate_limit(f'codes:{user.id}', LIMIT_CODES_PER_MIN):
        return _err(
            'rate_limited',
            f'Límite de {LIMIT_CODES_PER_MIN} consultas por minuto alcanzado.',
            429,
        )
    data = request.get_json(silent=True) or {}
    email = str(data.get('email') or '').strip().lower()
    if not email or not EMAIL_REGEX.match(email):
        return _err('bad_request', 'Envía un email válido a consultar.', 400)
    if not _is_site_admin(user):
        if _email_reserved_for_other_user(user, email):
            return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
        if not _user_has_allowed_email(user, email):
            return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
    from app.api import _user_can_use_email_2fa

    from app.services.subuser_extra_consult import may_consult_twofa

    if not _user_can_use_email_2fa(user) or not may_consult_twofa(user):
        return _err('forbidden', MAIL_PERMISSION_MESSAGE, 403)
    totp = _partner_totp_for_email(email)
    if not totp:
        return _ok({'email': email, 'found': False, 'result': None})
    return _ok({'email': email, 'found': True, 'result': totp})


# ---------------------------------------------------------------------------
# Alias de rutas (mismas operaciones, otras URLs)
# ---------------------------------------------------------------------------

def _page_args():
    try:
        page = max(1, int(request.args.get('page') or 1))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = int(request.args.get('page_size') or 20)
    except (TypeError, ValueError):
        page_size = 20
    return page, max(1, min(100, page_size))


@partner_api_bp.route('/me/password/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_me_password(user):
    data = request.get_json(silent=True) or {}
    old_pw = str(data.get('old_password') or '')
    new_pw = str(data.get('new_password') or '')
    confirm = str(data.get('new_password_confirm') or new_pw)
    if not old_pw or not new_pw:
        return _err('bad_request', 'Envía old_password y new_password.', 400)
    if new_pw != confirm:
        return _err('bad_request', 'La confirmación no coincide.', 400)
    if len(new_pw) < 6:
        return _err('bad_request', 'La nueva contraseña debe tener al menos 6 caracteres.', 400)
    if not check_password_hash(user.password, old_pw):
        return _err('invalid_credentials', 'La contraseña actual no es correcta.', 401)
    user.password = generate_password_hash(new_pw)
    db.session.commit()
    return _ok({'changed': True}, message='Contraseña actualizada. Vuelve a iniciar sesión.')


@partner_api_bp.route('/multiplatform/platforms/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_platforms(user):
    from app.store.routes import catalog_products_for_store_user

    products, tipo = catalog_products_for_store_user(user)
    q = (request.args.get('q') or '').strip().lower()
    platforms = []
    for p in products:
        if q and q not in (p.name or '').lower():
            continue
        platforms.append({'id': p.id, 'name': p.name, 'platform_id': p.id})
    return _ok({'platforms': platforms, 'currency': tipo})


@partner_api_bp.route('/multiplatform/platforms/<int:platform_id>/market/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_market(user, platform_id):
    from app.store.routes import catalog_products_for_store_user

    products, tipo = catalog_products_for_store_user(user)
    product = next((p for p in products if int(p.id) == int(platform_id)), None)
    if product is None:
        return _err('not_found', 'Esa plataforma no está en tu catálogo.', 404)
    payload = _product_payload(product, tipo)
    plan = {
        'plan_id': product.id,
        'product_id': product.id,
        'name': product.name,
        'price': payload.get('price'),
        'currency': tipo,
        'stock': payload.get('stock'),
        'term_days': payload.get('term_days'),
        'month_to_month': payload.get('month_to_month'),
        'renewal': payload.get('renewal'),
    }
    return _ok(
        {
            'platform_id': product.id,
            'platform_name': product.name,
            'currency': tipo,
            'plans': [plan],
        }
    )


@partner_api_bp.route('/multiplatform/sales/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_sales(user):
    data = request.get_json(silent=True) or {}
    items = _parse_cart_items_from_mp(data)
    if not items:
        return _err('bad_request', 'Envía plan_id (o items).', 400)
    return _execute_partner_purchase(user, items)


@partner_api_bp.route('/multiplatform/sales/bulk/preview/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_bulk_preview(user):
    data = request.get_json(silent=True) or {}
    customers = data.get('customers')
    if not isinstance(customers, list) or not (2 <= len(customers) <= 10):
        return _err('bad_request', 'Envía customers: lista de 2 a 10 nombres.', 400)
    items = _parse_cart_items_from_mp(data)
    return _partner_cart_preview(user, items)


@partner_api_bp.route('/multiplatform/sales/bulk/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_bulk(user):
    data = request.get_json(silent=True) or {}
    customers = data.get('customers')
    if not isinstance(customers, list) or not (2 <= len(customers) <= 10):
        return _err('bad_request', 'Envía customers: lista de 2 a 10 nombres.', 400)
    items = _parse_cart_items_from_mp(data)
    return _execute_partner_purchase(user, items)


@partner_api_bp.route('/multiplatform/cart/preview/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_cart_preview(user):
    data = request.get_json(silent=True) or {}
    items = _parse_cart_items_from_mp(data)
    return _partner_cart_preview(user, items)


@partner_api_bp.route('/multiplatform/cart/checkout/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_cart_checkout(user):
    data = request.get_json(silent=True) or {}
    items = _parse_cart_items_from_mp(data)
    return _execute_partner_purchase(user, items)


@partner_api_bp.route('/multiplatform/renewals/search/', methods=['GET', 'POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_renewals_search(user):
    from app.store.routes import _lookup_store_renewal_accounts, _parse_renewal_email_tokens

    if request.method == 'GET':
        raw = str(request.args.get('q') or request.args.get('email') or '').strip()
    else:
        data = request.get_json(silent=True) or {}
        raw = str(data.get('q') or data.get('emails') or data.get('email') or '').strip()
    if not raw:
        return _err('bad_request', 'Envía q con el correo a renovar.', 400)
    emails = _parse_renewal_email_tokens(raw)
    if not emails:
        return _err('bad_request', 'No se encontraron correos en el texto.', 400)
    with _session_as_user(user):
        renewable, rejected = _lookup_store_renewal_accounts(emails)
    return _ok({'renewable': renewable, 'rejected': rejected})


@partner_api_bp.route('/multiplatform/renewals/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_renewals_create(user):
    data = request.get_json(silent=True) or {}
    ids = data.get('renovacion_account_ids') or data.get('account_ids') or []
    if data.get('account_id') is not None:
        ids = list(ids) + [data.get('account_id')]
    clean = []
    for x in ids:
        try:
            clean.append(int(x))
        except (TypeError, ValueError):
            continue
    product_id = data.get('product_id') or data.get('plan_id')
    if not clean:
        return _err('bad_request', 'Envía account_id o renovacion_account_ids.', 400)
    if not product_id:
        acc = _find_partner_account(user, account_id=clean[0])
        if acc:
            from app.store.models import License

            lic = License.query.get(acc.license_id)
            product_id = getattr(lic, 'product_id', None) if lic else None
    if not product_id:
        return _err('bad_request', 'No se pudo determinar el product_id / plan_id.', 400)
    return _execute_partner_purchase(
        user,
        [{'product_id': product_id, 'renovacion_account_ids': clean}],
    )


@partner_api_bp.route('/multiplatform/accounts/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_accounts(user):
    from app.store.models import License, LicenseAccount, Product

    page, page_size = _page_args()
    q = (request.args.get('q') or request.args.get('search') or '').strip().lower()
    qry = LicenseAccount.query.filter(
        LicenseAccount.assigned_to_user_id == int(user.id),
        LicenseAccount.status.in_(('assigned', 'sold')),
    )
    if q:
        qry = qry.filter(
            db.or_(
                LicenseAccount.email.ilike('%' + q + '%'),
                LicenseAccount.account_identifier.ilike('%' + q + '%'),
            )
        )
    total = qry.count()
    rows = (
        qry.order_by(LicenseAccount.assigned_at.desc().nullslast())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    out = []
    for acc in rows:
        lic = License.query.get(acc.license_id) if acc.license_id else None
        prod = Product.query.get(lic.product_id) if lic and lic.product_id else None
        out.append(
            {
                'count_id': acc.id,
                'account_id': acc.id,
                'sale_id': acc.sale_id,
                'email': acc.email or acc.account_identifier,
                'password': acc.password,
                'plan': prod.name if prod else None,
                'product_id': lic.product_id if lic else None,
                'date_start': acc.assigned_at.isoformat() + 'Z' if acc.assigned_at else None,
                'date_end': acc.expires_at.isoformat() + 'Z' if acc.expires_at else None,
            }
        )
    return _ok({'accounts': out, 'page': page, 'page_size': page_size, 'total': total})


@partner_api_bp.route('/seller/account-issues/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_issues_list(user):
    return partner_store_issues_list.__wrapped__(user)


@partner_api_bp.route('/seller/account-issues/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_issues_create(user):
    return partner_store_issues_create.__wrapped__(user)


@partner_api_bp.route('/seller/account-issues/search/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_issues_search(user):
    from app.store.models import License, LicenseAccount, Product

    q = str(request.args.get('q') or request.args.get('email') or '').strip().lower()
    if not q:
        return _err('bad_request', 'Envía q con el correo o parte de la cuenta.', 400)
    rows = (
        LicenseAccount.query.filter(
            LicenseAccount.assigned_to_user_id == int(user.id),
            LicenseAccount.status.in_(('assigned', 'sold')),
        )
        .filter(
            db.or_(
                LicenseAccount.email.ilike('%' + q + '%'),
                LicenseAccount.account_identifier.ilike('%' + q + '%'),
            )
        )
        .order_by(LicenseAccount.assigned_at.desc().nullslast())
        .limit(30)
        .all()
    )
    accounts = []
    for acc in rows:
        lic = License.query.get(acc.license_id) if acc.license_id else None
        prod = Product.query.get(lic.product_id) if lic and lic.product_id else None
        accounts.append(
            {
                'count_id': acc.id,
                'account_id': acc.id,
                'email': acc.email or acc.account_identifier,
                'plan': prod.name if prod else None,
            }
        )
    return _ok({'accounts': accounts})


@partner_api_bp.route('/seller/account-issues/<platform>/<int:issue_id>/', methods=['DELETE'])
@_csrf_exempt
@partner_auth_required
def partner_mp_issues_delete(user, platform, issue_id):
    from app.store.license_report_photos import LicenseReportPhoto, ensure_report_photos_schema

    ensure_report_photos_schema()
    row = LicenseReportPhoto.query.filter_by(id=int(issue_id), reporter_user_id=int(user.id)).first()
    if not row:
        return _err('not_found', 'No se encontró ese reporte.', 404)
    db.session.delete(row)
    db.session.commit()
    return _ok({'deleted': True, 'id': issue_id, 'platform': platform})


@partner_api_bp.route('/streaming-codes/services/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_codes_services(user):
    return partner_codes_services.__wrapped__(user)


@partner_api_bp.route('/streaming-codes/query/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_mp_codes_query(user):
    resp = partner_codes_search.__wrapped__(user)
    body, status = _flask_response_payload(resp)
    if not body.get('success') and body.get('error'):
        return jsonify(body), status
    payload = body.get('data') or {}
    result = payload.get('result') or {}
    results = []
    if payload.get('found') and result:
        link = None
        for m in result.get('matches') or []:
            if str(m).lower().startswith('http'):
                link = m
                break
        results.append(
            {
                'subject': result.get('subject'),
                'date': result.get('date'),
                'code': result.get('code'),
                'link': link,
                'extra': result.get('matches') or [],
            }
        )
    return _ok(
        {
            'service': payload.get('service'),
            'email': payload.get('email'),
            'found': payload.get('found'),
            'results': results,
            'result': result,
        }
    )


@partner_api_bp.route('/seller/sales/', methods=['GET'])
@partner_api_bp.route('/seller/sales/<platform>/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_sales_history(user, platform=None):
    from app.store.models import Product, Sale

    page, page_size = _page_args()
    qry = Sale.query.filter_by(user_id=int(user.id))
    total = qry.count()
    rows = qry.order_by(Sale.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    sales = []
    for sale in rows:
        prod = Product.query.get(sale.product_id)
        sales.append(
            {
                'sale_id': sale.id,
                'product_id': sale.product_id,
                'plan': prod.name if prod else None,
                'quantity': sale.quantity,
                'total_price': float(sale.total_price or 0),
                'currency': sale.currency,
                'is_renewal': bool(sale.is_renewal),
                'created_at': sale.created_at.isoformat() + 'Z' if sale.created_at else None,
            }
        )
    return _ok({'sales': sales, 'page': page, 'page_size': page_size, 'total': total, 'platform': platform or 'store'})


@partner_api_bp.route('/seller/dashboard/', methods=['GET'])
@_csrf_exempt
@partner_auth_required
def partner_mp_dashboard(user):
    from datetime import timedelta

    from app.store.license_report_photos import LicenseReportPhoto, ensure_report_photos_schema
    from app.store.models import Sale

    tipo = _partner_currency_or_none(user)
    saldo = _partner_saldo_payload(user, tipo=tipo) or {'saldo': 0.0}
    since = datetime.utcnow() - timedelta(days=30)
    sales_30 = Sale.query.filter(Sale.user_id == int(user.id), Sale.created_at >= since).count()
    open_issues = 0
    try:
        ensure_report_photos_schema()
        open_issues = LicenseReportPhoto.query.filter(
            LicenseReportPhoto.reporter_user_id == int(user.id),
            LicenseReportPhoto.status.in_(('open', 'awaiting')),
        ).count()
    except Exception:
        open_issues = 0
    return _ok(
        {
            'balance': saldo.get('saldo'),
            'currency': tipo,
            'sales_last_30_days': sales_30,
            'open_issues': open_issues,
        }
    )


@partner_api_bp.route('/store/purchases/preview/', methods=['POST'])
@_csrf_exempt
@partner_auth_required
def partner_store_purchases_preview(user):
    data = request.get_json(silent=True) or {}
    items = _parse_cart_items_from_mp(data)
    return _partner_cart_preview(user, items)


# ---------------------------------------------------------------------------
# Administración (sesión admin, con CSRF): interruptor + IPs
# ---------------------------------------------------------------------------

def _annotate_whitelist_owner_status(wl):
    cache = {}
    out = []
    for entry in wl or []:
        if not isinstance(entry, dict):
            out.append(entry)
            continue
        item = dict(entry)
        item['owner_enabled'] = _whitelist_owner_is_enabled(item, cache)
        item['allow_codes'] = bool(entry.get('allow_codes', True))
        item['allow_licenses'] = bool(entry.get('allow_licenses', True))
        token = ''
        uid = entry.get('user_id')
        try:
            owner = User.query.get(int(uid)) if uid not in (None, '', 0, '0') else None
        except (TypeError, ValueError):
            owner = None
        if owner:
            token = (owner.master_token or '').strip()
        item['token'] = token
        out.append(item)
    return out


@partner_api_bp.route('/admin/settings/', methods=['GET'])
def partner_admin_settings_get():
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador puede ver esta configuración.', 403)
    settings = get_partner_settings()
    settings['client_ip'] = _client_ip()
    settings['users'] = _partner_ip_bind_users()
    settings['ip_whitelist'] = _annotate_whitelist_owner_status(settings.get('ip_whitelist') or [])
    return _ok(settings)


@partner_api_bp.route('/admin/settings/', methods=['POST'])
def partner_admin_settings_post():
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador puede cambiar esta configuración.', 403)
    data = request.get_json(silent=True) or {}
    enabled = bool(data.get('enabled', True))
    raw_list = data.get('ip_whitelist')
    if raw_list is None:
        raw_list = []
    if not isinstance(raw_list, list):
        return _err('bad_request', 'ip_whitelist debe ser una lista.', 400)
    cleaned = []
    seen = set()
    invalid = []
    for entry in raw_list:
        bound = _bind_ip_entry(entry)
        if bound is None:
            label = entry.get('ip') if isinstance(entry, dict) else entry
            invalid.append(str(label))
            continue
        if bound['ip'] in seen:
            cleaned = [c for c in cleaned if c['ip'] != bound['ip']]
        seen.add(bound['ip'])
        cleaned.append(bound)
    if invalid:
        return _err(
            'bad_request',
            'IPs no válidas: ' + ', '.join(invalid[:5]) + '. Usa IPs exactas o rangos CIDR.',
            400,
        )
    unbound = [c['ip'] for c in cleaned if not c.get('user_id')]
    if unbound:
        return _err(
            'bad_request',
            'Cada IP debe estar vinculada a un usuario. Falta dueño en: ' + ', '.join(unbound[:5]) + '.',
            400,
        )
    save_partner_settings(enabled, cleaned)
    settings = get_partner_settings()
    settings['client_ip'] = _client_ip()
    settings['users'] = _partner_ip_bind_users()
    return _ok(settings)


def _codes_token_owner(user_id):
    try:
        uid = int(user_id or 0)
    except (TypeError, ValueError):
        return None, _err('bad_request', 'Usuario inválido.', 400)
    owner = User.query.get(uid)
    if not owner or owner.parent_id is not None:
        return None, _err('not_found', 'Usuario no encontrado.', 404)
    if getattr(owner, 'enabled', True) is False:
        return None, _err('owner_disabled', 'Ese usuario está apagado.', 403)
    return owner, None


def _codes_token_payload(owner):
    return {
        'user_id': int(owner.id),
        'username': owner.username,
        'token': owner.master_token,
    }


@partner_api_bp.route('/admin/codes-token/', methods=['GET', 'POST'])
def partner_admin_codes_token():
    """Token de Códigos del usuario elegido. POST genera uno nuevo y anula el anterior."""
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador puede ver este token.', 403)
    if request.method == 'POST':
        data = request.get_json(silent=True) or {}
        user_id = data.get('user_id') or request.args.get('user_id')
    else:
        user_id = request.args.get('user_id')
    owner, err = _codes_token_owner(user_id)
    if err:
        return err
    if request.method == 'POST':
        posted = data.get('token')
        previous = (owner.master_token or '').strip()
        if isinstance(posted, str) and posted.strip():
            owner.master_token = posted.strip()
        else:
            owner.master_token = secrets.token_hex(32)
        if previous:
            LinkedProject.query.filter_by(user_id=owner.id, token=previous).update(
                {'token': owner.master_token},
                synchronize_session=False,
            )
        db.session.commit()
        return _ok(_codes_token_payload(owner), message='Token cambiado. El anterior ya no sirve.')
    if not (owner.master_token or '').strip():
        owner.master_token = secrets.token_hex(32)
        db.session.commit()
    return _ok(_codes_token_payload(owner))


# ---------------------------------------------------------------------------
# Documentación en vivo
# ---------------------------------------------------------------------------

def _require_logged_user():
    if not session.get('logged_in'):
        return None, _err('auth_required', 'Debes iniciar sesión.', 401)
    user = _session_docs_user()
    if not user:
        return None, _err('auth_required', 'Debes iniciar sesión.', 401)
    return user, None


def _vinculo_account(user):
    """Usuario principal del proyecto. Un hijo comparte el token de su padre."""
    current = user
    seen = set()
    while current is not None and getattr(current, 'parent_id', None):
        try:
            current_id = int(current.id)
            parent_id = int(current.parent_id)
        except (TypeError, ValueError):
            break
        if current_id in seen or parent_id == current_id:
            break
        seen.add(current_id)
        parent = User.query.get(parent_id)
        if not parent:
            break
        current = parent
    return current


def _other_project_url(raw):
    """Dirección del otro proyecto. La de este mismo responde incorrecto."""
    url = (raw or '').strip()
    if not url.startswith(('http://', 'https://')):
        return None, 'Falta la URL del otro proyecto.'
    if len(url) > 255:
        url = url[:255]
    try:
        here = (request.url_root or '').rstrip('/').lower()
    except RuntimeError:
        here = ''
    if here and url.rstrip('/').lower().startswith(here):
        return None, 'incorrecto'
    return url, None


def _save_vinculo(owner, name, token, *, same_account=False, url=''):
    """El token y la URL tienen que ser de otro proyecto. Los de este mismo responden incorrecto."""
    token = (token or '').strip()
    if not token or user_by_master_token(token):
        return None, 'incorrecto'
    clean_url, err = _other_project_url(url)
    if err:
        return None, err
    return {
        'name': name or 'Proyecto',
        'token': token,
        'url': clean_url,
        'allow_codes': False,
        'allow_licenses': False,
    }, None


def _listed_ip_for_scope(user, scope):
    """Una IP concreta de ese usuario con el permiso pedido. Los rangos no se simulan."""
    key = 'allow_licenses' if scope == 'licenses' else 'allow_codes'
    try:
        uid = int(user.id)
    except (TypeError, ValueError):
        return None
    for entry in (get_partner_settings() or {}).get('ip_whitelist') or []:
        if not isinstance(entry, dict):
            continue
        try:
            if int(entry.get('user_id') or 0) != uid:
                continue
        except (TypeError, ValueError):
            continue
        ip = str(entry.get('ip') or '').strip()
        if not ip or '/' in ip:
            continue
        if entry.get(key, True):
            return ip
    return None


def probe_linked_connection(token, account_user=None):
    """Simula el otro proyecto: mismo usuario, su token y una IP ya permitida.

    Si account_user viene, el token tiene que ser el de ese usuario (o el de su padre).
    """
    token_owner = user_by_master_token(token)
    if account_user is not None:
        account = _vinculo_account(account_user)
        if not token_owner or not account or int(token_owner.id) != int(account.id):
            return False, 'incorrecto'
    elif not token_owner:
        return False, 'incorrecto'
    found, allow_codes, allow_licenses = owner_scope_flags(token_owner)
    if not found or not (allow_codes or allow_licenses):
        return False, 'incorrecto'
    from app.api import external_licenses_search, external_search

    checks = []
    if allow_codes:
        checks.append(('codes', external_search, 'linked-api-probe@example.com'))
    if allow_licenses:
        checks.append(('licenses', external_licenses_search, 'linked-licenses-api-probe@example.com'))
    for scope, view, email in checks:
        ip = _listed_ip_for_scope(token_owner, scope)
        if not ip:
            return False, 'incorrecto'
        with current_app.test_request_context(
            '/api/external/search',
            method='POST',
            base_url='http://127.0.0.1:5000/',
            json={
                'token': token,
                'email_to_search': email,
                'origin_user': token_owner.username,
                'origin_domain': 'http://127.0.0.1:5000',
            },
            environ_base={'REMOTE_ADDR': ip},
        ):
            result = view()
        status = result[1] if isinstance(result, tuple) else result.status_code
        if status != 200:
            return False, 'incorrecto'
    parts = []
    if allow_codes:
        parts.append('códigos')
    if allow_licenses:
        parts.append('licencias')
    return True, 'Conexión correcta. El proyecto quedó vinculado para ' + ' y '.join(parts) + '.'


def _vinculos_for_account(user):
    """Proyectos cuyo token es el de este usuario (o el de su padre)."""
    account = _vinculo_account(user)
    token = (account.master_token or '').strip() if account else ''
    if not token:
        return []
    found = []
    rows = LinkedProject.query.filter_by(product_code=VINCULO_PRODUCT, enabled=True).all()
    for row in rows:
        stored = (row.token or '').strip()
        if stored and secrets.compare_digest(stored, token):
            found.append(row)
    return found


@partner_api_bp.route('/admin/users/<int:user_id>/project-link-test', methods=['POST'])
def test_admin_user_project_link(user_id):
    """Probar en IPs: solo responde bien si ese usuario está vinculado a un proyecto."""
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador.', 403)
    user = User.query.get(user_id)
    if not user:
        return _err('not_found', 'Usuario no encontrado.', 404)
    account = _vinculo_account(user) or user
    name = account.username or 'Usuario'
    rows = _vinculos_for_account(account)
    if not rows:
        return _err('bad_request', name + ': no está vinculado a ningún proyecto.', 400)
    ok, message = probe_linked_connection((rows[0].token or ''), account_user=account)
    if not ok:
        return _err('bad_request', name + ': el proyecto no quedó vinculado.', 400)
    return _ok({'message': name + ': conectado. ' + message})


@partner_api_bp.route('/me/project-links/', methods=['GET', 'POST'])
def my_project_links():
    """El usuario normal solo guarda el token. El permiso lo marcó el admin en las IPs."""
    user, err = _require_logged_user()
    if err:
        return err
    if request.method == 'GET':
        rows = (
            user.linked_projects.filter_by(product_code=VINCULO_PRODUCT)
            .order_by(LinkedProject.id.desc())
            .all()
        )
        return _ok({'projects': [_vinculo_payload(p, include_token=True) for p in rows]})
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()[:120]
    token = (data.get('token') or '').strip()
    url = (data.get('url') or '').strip()
    if not name or not token or not url:
        return _err('bad_request', 'Faltan el nombre, la URL o el token.', 400)
    checked, message = _save_vinculo(user, name, token, same_account=True, url=url)
    if message:
        return _err('bad_request', message, 400)
    row = LinkedProject(
        user_id=user.id,
        name=name,
        url=checked['url'],
        token=checked['token'],
        product_code=VINCULO_PRODUCT,
    )
    db.session.add(row)
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return _err('error', 'No se pudo guardar el token.', 500)
    return _ok({'project': _vinculo_payload(row, include_token=True)})


@partner_api_bp.route('/me/project-links/<int:project_id>', methods=['PUT', 'DELETE'])
def my_project_link_one(project_id):
    user, err = _require_logged_user()
    if err:
        return err
    row = LinkedProject.query.get_or_404(project_id)
    if row.user_id != user.id or (row.product_code or '') != VINCULO_PRODUCT:
        return _err('forbidden', 'No puedes quitar ese proyecto.', 403)
    if request.method == 'DELETE':
        db.session.delete(row)
        db.session.commit()
        return _ok({})
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()[:120]
    token = (data.get('token') or '').strip()
    url = (data.get('url') or '').strip()
    if not name or not token or not url:
        return _err('bad_request', 'Faltan el nombre, la URL o el token.', 400)
    checked, message = _save_vinculo(user, name, token, same_account=True, url=url)
    if message:
        return _err('bad_request', message, 400)
    row.name = name
    row.token = checked['token']
    row.url = checked['url']
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return _err('error', 'No se pudo guardar el proyecto.', 500)
    return _ok({'project': _vinculo_payload(row, include_token=True)})


@partner_api_bp.route('/me/project-links/<int:project_id>/test', methods=['POST'])
def test_my_project_link(project_id):
    """Probar: el otro proyecto entra con el mismo usuario y este token."""
    user, err = _require_logged_user()
    if err:
        return err
    row = LinkedProject.query.get_or_404(project_id)
    if row.user_id != user.id or (row.product_code or '') != VINCULO_PRODUCT:
        return _err('forbidden', 'No puedes probar ese proyecto.', 403)
    ok, message = probe_linked_connection(row.token, account_user=user)
    if not ok:
        return _err('bad_request', message, 400)
    return _ok({'message': message})


@partner_api_bp.route('/admin/project-links/', methods=['GET', 'POST'])
def admin_project_links():
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador.', 403)
    admin = _session_docs_user()
    if request.method == 'GET':
        rows = (
            LinkedProject.query.filter_by(user_id=admin.id, product_code=VINCULO_PRODUCT)
            .order_by(LinkedProject.id.desc())
            .all()
        )
        return _ok({'projects': [_vinculo_payload(p, include_token=True) for p in rows]})
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or '').strip()
    token = (data.get('token') or '').strip()
    url = (data.get('url') or '').strip()
    if not name or not token or not url:
        return _err('bad_request', 'Faltan el nombre, la URL o el token.', 400)
    checked, message = _save_vinculo(admin, name, token, url=url)
    if message:
        return _err('bad_request', message, 400)
    row = LinkedProject(
        user_id=admin.id,
        name=name,
        url=checked['url'],
        token=checked['token'],
        product_code=VINCULO_PRODUCT,
    )
    db.session.add(row)
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return _err('error', 'No se pudo guardar el proyecto.', 500)
    return _ok({'project': _vinculo_payload(row, include_token=True)})


@partner_api_bp.route('/admin/project-links/<int:project_id>', methods=['PUT', 'DELETE'])
def admin_project_link_one(project_id):
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador.', 403)
    admin = _session_docs_user()
    row = LinkedProject.query.get_or_404(project_id)
    if row.user_id != admin.id or (row.product_code or '') != VINCULO_PRODUCT:
        return _err('forbidden', 'Ese proyecto no es de esta lista.', 403)
    if request.method == 'DELETE':
        db.session.delete(row)
        db.session.commit()
        return _ok({})
    data = request.get_json(silent=True) or {}
    name = (data.get('name') or row.name or '').strip()
    token = (data.get('token') or row.token or '').strip()
    url = (data.get('url') or row.url or '').strip()
    if not name or not token or not url:
        return _err('bad_request', 'Faltan el nombre, la URL o el token.', 400)
    checked, message = _save_vinculo(admin, name, token, url=url)
    if message:
        return _err('bad_request', message, 400)
    row.name = name
    row.token = checked['token']
    row.url = checked['url']
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return _err('error', 'No se pudo guardar el proyecto.', 500)
    return _ok({'project': _vinculo_payload(row, include_token=True)})


@partner_api_bp.route('/admin/project-links/<int:project_id>/test', methods=['POST'])
def test_admin_project_link(project_id):
    """Probar: ese token entra en este proyecto con el mismo usuario dueño."""
    if not _is_admin_session():
        return _err('forbidden', 'Solo el administrador.', 403)
    admin = _session_docs_user()
    row = LinkedProject.query.get_or_404(project_id)
    if row.user_id != admin.id or (row.product_code or '') != VINCULO_PRODUCT:
        return _err('forbidden', 'Ese proyecto no es de esta lista.', 403)
    ok, message = probe_linked_connection(row.token)
    if not ok:
        return _err('bad_request', message, 400)
    return _ok({'message': message})


def _public_docs_products():
    """Catálogo de lista para quien no ha iniciado sesión: las dos monedas, sin stock."""
    from app.store.models import Product
    from app.store.routes import _drop_products_hidden_in_global_store, public_store_products_query

    try:
        products = public_store_products_query().order_by(Product.name.asc()).all()
    except Exception:
        products = Product.query.filter_by(enabled=True).order_by(Product.name.asc()).all()
    products = _drop_products_hidden_in_global_store(products)
    return [_product_payload(p, None, with_stock=False, both_currencies=True) for p in products]


@partner_api_bp.route('/docs/', methods=['GET'])
def partner_api_docs():
    """Documentación en vivo. Sin sesión: precios de lista en las dos monedas, sin stock."""
    from app.models.service import ServiceModel  # noqa: F401 (aseguramos import temprano)
    from app.store.routes import catalog_products_for_store_user

    docs_public = not session.get('logged_in')
    docs_user = None if docs_public else _session_docs_user()
    viewer_currency = None if docs_public else (_partner_currency_or_none(docs_user) if docs_user else None)
    can_see_prices = viewer_currency in ('USD', 'COP')
    admin_docs = False if docs_public else _is_admin_session()

    products_docs = []
    try:
        if docs_public:
            products_docs = _public_docs_products()
        elif can_see_prices:
            products, tipo = catalog_products_for_store_user(docs_user)
            products_docs = [_product_payload(p, tipo) for p in products]
        elif admin_docs:
            from app.store.models import Product
            from app.store.routes import public_store_products_query

            try:
                products = public_store_products_query().order_by(Product.name.asc()).all()
            except Exception:
                products = Product.query.filter_by(enabled=True).order_by(Product.name.asc()).all()
            products_docs = [_product_payload(p, None) for p in products]
    except Exception:
        current_app.logger.exception('partner docs: productos')

    services_docs = []
    try:
        services_docs = [{'id': s.id, 'name': s.name} for s in _partner_visible_services()]
    except Exception:
        current_app.logger.exception('partner docs: servicios')

    settings = get_partner_settings()
    base_url = request.url_root.rstrip('/') + '/api/partner/v1'
    example_currency = viewer_currency or 'COP'
    if docs_public and products_docs:
        example_product = secrets.choice(products_docs)
    else:
        example_product = products_docs[0] if products_docs else {
            'id': 1,
            'name': 'Producto ejemplo',
            'price_cop': 12000.0,
            'price_usd': 3.5,
            'renewal': {'customer_account': True, 'inventory_search': True},
        }
    if can_see_prices:
        example_price = example_product.get('price', 12000.0 if example_currency == 'COP' else 3.5)
    else:
        example_price = 12000.0 if example_currency == 'COP' else 3.5
    example_service = services_docs[0] if services_docs else {'id': 1, 'name': 'Boton ejemplo'}

    return render_template(
        'partner_api_docs.html',
        current_user=docs_user,
        viewer_currency=viewer_currency,
        can_see_prices=can_see_prices,
        can_see_product_list=can_see_prices or admin_docs,
        example_currency=example_currency,
        example_price=example_price,
        base_url=base_url,
        products=products_docs,
        services=services_docs,
        api_enabled=settings['enabled'],
        ip_whitelist=settings['ip_whitelist'],
        example_product=example_product,
        example_service=example_service,
        limits={
            'purchases_per_min': LIMIT_PURCHASES_PER_MIN,
            'cart_lines': LIMIT_CART_LINES,
            'codes_per_min': LIMIT_CODES_PER_MIN,
            'general_per_min': LIMIT_GENERAL_PER_MIN,
            'access_minutes': ACCESS_TOKEN_MAX_AGE // 60,
            'refresh_days': REFRESH_TOKEN_MAX_AGE // 86400,
        },
        generated_at=datetime.utcnow(),
        show_partner_admin=admin_docs,
        docs_public=docs_public,
    )

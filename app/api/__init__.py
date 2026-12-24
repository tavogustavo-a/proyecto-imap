# app/api/__init__.py

from flask import Blueprint, jsonify, request, session, current_app
from app.services.search_service import (
    search_and_apply_filters,
    search_and_apply_filters2,
    search_imap2_server_dynamic,
    search_linked_projects_only,
)
from app.models import User
from app.models.user import AllowedEmail
from app.models.service import ServiceModel
from app.store.models import SMSConfig, SMSMessage, AllowedSMSNumber, SMSRegex, TwoFAConfig
from app.models.imap2 import IMAP2TwoFAConfig, IMAPServer2
from app.extensions import db
from app.utils.timezone import utc_to_colombia
from datetime import datetime, timedelta
import re
import secrets
import threading
from urllib.parse import urlparse
from ipaddress import ip_address, AddressValueError
from sqlalchemy import func

api_bp = Blueprint("api_bp", __name__)


MAIL_PERMISSION_MESSAGE = (
    "No tienes permiso al consultar este correo. Contacta al administrador."
)
NO_MAILBOX_MESSAGE = "No hay buzones. Contacta al administrador."


def _is_site_admin(user) -> bool:
    """La cuenta administrador del sitio. Consulta cualquier correo, también los únicos."""
    if not user or getattr(user, "parent_id", None) is not None:
        return False
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    return user.username == admin_username


def _consults_like_admin(user) -> bool:
    """Consulta de correos como el admin: la cuenta del sitio, o los dos permisos juntos.

    Hacen falta «Consultar sin restricciones» y «Soporte licencias».
    Solo uno de los dos no abre todos los correos.
    """
    if _is_site_admin(user):
        return True
    if not user or not getattr(user, "enabled", True):
        return False
    return bool(getattr(user, "can_search_any", False) and _has_soporte_licencias_flag(user))


def user_mail_not_on_list(user, email_normalized: str, *, require_link: bool = False) -> bool:
    """True si esta consulta no debe entregar el correo.

    Como el admin solo consulta quien tiene los dos permisos a la vez.
    «Consultar sin restricciones» solo no abre un correo único de otro cliente.
    «Soporte licencias» solo no abre correos que no estén en su lista.
    En la API require_link=True el correo sigue teniendo que estar en la lista,
    salvo la cuenta administrador. Cambios-plataformas llama con require_link=False
    (mismas reglas que la página de Códigos). Gmail user+tag cuenta como el padre.
    """
    if not email_normalized:
        return False
    if _is_site_admin(user):
        return False
    if not require_link and _consults_like_admin(user):
        return False
    if require_link:
        if not user:
            return True
        return not _user_has_allowed_email(user, email_normalized)
    if not user:
        return False
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    if user.username == admin_username and user.parent_id is None:
        return False
    on_list = _user_has_allowed_email(user, email_normalized)
    if not getattr(user, "can_search_any", False) and not on_list:
        return True
    try:
        reserved = _email_reserved_for_other_user(user, email_normalized)
    except Exception:
        current_app.logger.exception("correo unico")
        reserved = False
    if reserved:
        return True
    if getattr(user, "can_search_any", False):
        return False
    return not on_list


def _user_has_allowed_email(user, email_normalized: str) -> bool:
    """
    True si el correo está en allowed_emails del usuario.
    Comparación insensible a mayúsculas y con trim (evita rechazos si en BD quedó otro casing o espacios).
    Acepta credenciales tipo «user@x.com:pass» o «user@x.com (1)» extrayendo el email base
    (misma normalización que Licencias / alta manual).
    """
    if not user or not email_normalized:
        return False
    en = email_normalized.strip().lower()
    if not en:
        return False
    try:
        from app.utils.allowed_email import normalize_allowed_email

        extracted = normalize_allowed_email(en)
    except Exception:
        extracted = None
    candidates = [en]
    if extracted and extracted not in candidates:
        candidates.append(extracted)
    try:
        from app.utils.allowed_email import gmail_alias_bases

        for base in gmail_alias_bases(extracted or en):
            if base not in candidates:
                candidates.append(base)
    except Exception:
        pass
    marked = []
    for cand in candidates:
        marked.append(cand + ' (2fa)')
    candidates.extend(marked)
    for cand in candidates:
        if user.allowed_email_entries.filter(
            func.lower(func.trim(AllowedEmail.email)) == cand
        ).first() is not None:
            return True
    return False


def _email_on_sms_number(email_normalized: str) -> bool:
    """True si el correo está vinculado a algún número de SMS."""
    en = (email_normalized or "").strip().lower()
    if not en:
        return False
    return (
        AllowedSMSNumber.query.filter(
            func.lower(func.trim(AllowedSMSNumber.phone_number)) == en
        ).first()
        is not None
    )


def _user_can_use_email_2fa(user) -> bool:
    """True si puede ver/consultar códigos 2FA de correos (editar usuario / gestión de permisos)."""
    if not user:
        return False
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    if user.username == admin_username and user.parent_id is None:
        return True
    if not getattr(user, "enabled", True):
        return False
    return bool(getattr(user, "can_manage_2fa_emails", False))


def _has_soporte_licencias_flag(user) -> bool:
    """True si el usuario (o su padre) tiene el permiso «Soporte licencias» en user_prices."""
    if not user:
        return False
    try:
        up = user.user_prices if isinstance(getattr(user, "user_prices", None), dict) else {}
        if up.get("soporte_licencias"):
            return True
        parent_id = getattr(user, "parent_id", None)
        if not parent_id:
            return False
        parent = User.query.get(parent_id)
        pup = parent.user_prices if parent and isinstance(getattr(parent, "user_prices", None), dict) else {}
        return bool(pup.get("soporte_licencias"))
    except Exception:
        try:
            db.session.rollback()
        except Exception:
            pass
        return False


def _is_support_user(user) -> bool:
    """Usuario de chat soporte. No abre la consulta de correos.

    Quien consulta como el administrador es la cuenta admin o quien tiene
    «Soporte licencias». «Consultar sin restricciones» no abre un correo único.
    """
    if not user:
        return False
    username = (user.username or "").strip().lower()
    if re.fullmatch(r"soporte\d*", username):
        return True
    if bool(getattr(user, "is_support", False)):
        return True
    if bool(getattr(user, "can_search_any", False)) and _has_soporte_licencias_flag(user):
        return True
    return False


def _email_reserved_for_other_user(user, email_normalized: str) -> bool:
    """
    True si el correo está en la lista de un usuario principal con
    «Correos únicos para este usuario» activo y el consultante NO es ese
    principal ni uno de sus sub-usuarios. En ese caso el correo queda
    reservado: nadie más puede consultarlo, ni con can_search_any.
    (Admin y soporte se validan fuera de este helper.)
    """
    en = (email_normalized or "").strip().lower()
    if not en:
        return False
    try:
        from app.utils.allowed_email import normalize_allowed_email

        extracted = normalize_allowed_email(en)
    except Exception:
        extracted = None
    candidates = {en}
    if extracted:
        candidates.add(extracted)
    try:
        from app.utils.allowed_email import gmail_alias_bases

        for base in gmail_alias_bases(extracted or en):
            candidates.add(base)
    except Exception:
        pass

    principals = User.query.filter(
        User.unique_allowed_emails.is_(True),
        User.parent_id.is_(None),
    ).all()
    if not principals:
        return False
    principal_ids = {p.id for p in principals}
    subs = User.query.filter(User.parent_id.in_(principal_ids)).all()
    owner_to_principal = {p.id: p.id for p in principals}
    for sub in subs:
        owner_to_principal[sub.id] = sub.parent_id
    rows = AllowedEmail.query.filter(AllowedEmail.user_id.in_(owner_to_principal.keys())).all()
    reserved_principal_ids = set()
    for row in rows:
        try:
            norm = normalize_allowed_email(row.email)
        except Exception:
            norm = None
        if norm and norm in candidates:
            reserved_principal_ids.add(owner_to_principal.get(row.user_id))
    reserved_principal_ids.discard(None)
    if not reserved_principal_ids:
        return False
    if user is None:
        return True
    requester_principal_id = user.parent_id if user.parent_id else user.id
    return requester_principal_id not in reserved_principal_ids

# ===== SEGURIDAD: Rate Limiting =====
# Almacenar requests por IP con timestamps
_rate_limit_store = {}
_rate_limit_lock = threading.Lock()
RATE_LIMIT_REQUESTS = 20  # 20 requests por minuto
RATE_LIMIT_WINDOW = 60  # Ventana de 60 segundos

def check_rate_limit(ip_address):
    """Verifica si una IP ha excedido el límite de requests"""
    current_time = datetime.utcnow()
    
    with _rate_limit_lock:
        # Limpiar entradas antiguas (más de 1 minuto)
        if ip_address in _rate_limit_store:
            _rate_limit_store[ip_address] = [
                ts for ts in _rate_limit_store[ip_address]
                if (current_time - ts).total_seconds() < RATE_LIMIT_WINDOW
            ]
        else:
            _rate_limit_store[ip_address] = []
        
        # Verificar límite
        if len(_rate_limit_store[ip_address]) >= RATE_LIMIT_REQUESTS:
            return False
        
        # Agregar timestamp actual
        _rate_limit_store[ip_address].append(current_time)
        return True

def get_client_ip():
    """Obtiene la IP real del cliente, considerando proxies"""
    if request.headers.get('X-Forwarded-For'):
        # Tomar la primera IP de la cadena (IP real del cliente)
        return request.headers.get('X-Forwarded-For').split(',')[0].strip()
    elif request.headers.get('X-Real-IP'):
        return request.headers.get('X-Real-IP')
    else:
        return request.remote_addr or 'unknown'

# ===== SEGURIDAD: Validación de Email =====
EMAIL_REGEX = re.compile(
    r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$'
)

def validate_email_format(email):
    """Valida el formato de un email (misma regla que AllowedEmail / Licencias)."""
    from app.utils.allowed_email import normalize_allowed_email

    return normalize_allowed_email(email) is not None

# ===== SEGURIDAD: Validación de Dominios Permitidos =====
def get_allowed_domains():
    """Obtiene lista de dominios permitidos desde configuración o BD"""
    # Por ahora retornar lista vacía, se puede expandir con configuración
    # Se puede obtener de site_settings o configuración
    allowed = current_app.config.get('ALLOWED_EXTERNAL_DOMAINS', [])
    if isinstance(allowed, str):
        allowed = [d.strip() for d in allowed.split(',') if d.strip()]
    return allowed

def validate_origin_domain(origin_domain):
    """Valida que el dominio de origen esté en la lista permitida"""
    if not origin_domain:
        return False
    
    try:
        parsed = urlparse(origin_domain if origin_domain.startswith('http') else f'https://{origin_domain}')
        domain = parsed.netloc or parsed.path.split('/')[0]
        domain = domain.lower().strip()
        
        allowed_domains = get_allowed_domains()
        if allowed_domains:
            return domain in allowed_domains or any(domain.endswith(f'.{ad}') for ad in allowed_domains)
        
        # Si no hay lista configurada, permitir cualquier dominio válido
        return bool(domain and '.' in domain)
    except Exception:
        return False

def validate_request_host():
    """Valida que el host de la request sea un dominio permitido"""
    try:
        host = request.host.lower().split(':')[0]
        allowed_domains = get_allowed_domains()
        
        if allowed_domains:
            return host in allowed_domains or any(host.endswith(f'.{ad}') for ad in allowed_domains)
        
        # Si no hay lista configurada, permitir cualquier host válido
        return bool(host and '.' in host)
    except Exception:
        return False

# ===== SEGURIDAD: Protección SSRF =====
def is_internal_ip(ip_str):
    """Verifica si una IP es interna/localhost"""
    try:
        ip = ip_address(ip_str)
        return ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_reserved
    except (ValueError, AddressValueError):
        return False

def validate_external_url(url):
    """Valida que una URL sea externa y no apunte a recursos internos"""
    if not url:
        return False
    
    try:
        parsed = urlparse(url)
        
        # Verificar esquema
        if parsed.scheme not in ('http', 'https'):
            return False
        
        # Verificar que no sea localhost
        hostname = parsed.hostname
        if not hostname:
            return False
        
        hostname_lower = hostname.lower()
        
        # Bloquear localhost y variantes
        blocked_hosts = ['localhost', '127.0.0.1', '0.0.0.0', '::1']
        if hostname_lower in blocked_hosts:
            return False
        
        # Verificar que no sea IP interna
        if is_internal_ip(hostname):
            return False
        
        # Verificar que no sea dominio interno común
        internal_domains = ['.local', '.internal', '.lan', '.corp']
        if any(hostname_lower.endswith(d) for d in internal_domains):
            return False
        
        return True
    except Exception:
        return False

# ===== SEGURIDAD: Validación de origin_user =====
def validate_origin_user(origin_user):
    """Valida que origin_user tenga formato válido (solo alfanuméricos y guiones bajos)"""
    if not origin_user or not isinstance(origin_user, str):
        return False
    # Solo permitir alfanuméricos, guiones bajos y guiones, máximo 80 caracteres
    return bool(re.match(r'^[a-zA-Z0-9_-]{1,80}$', origin_user))

# ===== SEGURIDAD: Logging Seguro =====
def safe_log_email(email):
    """Retorna versión segura del email para logging (oculta parte)"""
    if not email or len(email) < 5:
        return "***"
    parts = email.split('@')
    if len(parts) != 2:
        return "***"
    local, domain = parts
    if len(local) <= 2:
        masked_local = "**"
    else:
        masked_local = local[0] + "*" * (len(local) - 2) + local[-1]
    return f"{masked_local}@{domain}"

def safe_log_token(token):
    """Retorna versión segura del token para logging (solo primeros y últimos caracteres)"""
    if not token or len(token) < 8:
        return "***"
    return f"{token[:4]}...{token[-4:]}"

# Decorator para excluir rutas del CSRF (para APIs externas)
def csrf_exempt_api(func):
    """Decorator para excluir rutas de la API del CSRF"""
    func._csrf_exempt = True
    return func

def _parse_optional_service_id(raw):
    """None si no viene o vacío; int >= 1 si es válido."""
    if raw is None:
        return None
    if isinstance(raw, str) and not raw.strip():
        return None
    try:
        v = int(raw)
    except (TypeError, ValueError):
        return None
    if v < 1:
        return None
    return v


def _service_priority_key(s):
    return abs(s.position) * 2 + (1 if s.position > 0 else 0)


PARTNER_API_BUTTON_MODES = frozenset({'on-usuarios', 'sms'})


def service_allowed_in_partner_api(service) -> bool:
    """Botones de no logueados no entran en la API ni entre proyectos."""
    if not service or not getattr(service, 'enabled', True):
        return False
    mode = (getattr(service, 'visibility_mode', None) or 'off').strip()
    return mode in PARTNER_API_BUTTON_MODES


def _codigos_service_visible(srv, *, logged_in: bool, is_admin: bool) -> bool:
    """Misma lógica de visibilidad que search.html (botones mostrados)."""
    mode = (srv.visibility_mode or 'off').strip()
    if mode == 'off':
        return False
    if is_admin:
        if mode == 'on-usuarios':
            return True
        if mode == 'sms' and logged_in:
            return True
        return False
    if mode == 'on-no-usuarios' and not logged_in:
        return True
    if mode == 'on-usuarios' and logged_in:
        return True
    if mode == 'sms' and logged_in:
        return True
    return False


def _codigos_service_in_bootstrap(srv, *, logged_in: bool, is_admin: bool) -> bool:
    """Incluye también on-no-usuarios-no-visible (oculto en UI, usable como default)."""
    if _codigos_service_visible(srv, logged_in=logged_in, is_admin=is_admin):
        return True
    mode = (srv.visibility_mode or 'off').strip()
    return mode == 'on-no-usuarios-no-visible' and not logged_in and not is_admin


def _codigos_service_payload(srv, *, ui_visible: bool):
    icon_urls = []
    try:
        for icon_obj in (srv.service_icons or []):
            name = (getattr(icon_obj, 'icon_name', None) or '').strip()
            if name:
                icon_urls.append(f'/static/images/{name}')
    except Exception:
        icon_urls = []
    return {
        'id': srv.id,
        'name': srv.name,
        'visibility_mode': srv.visibility_mode,
        'color': srv.color or 'black',
        'border_color': srv.border_color or '#1e3a8a',
        'gradient_color': srv.gradient_color or '#2563eb',
        'click_color1': srv.click_color1 or '#172554',
        'click_color2': srv.click_color2 or '#1e40af',
        'position': srv.position,
        'icon_urls': icon_urls,
        'has_aliases': bool(getattr(srv, 'aliases', None) and len(srv.aliases) > 0),
        'ui_visible': ui_visible,
    }


@api_bp.route('/codigos/bootstrap', methods=['GET'])
def codigos_bootstrap():
    """
    Datos iniciales para la pantalla nativa de Códigos.
    Sesión opcional (mismo acceso público que /).
    """
    from flask import url_for
    from app.admin.site_settings import get_site_setting
    from app.models.settings import SiteSettings

    public_access_enabled = get_site_setting('public_access_enabled', 'true') == 'true'
    logged_in = bool(session.get('logged_in'))
    username = (session.get('username') or '').strip()
    user_id = session.get('user_id')
    is_user_flag = bool(session.get('is_user'))
    admin_name = (current_app.config.get('ADMIN_USER') or 'admin').strip()

    if not public_access_enabled and not logged_in:
        return jsonify({
            'success': False,
            'error': 'login_required',
            'login_path': '/usuario/login',
        }), 401

    role = 'none'
    home_path = ''
    is_admin = False
    if logged_in and username:
        if username == admin_name and not is_user_flag:
            role = 'admin'
            is_admin = True
            try:
                home_path = url_for('admin_bp.dashboard')
            except Exception:
                home_path = '/admin/'
        else:
            role = 'user'
            try:
                home_path = url_for('store_bp.store_front')
            except Exception:
                home_path = '/tienda/'

    all_visible = ServiceModel.query.filter(ServiceModel.visibility_mode != 'off').all()
    services_sorted = sorted(all_visible, key=_service_priority_key)
    services = []
    for s in services_sorted:
        if not _codigos_service_in_bootstrap(s, logged_in=logged_in, is_admin=is_admin):
            continue
        ui_visible = _codigos_service_visible(s, logged_in=logged_in, is_admin=is_admin)
        services.append(_codigos_service_payload(s, ui_visible=ui_visible))
    visible_services = [s for s in services if s.get('ui_visible')]
    default_service_id = (
        visible_services[0]['id'] if visible_services
        else (services[0]['id'] if services else None)
    )

    search_message = SiteSettings.query.filter_by(key='search_message').first()
    main_message = (search_message.value if search_message and search_message.value else '') or ''

    codigos_view_prefs = {}
    current_user = None
    if username:
        current_user = User.query.filter_by(username=username).first()
    elif user_id:
        current_user = User.query.get(user_id)
    if current_user:
        cp = getattr(current_user, 'codigos_view_prefs', None)
        if isinstance(cp, dict):
            try:
                from app.store.routes import _sanitize_codigos_view_prefs
                codigos_view_prefs = _sanitize_codigos_view_prefs(cp)
            except Exception:
                codigos_view_prefs = {}

    csrf_token = ''
    try:
        csrf_fn = current_app.jinja_env.globals.get('csrf_token')
        if callable(csrf_fn):
            csrf_token = csrf_fn() or ''
    except Exception:
        csrf_token = ''

    return jsonify({
        'success': True,
        'services': services,
        'default_service_id': default_service_id,
        'main_message': main_message,
        'codigos_view_prefs': codigos_view_prefs,
        'csrf_token': csrf_token,
        'public_access_enabled': public_access_enabled,
        'session': {
            'logged_in': role != 'none',
            'role': role,
            'username': username if role != 'none' else '',
            'home_path': home_path,
            'store_path': '/tienda/',
            'licenses_path': '/tienda/licencias',
            'login_path': '/usuario/login',
            'codes_path': '/',
        },
    })


def _resolve_external_service_id(ext_service_id, service_name_raw, match_key_raw=None):
    """
    Entre proyectos con distinta BD, el mismo botón puede tener otro service_id u otro nombre visible.
    Orden: match_key (clave compartida) > nombre > id numérico del origen.
    """
    if isinstance(match_key_raw, str) and match_key_raw.strip():
        mk = match_key_raw.strip()
        if len(mk) > 64:
            mk = mk[:64]
        svc = ServiceModel.query.filter(
            ServiceModel.enabled.is_(True),
            ServiceModel.match_key == mk,
        ).first()
        if svc:
            return svc.id
    if isinstance(service_name_raw, str) and service_name_raw.strip():
        nm = service_name_raw.strip()
        if len(nm) > 100:
            nm = nm[:100]
        svc = ServiceModel.query.filter(
            ServiceModel.enabled.is_(True),
            func.lower(func.trim(ServiceModel.name)) == func.lower(nm),
        ).first()
        if svc:
            return svc.id
    return ext_service_id


@api_bp.route("/search_mails", methods=["POST"])
@csrf_exempt_api
def search_mails():
    from app.services.search_service import MailPermissionDenied

    try:
        return _search_mails_checked()
    except MailPermissionDenied:
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    except Exception:
        current_app.logger.exception("search_mails")
        try:
            db.session.rollback()
        except Exception:
            pass
        return jsonify({"results": []}), 200
    except BaseException:
        current_app.logger.exception("search_mails")
        try:
            db.session.rollback()
        except Exception:
            pass
        return jsonify({"results": []}), 200


def _consult_search_mail(
    email_to_search,
    service_id,
    user,
    *,
    public_access=False,
    skip_linked=True,
):
    """Buzón primero; IMAP solo si falta otro regex del mismo remitente (Gmail rec + reenvío)."""
    from app.services.search_service import search_and_apply_filters

    return search_and_apply_filters(
        email_to_search,
        service_id,
        user=user,
        public_access=public_access,
        skip_linked=skip_linked,
    )


def _mail_sources_open(include_imap2):
    """True si hay buzón prendido o algún IMAP prendido para consultar."""
    from app.services.email_buzon_service import is_email_buzon_globally_enabled

    if is_email_buzon_globally_enabled():
        return True
    return _any_imap_on(include_imap2)


def _any_imap_on(include_imap2):
    """Un IMAP apagado no existe para la consulta. Solo cuenta enabled=True."""
    from app.models.imap import IMAPServer

    if IMAPServer.query.filter_by(enabled=True).first():
        return True
    if include_imap2 and IMAPServer2.query.filter_by(enabled=True).first():
        return True
    return False


def _search_mails_checked():
    data = request.get_json()
    if not data or "email_to_search" not in data:
        return jsonify({"error": "Missing email_to_search"}), 400

    email_to_search = data["email_to_search"]
    raw_sid = data.get("service_id")
    service_id = _parse_optional_service_id(raw_sid)
    if raw_sid is not None and str(raw_sid).strip() != "" and service_id is None:
        return jsonify({"error": "service_id inválido"}), 400

    user_id = session.get("user_id")
    if user_id:
        user = User.query.get(user_id)
    else:
        user = None  # usuario anónimo
    

    # Verificar si el servicio es SMS
    if service_id:
        service = ServiceModel.query.get(service_id)
        if service and service.visibility_mode == 'sms':
            # SMS primero (mismas reglas). Si el usuario también puede
            # consultar el buzón, se juntan regex/filtro + SMS + 2FA.
            sms_resp = search_sms_messages(email_to_search, user)
            mail_result = None
            email_normalized_sms = email_to_search.lower().strip()
            can_try_mail = False
            if user:
                can_try_mail = not user_mail_not_on_list(user, email_normalized_sms)
            elif _mail_sources_open(False):
                from app.admin.site_settings import get_site_setting
                can_try_mail = get_site_setting('public_access_enabled', 'true') == 'true'
            if can_try_mail:
                from app.services.search_service import MailPermissionDenied
                try:
                    mail_result = _consult_search_mail(
                        email_to_search,
                        service_id,
                        user,
                        public_access=user is None,
                        skip_linked=True,
                    )
                except MailPermissionDenied:
                    mail_result = None
                except Exception:
                    current_app.logger.exception("sms-mode mail extras")
                    try:
                        db.session.rollback()
                    except Exception:
                        pass
                    mail_result = None
            payload = {"results": [mail_result]} if mail_result else {"results": []}
            if sms_resp.status_code == 200:
                sms_data = sms_resp.get_json(silent=True) or {}
                sms_row = (sms_data.get("results") or [None])[0] or {}
                messages = sms_row.get("sms_messages") or []
                if messages:
                    payload["extra_sms"] = {
                        "sms_messages": messages,
                        "sms_config_phone": sms_row.get("sms_config_phone") or "",
                        "email_searched": email_to_search,
                    }
                if not mail_result and sms_row.get("is_sms_result"):
                    return sms_resp
                return jsonify(_show_2fa_without_mail(payload)), 200
            if mail_result:
                return jsonify(_show_2fa_without_mail(payload)), 200
            return sms_resp

    if not _mail_sources_open(user is not None):
        return jsonify({"error": NO_MAILBOX_MESSAGE}), 409

    # Normalización del correo (búsqueda IMAP: permisos por lista + proyecto vinculado + regex/filtro;
    # no se usa TwoFAConfig para decidir si se permite la consulta).
    email_normalized = email_to_search.lower().strip()

    # Si el usuario no está logueado: permitir búsqueda solo si acceso público está habilitado
    if not user:
        from app.admin.site_settings import get_site_setting
        public_access_enabled = get_site_setting('public_access_enabled', 'true')
        if public_access_enabled != 'true':
            return jsonify({"error": "Debes iniciar sesión para realizar búsquedas."}), 401
        # Botones de no logueados: consulta libre en esta página, también si el
        # correo es único de un usuario. La API no usa este camino.
        public_service = _public_consult_service(service_id)
        extras = _button_extras_for_page(public_service, email_to_search, None)
        mail_result = _consult_search_mail(
            email_to_search,
            public_service.id if public_service else service_id,
            None,
            public_access=True,
            skip_linked=True,
        )
        payload = {"results": [mail_result]} if mail_result else {"results": []}
        if public_service:
            payload["consult_service_id"] = public_service.id
        payload.update(extras)
        return jsonify(_show_2fa_without_mail(payload)), 200

    # Usuario logueado: obligar a elegir servicio (botón/categoría) para no mezclar regex/filtros
    if service_id is None:
        return jsonify({
            "error": "Debes seleccionar un servicio (categoría) antes de buscar."
        }), 400
    
    # Validar usuario (para búsquedas normales de correos)
    # El admin puede consultar sin restricciones de AllowedEmail
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    # Verificar si es admin basándose SOLO en la base de datos (más confiable)
    # Admin: username == admin_username Y parent_id is None
    is_admin = (user.username == admin_username and user.parent_id is None)
    
    # IMPORTANTE: El admin en su propio proyecto NUNCA se bloquea
    # Solo los usuarios normales deben estar habilitados para hacer búsquedas
    # Si un usuario está inhabilitado, no puede hacer búsquedas locales ni consultar proyectos vinculados
    if not is_admin and not user.enabled:
        return jsonify({"error": "Tu cuenta está inhabilitada. No puedes realizar búsquedas."}), 403
    
    # Quien no tiene consultar cualquiera necesita el correo en su lista
    # o en un proyecto vinculado. Esto va antes del correo único: si esa
    # consulta falla en el servidor, no puede tapar este aviso.
    if user_mail_not_on_list(user, email_normalized):
        from app.services.search_service import MailPermissionDenied

        try:
            mail_result = search_linked_projects_only(
                email_to_search, user, service_id=service_id
            )
        except MailPermissionDenied:
            return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
        except Exception:
            current_app.logger.exception("proyectos vinculados")
            try:
                db.session.rollback()
            except Exception:
                pass
            return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
        if mail_result:
            return jsonify({"results": [mail_result]}), 200
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403

    # 2FA y SMS primero, en la base. El buzón después. IMAP solo si falta regex o filtro.
    logged_service = ServiceModel.query.get(service_id) if service_id else None
    extras = _button_extras_for_page(logged_service, email_to_search, user)
    mail_result = _consult_search_mail(
        email_to_search,
        service_id,
        user,
        skip_linked=True,
    )
    payload = {"results": [mail_result]} if mail_result else {"results": []}
    payload.update(extras)
    return jsonify(_show_2fa_without_mail(payload)), 200

def _sms_rows_for_configs(enabled_configs):
    """Códigos SMS de los últimos 15 minutos en los números indicados."""
    time_limit = datetime.utcnow() - timedelta(minutes=15)
    all_messages_data = []
    for sms_config in enabled_configs:
        regexes = SMSRegex.query.filter_by(
            sms_config_id=sms_config.id,
            enabled=True
        ).order_by(SMSRegex.created_at.asc()).all()
        if not regexes:
            continue
        all_messages = SMSMessage.query.filter(
            SMSMessage.sms_config_id == sms_config.id
        ).order_by(
            SMSMessage.created_at.desc()
        ).limit(200).all()
        for msg in all_messages:
            if not msg.created_at or msg.created_at < time_limit:
                continue
            extracted_code = None
            for regex_obj in regexes:
                try:
                    match = re.search(regex_obj.pattern, msg.message_body, re.IGNORECASE)
                    if match:
                        extracted_code = match.group(1) if match.groups() else match.group(0)
                        break
                except re.error:
                    continue
            if extracted_code is not None:
                all_messages_data.append({
                    'id': msg.id,
                    'from_number': msg.from_number,
                    'to_number': msg.to_number,
                    'message_body': extracted_code,
                    'twilio_status': msg.twilio_status,
                    'created_at': utc_to_colombia(msg.created_at).strftime('%d/%m/%Y|%I:%M %p') if msg.created_at else None,
                    'is_sms': True,
                    'sms_config_phone': sms_config.phone_number
                })
                if len(all_messages_data) >= 15:
                    break
        if len(all_messages_data) >= 15:
            break
    all_messages_data.sort(key=lambda x: x.get('created_at', ''), reverse=True)
    return all_messages_data[:15]


def _user_has_2fa_mark(user, email_normalized: str) -> bool:
    if not user or not email_normalized:
        return False
    marked = email_normalized.strip().lower() + " (2fa)"
    return user.allowed_email_entries.filter(
        func.lower(func.trim(AllowedEmail.email)) == marked
    ).first() is not None


def _email_marked_2fa_somewhere(email_normalized: str) -> bool:
    marked = (email_normalized or "").strip().lower() + " (2fa)"
    if marked == " (2fa)":
        return False
    return AllowedEmail.query.filter(
        func.lower(func.trim(AllowedEmail.email)) == marked
    ).first() is not None


def _sms_config_ids_for_email(email_normalized: str):
    rows = AllowedSMSNumber.query.filter(
        func.lower(func.trim(AllowedSMSNumber.phone_number)) == (email_normalized or "").strip().lower()
    ).all()
    return list({row.sms_config_id for row in rows})


def _public_consult_service(service_id):
    """El botón de acceso libre que debe usar quien no ha iniciado sesión."""
    service = ServiceModel.query.get(service_id) if service_id else None
    mode = (getattr(service, "visibility_mode", None) or "") if service else ""
    if service and getattr(service, "enabled", True) and mode in (
        "on-no-usuarios",
        "on-no-usuarios-no-visible",
    ):
        return service
    for mode_name in ("on-no-usuarios", "on-no-usuarios-no-visible"):
        found = (
            ServiceModel.query.filter(
                ServiceModel.enabled.is_(True),
                ServiceModel.visibility_mode == mode_name,
            )
            .order_by(ServiceModel.position.asc(), ServiceModel.id.asc())
            .first()
        )
        if found:
            return found
    return None


def _button_extra_payload(service, email_to_search, user, *, for_api=False):
    """2FA/SMS extra de un botón que no es el de «sms usuarios logueados»."""
    from app.models.service import ServiceLinked2faEmail, ServiceLinkedSmsEmail
    from app.services.button_consult import decide_button_extra

    if not service or not getattr(service, "consult_sms_2fa", False):
        return {}
    if (getattr(service, "visibility_mode", None) or "") == "sms":
        return {}
    email_normalized = (email_to_search or "").strip().lower()
    consulta_libre = _consults_like_admin(user)
    linked_2fa = {
        row.email
        for row in ServiceLinked2faEmail.query.filter_by(service_id=service.id).all()
    }
    linked_sms = {}
    for row in ServiceLinkedSmsEmail.query.filter_by(service_id=service.id).all():
        linked_sms.setdefault(row.sms_config_id, set()).add(row.email)
    decision = decide_button_extra(
        consult_sms_2fa=True,
        visibility_mode=service.visibility_mode,
        consult_all_2fa=bool(service.consult_all_2fa),
        consult_all_sms=bool(service.consult_all_sms),
        linked_2fa=linked_2fa,
        linked_sms=linked_sms,
        email=email_normalized,
        consulta_libre=consulta_libre,
        logged_in=user is not None,
        user_has_2fa_mark=_user_has_2fa_mark(user, email_normalized),
        user_has_email=_user_has_allowed_email(user, email_normalized),
        email_marked_somewhere=_email_marked_2fa_somewhere(email_normalized),
        sms_config_ids_for_email=_sms_config_ids_for_email(email_normalized),
        can_search_any=bool(user and getattr(user, "can_search_any", False)) and not for_api,
        for_api=for_api,
    )
    from app.services.subuser_extra_consult import (
        filter_sms_config_ids,
        may_consult_twofa_email,
    )

    allow_2fa = bool(decision["allow_2fa"]) and may_consult_twofa_email(user, email_normalized)
    sms_ids = filter_sms_config_ids(user, decision.get("sms_config_ids") or [])
    payload = {"fetch_2fa": allow_2fa}
    if allow_2fa:
        totp = _totp_for_email(email_normalized, user=user)
        if totp:
            payload["twofa"] = totp
    if consulta_libre:
        sms_ids = [
            cfg.id
            for cfg in SMSConfig.query.filter(SMSConfig.is_enabled.is_(True)).all()
        ]
        decision["allow_sms"] = bool(sms_ids)
    if decision["allow_sms"] and sms_ids:
        configs = SMSConfig.query.filter(
            SMSConfig.id.in_(sms_ids),
            SMSConfig.is_enabled.is_(True),
        ).all()
        messages = _sms_rows_for_configs(configs) if configs else []
        phones = list({msg.get("sms_config_phone", "") for msg in messages if msg.get("sms_config_phone")})
        payload["extra_sms"] = {
            "sms_messages": messages,
            "sms_config_phone": ", ".join(phones),
            "email_searched": email_to_search,
        }
    return payload


def _show_2fa_without_mail(payload):
    """Si no hay filtro ni regex, el 2FA queda en results para que la página lo pinte."""
    twofa = payload.get("twofa") or {}
    code = twofa.get("code")
    if not code:
        return payload
    results = payload.get("results") or []
    mail = results[0] if results else None
    if mail and (
        mail.get("filter_matched")
        or mail.get("regex_matches")
        or mail.get("is_sms_result")
    ):
        return payload
    payload["results"] = [{
        "regex_matches": {"2fa": [code]},
        "formatted_date": "",
        "filter_matched": False,
        "is_button_2fa": True,
    }]
    return payload


def _button_extras_for_page(service, email_to_search, user):
    """2FA y SMS del botón, para pintarlos junto al regex. El filtro no se toca."""
    if not service or (getattr(service, "visibility_mode", None) or "") == "sms":
        return {}
    extra = _button_extra_payload(service, email_to_search, user)
    payload = {}
    twofa = extra.get("twofa") or {}
    if twofa.get("code"):
        payload["twofa"] = twofa
        payload["fetch_2fa"] = True
    elif extra.get("fetch_2fa"):
        payload["fetch_2fa"] = True
    if extra.get("extra_sms"):
        payload["extra_sms"] = extra["extra_sms"]
    return payload


def search_sms_messages(email_to_search, user=None, origin_domain=None):
    """Busca SMS solo en los números donde este correo está vinculado."""
    email_normalized = email_to_search.lower().strip()
    if not user:
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    if not _is_site_admin(user) and not getattr(user, "enabled", True):
        return jsonify({"error": "Tu cuenta está inhabilitada. No puedes realizar búsquedas."}), 403

    has_2fa_config = False
    configs_2fa = TwoFAConfig.query.filter(TwoFAConfig.is_enabled == True).all()
    for cfg in configs_2fa:
        emails_list = cfg.get_emails_list()
        if email_normalized in emails_list:
            has_2fa_config = True
            break

    # Como el admin solo si tiene Consultar sin restricciones y Soporte licencias.
    # Solo Consultar sin restricciones no abre un correo único de otro cliente.
    is_admin_user = _consults_like_admin(user)
    if not is_admin_user and _email_reserved_for_other_user(user, email_normalized):
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    if not is_admin_user and not user.can_search_any:
        if not _user_has_allowed_email(user, email_normalized):
            return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    
    # Admin / consultar sin restricciones: todos los números prendidos.
    # El resto solo los números donde este correo está vinculado.
    if is_admin_user:
        sms_config_ids = [
            cfg.id for cfg in SMSConfig.query.filter(SMSConfig.is_enabled.is_(True)).all()
        ]
    else:
        allowed_sms_entries = AllowedSMSNumber.query.filter(
            func.lower(func.trim(AllowedSMSNumber.phone_number)) == email_normalized
        ).all()
        sms_config_ids = list({entry.sms_config_id for entry in allowed_sms_entries})
    from app.services.subuser_extra_consult import filter_sms_config_ids

    sms_config_ids = filter_sms_config_ids(user, sms_config_ids)
    enabled_configs = []
    if sms_config_ids:
        enabled_configs = SMSConfig.query.filter(
            SMSConfig.id.in_(sms_config_ids),
            SMSConfig.is_enabled.is_(True),
        ).all()
    if not enabled_configs:
        # Sin número SMS: si hay 2FA y el usuario puede verlo, la página muestra solo el 2FA.
        # Si no hay 2FA ni número, vuelve el aviso rojo.
        from app.services.subuser_extra_consult import may_consult_twofa

        may_see_2fa = bool(
            has_2fa_config and (
                is_admin_user
                or (
                    user
                    and user.enabled
                    and _user_can_use_email_2fa(user)
                    and may_consult_twofa(user)
                    and (user.can_search_any or _user_has_allowed_email(user, email_normalized))
                )
            )
        )
        if may_see_2fa:
            return jsonify({
                "results": [{
                    "sms_messages": [],
                    "sms_config_phone": "",
                    "email_searched": email_to_search,
                    "is_sms_result": True
                }]
            }), 200
        if is_admin_user:
            return jsonify({"error": "No tienes permiso para consultar 2FA."}), 403
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    
    all_messages_data = _sms_rows_for_configs(enabled_configs)
    phones_found = list(set([msg.get('sms_config_phone', '') for msg in all_messages_data]))

    # Devolver en formato similar a los correos pero con flag SMS
    return jsonify({
        "results": [{
            "sms_messages": all_messages_data,
            "sms_config_phone": ", ".join(phones_found) if phones_found else enabled_configs[0].phone_number if enabled_configs else "",
            "email_searched": email_to_search,
            "is_sms_result": True
        }]
    }), 200

def _totp_for_email(email_normalized, user=None):
    """Código 2FA actual, o None si ese correo no tiene configuración."""
    import pyotp
    import time
    from app.services.subuser_extra_consult import may_consult_twofa_config

    email_normalized = (email_normalized or "").strip().lower()
    matching_config = None
    for cfg in TwoFAConfig.query.filter(TwoFAConfig.is_enabled == True).all():
        if email_normalized in cfg.get_emails_list():
            matching_config = cfg
            break
    if not matching_config or not matching_config.secret_key:
        return None
    if not may_consult_twofa_config(user, matching_config.id):
        return None
    secret_key_normalized = matching_config.secret_key.strip().upper().replace(" ", "").replace("-", "")
    try:
        code = pyotp.TOTP(secret_key_normalized).now()
    except Exception:
        return None
    current_time = int(time.time())
    return {
        "code": code,
        "time_remaining": 30 - (current_time % 30),
        "email": email_normalized,
    }


def _twofa_json(email_normalized, admin_notice=False, user=None):
    totp = _totp_for_email(email_normalized, user=user)
    if not totp:
        if admin_notice and not _email_on_sms_number(email_normalized):
            return jsonify({"error": "No tienes permiso para consultar 2FA."}), 403
        return "", 204
    return jsonify({
        "success": True,
        "code": totp["code"],
        "time_remaining": totp["time_remaining"],
        "email": totp["email"],
    }), 200


@api_bp.route("/2fa/code/<path:email>", methods=["GET"])
def get_2fa_code_for_email(email):
    """Obtiene el código 2FA actual para un correo específico (requiere sesión)."""
    try:
        import pyotp
        import time
        from flask import session

        # Validar: no aceptar URLs (evitar peticiones malformadas que usan href en lugar de email)
        email_str = (email or "").strip().lower()
        if email_str.startswith("http://") or email_str.startswith("https://") or "@" not in email_str:
            return jsonify({"error": "Invalid email parameter"}), 400

        email_normalized = email_str

        service_id = _parse_optional_service_id(request.args.get("service_id"))
        button_service = ServiceModel.query.get(service_id) if service_id else None
        button_gate = bool(
            button_service
            and getattr(button_service, "consult_sms_2fa", False)
            and (button_service.visibility_mode or "") != "sms"
        )
        if button_gate:
            user_id = session.get("user_id")
            gate_user = User.query.get(user_id) if user_id else None
            extra = _button_extra_payload(button_service, email_normalized, gate_user)
            if not extra.get("fetch_2fa"):
                return "", 204
            gate_mode = (button_service.visibility_mode or "")
            gate_public = gate_mode in ("on-no-usuarios", "on-no-usuarios-no-visible") and gate_user is None
            gate_libre = _consults_like_admin(gate_user)
            if not gate_public and not gate_libre:
                if not gate_user or not getattr(gate_user, "enabled", True):
                    return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
                if _email_reserved_for_other_user(gate_user, email_normalized):
                    return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
                if not getattr(gate_user, "can_search_any", False) and not _user_has_allowed_email(gate_user, email_normalized):
                    return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
            return _twofa_json(email_normalized, admin_notice=False, user=gate_user)

        # Exigir sesión: sin user_id no se entrega código ni se revela si hay config 2FA
        user_id = session.get("user_id")
        if not user_id:
            return jsonify({"error": "Debes iniciar sesión para consultar códigos 2FA."}), 401

        user = User.query.get(user_id)
        if not user:
            return jsonify({"error": "Sesión inválida."}), 401

        consulta_libre = _consults_like_admin(user)

        if not consulta_libre:
            if not user.enabled:
                return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
            from app.services.subuser_extra_consult import may_consult_twofa

            if not _user_can_use_email_2fa(user) or not may_consult_twofa(user):
                return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
            # Quien gestiona 2FA ya ve el secreto al editar; no filtrar por lista de correos.

        return _twofa_json(email_normalized, admin_notice=consulta_libre, user=user)

    except Exception as e:
        return jsonify({"error": f"Error al generar código 2FA: {str(e)}"}), 500

@api_bp.route("/sms/android-receive", methods=["POST"])
@api_bp.route("/sms/android/receive", methods=["POST"])  # ✅ Alias para compatibilidad con SMS Forwarder
@csrf_exempt_api  # ✅ Exentar del CSRF porque es una API externa (SMS Forwarder no puede enviar tokens CSRF)
def receive_sms_from_android():
    """
    Endpoint para recibir SMS desde una app Android.
    Este endpoint permite que una app Android envíe SMS recibidos al servidor.
    
    Formato esperado (JSON):
    {
        "from_number": "+1234567890",  // Número que envió el SMS
        "to_number": "+0987654321",    // Tu número Android
        "message_body": "Código: 123456",  // Contenido del SMS
        "sms_config_id": 1,            // (Opcional) ID de SMSConfig a usar
        "api_key": "tu_api_key_secreta"  // Obligatoria (también acepta header X-API-Key)
    }
    
    Respuesta:
    {
        "success": true,
        "message": "SMS recibido correctamente",
        "sms_message_id": 123
    }
    """
    try:
        data = request.get_json()
        
        if not data:
            return jsonify({"success": False, "error": "No se recibieron datos"}), 400
        
        # ✅ COMPATIBILIDAD SMS FORWARDER: Detectar formato simple (solo 'text')
        is_text_only_format = len(data) == 1 and 'text' in data and not isinstance(data.get('text', ''), dict)
        
        # ✅ FLEXIBLE: Aceptar múltiples nombres de campos (compatibilidad con diferentes apps)
        # Intentar diferentes nombres comunes que pueden usar las apps Android
        
        # Para el número remitente (quien envió el SMS)
        from_number = (
            data.get("from_number") or 
            data.get("from") or 
            data.get("sender") or 
            data.get("phone_number") or
            data.get("phone") or
            data.get("address") or  # Algunas apps usan "address" para el remitente
            data.get("originating_address") or
            data.get("orig_addr")
        )
        if from_number:
            from_number = str(from_number).strip()
        
        # Para el número destinatario (tu número Android)
        to_number = (
            data.get("to_number") or 
            data.get("to") or 
            data.get("receiver") or 
            data.get("recipient") or
            data.get("destination") or
            data.get("dest_addr")
        )
        if to_number:
            to_number = str(to_number).strip()
        
        # Para el cuerpo del mensaje
        message_body = (
            data.get("message_body") or 
            data.get("message") or 
            data.get("body") or 
            data.get("text") or
            data.get("content") or
            data.get("sms_body") or
            data.get("msg")
        )
        if message_body:
            message_body = str(message_body).strip()
        
        # ✅ INTELIGENTE: Si falta to_number, intentar obtenerlo de la configuración Android
        if not to_number:
            android_config = SMSConfig.query.filter_by(number_type='android', is_enabled=True).first()
            if android_config:
                to_number = android_config.phone_number
        
        # ✅ INTELIGENTE: Si falta from_number pero hay message_body, usar "Desconocido" como fallback
        if not from_number:
            from_number = "Desconocido"
        
        # Validar campos requeridos (message_body es el único realmente crítico)
        if not message_body:
            return jsonify({
                "success": False,
                "error": "Falta el campo requerido: message_body (o message/body/text)"
            }), 400
        
        # Si falta to_number después de intentar inferirlo, es un error crítico
        if not to_number:
            return jsonify({
                "success": False,
                "error": "No se pudo determinar el número destinatario. Configura un número Android en el panel de administración."
            }), 400
        
        # API KEY OBLIGATORIA: sin key configurada o sin key en el request → rechazar
        api_key = (
            data.get("api_key")
            or request.headers.get("X-API-Key")
            or request.headers.get("X-Api-Key")
            or ""
        )
        if isinstance(api_key, str):
            api_key = api_key.strip()
        else:
            api_key = str(api_key or "").strip()

        from app.admin.site_settings import get_site_setting
        import secrets

        expected_api_key_db = (get_site_setting("android_sms_api_key", "") or "").strip()
        expected_api_key_config = current_app.config.get("ANDROID_SMS_API_KEY") or ""
        if isinstance(expected_api_key_config, str):
            expected_api_key_config = expected_api_key_config.strip()
        else:
            expected_api_key_config = str(expected_api_key_config).strip()

        expected_api_key = expected_api_key_db or expected_api_key_config

        if not expected_api_key:
            return jsonify({
                "success": False,
                "error": "API key no configurada en el servidor. Configúrala en el panel SMS Android.",
            }), 503

        if not api_key:
            return jsonify({
                "success": False,
                "error": "API key requerida",
            }), 401

        if not secrets.compare_digest(api_key, expected_api_key):
            return jsonify({
                "success": False,
                "error": "API key inválida",
            }), 401
        
        # Obtener sms_config_id si se proporciona, o buscar configuración Android automáticamente
        sms_config_id = data.get("sms_config_id")
        if sms_config_id:
            try:
                sms_config_id = int(sms_config_id)
            except (ValueError, TypeError):
                sms_config_id = None
        else:
            # ✅ MEJORADO: Si no se proporciona sms_config_id, buscar configuración Android
            # Buscar por número primero
            config_by_number = SMSConfig.query.filter_by(phone_number=to_number, is_enabled=True).first()
            if config_by_number:
                sms_config_id = config_by_number.id
            else:
                # Buscar configuración Android desde site_settings
                from app.admin.site_settings import get_site_setting
                android_config_id = get_site_setting("android_sms_config_id", None)
                if android_config_id:
                    try:
                        android_config = SMSConfig.query.get(int(android_config_id))
                        if android_config and android_config.is_enabled:
                            sms_config_id = android_config.id
                    except (ValueError, TypeError):
                        pass
        
        # Procesar el SMS usando el servicio
        from app.services.sms_service import receive_sms_from_android
        result = receive_sms_from_android(
            from_number=from_number,
            to_number=to_number,
            message_body=message_body,
            sms_config_id=sms_config_id
        )
        
        if result["success"]:
            return jsonify(result), 200
        else:
            return jsonify(result), 400
    
    except Exception as e:
        current_app.logger.error(f"Error en receive_sms_from_android endpoint: {e}", exc_info=True)
        return jsonify({
            "success": False,
            "error": "Error interno del servidor"
        }), 500


@api_bp.route("/search_mails2", methods=["POST"])
def search_mails2():
    """
    Ruta para búsqueda usando servidores IMAP2 (para search2.html).
    Las búsquedas son sin restricciones de usuario (incluso si el usuario está logueado),
    pero se aplican los filtros y regex configurados en el servicio.
    
    IMPORTANTE: Esta ruta NO valida permisos de usuario, permitiendo búsquedas
    sin restricciones para cualquier usuario (logueado o no).
    """
    data = request.get_json()
    if not data or "email_to_search" not in data:
        return jsonify({"error": "Missing email_to_search"}), 400

    email_to_search = data["email_to_search"]
    service_id = data.get("service_id")

    # Búsquedas sin restricciones: NO validamos usuario ni permisos
    # Incluso si hay un usuario logueado, ignoramos sus restricciones
    # Pasamos user=None para que use todos los filtros/regex del servicio
    # según la configuración, sin restricciones de usuario
    mail_result = search_and_apply_filters2(email_to_search, service_id, user=None)
    if not mail_result:
        return jsonify({"results": []}), 200

    return jsonify({"results": [mail_result]}), 200

@api_bp.route("/search_imap2_dynamic", methods=["POST"])
def search_imap2_dynamic():
    """
    Ruta para búsqueda usando un servidor IMAP2 específico basado en route_path.
    Usa los filtros y regex asociados directamente al servidor IMAP2.
    
    ACCESO LIBRE: Las plantillas dinámicas de IMAP2 (dominios personalizados, /consulta, etc.)
    están diseñadas para acceso público. No se requiere login para realizar búsquedas.
    Similar a search_mails2.
    """
    data = request.get_json()
    if not data or "email_to_search" not in data:
        return jsonify({"error": "Missing email_to_search"}), 400

    email_to_search = data["email_to_search"]
    imap_server_id = data.get("imap_server_id")
    
    if not imap_server_id:
        return jsonify({"error": "Missing imap_server_id"}), 400

    # Acceso libre: no requerir login (plantillas dinámicas IMAP2 son de uso público)
    user_id = session.get("user_id")
    current_user = User.query.get(user_id) if user_id else None

    mail_result = search_imap2_server_dynamic(email_to_search, imap_server_id, user=current_user)
    if not mail_result:
        return jsonify({"results": []}), 200

    return jsonify({"results": [mail_result]}), 200


@api_bp.route("/imap2/<int:imap_server_id>/2fa/code/<path:email>", methods=["GET"])
@csrf_exempt_api
def get_imap2_2fa_code_for_email(imap_server_id, email):
    """Obtiene el código 2FA actual para un correo específico en un servidor IMAP2 específico"""
    try:
        import pyotp
        import time
        
        # Verificar que el servidor IMAP2 existe
        server = IMAPServer2.query.get_or_404(imap_server_id)
        
        # Normalizar el correo
        email_normalized = email.lower().strip()
        
        # Buscar configuración 2FA específica de este servidor IMAP2
        configs = IMAP2TwoFAConfig.query.filter(
            IMAP2TwoFAConfig.imap_server_id == imap_server_id,
            IMAP2TwoFAConfig.is_enabled == True
        ).all()
        
        matching_config = None
        for cfg in configs:
            emails_list = cfg.get_emails_list()
            if email_normalized in emails_list:
                matching_config = cfg
                break
        
        # Si no hay configuración 2FA para este correo en este servidor, devolver 204 (No Content) en lugar de 404
        if not matching_config:
            return "", 204
        
        # Generar código TOTP
        import base64
        import hashlib
        
        secret_key_raw = matching_config.secret_key
        # Limpieza absoluta del secreto
        secret_key_normalized = secret_key_raw.strip().upper().replace(' ', '').replace('-', '')
        
        def get_code(s, t_val, digits=6):
            try:
                # Caso 1: Secreto es Base32 estándar (lo más común)
                return pyotp.TOTP(s, digits=digits).at(t_val)
            except:
                try:
                    # Caso 2: El secreto fue enviado como texto plano y necesita ser convertido a Base32
                    # (A veces pasa con ciertos generadores)
                    s_b32 = base64.b32encode(s.encode()).decode().replace('=', '')
                    return pyotp.TOTP(s_b32, digits=digits).at(t_val)
                except:
                    return "000000"

        current_time = int(time.time())
        current_code = get_code(secret_key_normalized, current_time)
        
        time_remaining = 30 - (current_time % 30)
        
        return jsonify({
            "success": True,
            "code": current_code,
            "time_remaining": time_remaining,
            "email": email_normalized
        }), 200
        
    except Exception as e:
        current_app.logger.error(f"Error al generar código 2FA de IMAP2: {e}", exc_info=True)
        return jsonify({"error": f"Error al generar código 2FA: {str(e)}"}), 500


@api_bp.route("/external/search", methods=["POST"])
@csrf_exempt_api
def external_search():
    """
    API externa para búsqueda de correos desde otros proyectos.
    
    Las 2 condiciones solo AUTORIZAN el uso de la API externa (no otorgan acceso total):
    1. Mismo usuario en ambos proyectos
    2. Usuario que coincide con el nombre del dominio del proyecto B (sin extensión)
       Ejemplo: dominio "tupremiumm.com" -> usuario "tupremiumm"
    
    Una vez autorizado, el usuario se trata como NORMAL con todas sus restricciones
    (filtros, regex, SMS, reglas de seguridad). Solo el ADMIN_USER oficial tiene acceso total.
    """
    # ===== SEGURIDAD: Rate Limiting =====
    client_ip = get_client_ip()
    if not check_rate_limit(client_ip):
        current_app.logger.warning(f"[RATE-LIMIT] IP {client_ip} excedió límite de {RATE_LIMIT_REQUESTS} requests/minuto")
        return jsonify({"error": "Rate limit exceeded. Please try again later."}), 429
    
    # ===== SEGURIDAD: Validación de request.host =====
    if not validate_request_host():
        current_app.logger.warning(f"[SECURITY] Request host inválido: {request.host}")
        return jsonify({"error": "Invalid request host"}), 403
    
    # ===== SEGURIDAD: Límite de tamaño de payload JSON =====
    MAX_JSON_SIZE = 10 * 1024  # 10KB máximo (suficiente para peticiones pequeñas)
    if request.content_length and request.content_length > MAX_JSON_SIZE:
        current_app.logger.warning(f"[SECURITY] Payload demasiado grande: {request.content_length} bytes")
        return jsonify({"error": "Payload too large"}), 413
    
    data = request.get_json()
    if not data:
        return jsonify({"error": "No data received"}), 400
        
    token = data.get("token")
    email_to_search = data.get("email_to_search")
    origin_user = data.get("origin_user") # Usuario que envía desde Proyecto A
    origin_domain = data.get("origin_domain") # Dominio del proyecto A (opcional, para logging)
    raw_ext_sid = data.get("service_id")
    ext_service_id = _parse_optional_service_id(raw_ext_sid)
    service_name_raw = data.get("service_name")
    match_key_raw = data.get("service_match_key") or data.get("match_key")
    # service_id numérico inválido: puede resolverse por match_key o nombre en el otro proyecto
    if raw_ext_sid is not None and str(raw_ext_sid).strip() != "" and ext_service_id is None:
        sn_ok = isinstance(service_name_raw, str) and bool(service_name_raw.strip())
        mk_ok = isinstance(match_key_raw, str) and bool(match_key_raw.strip())
        if not (sn_ok or mk_ok):
            return jsonify({"error": "service_id inválido"}), 400

    if not token or not email_to_search:
        return jsonify({"error": "Missing token or email_to_search"}), 400
    
    # ===== SEGURIDAD: Validación de formato de email =====
    if not validate_email_format(email_to_search):
        current_app.logger.warning(f"[SECURITY] Email inválido recibido: {safe_log_email(email_to_search)}")
        return jsonify({"error": "Invalid email format"}), 400
    
    # ===== SEGURIDAD: Validación de origin_user =====
    if origin_user and not validate_origin_user(origin_user):
        current_app.logger.warning(f"[SECURITY] origin_user inválido recibido")
        return jsonify({"error": "Invalid origin_user format"}), 400
    
    # ===== SEGURIDAD: Validación de origin_domain =====
    if origin_domain and not validate_origin_domain(origin_domain):
        current_app.logger.warning(f"[SECURITY] origin_domain no permitido: {origin_domain}")
        return jsonify({"error": "Origin domain not allowed"}), 403
        
    # ===== SEGURIDAD: Protección timing attack en comparación de tokens =====
    # Usar comparación constante en tiempo para prevenir timing attacks
    user = None
    if token:
        # Buscar todos los usuarios con tokens (para evitar timing attack)
        all_users = User.query.filter(User.master_token.isnot(None)).all()
        for u in all_users:
            if u.master_token and secrets.compare_digest(u.master_token, token):
                user = u
                break
    
    if not user:
        # Usar mismo tiempo de respuesta aunque el token sea inválido
        secrets.compare_digest("dummy", "dummy")
        return jsonify({"error": "Invalid token"}), 401

    from app.store.partner_api import partner_external_scope_forbidden

    ip_deny = partner_external_scope_forbidden(user, 'codes')
    if ip_deny is not None:
        return ip_deny

    # Verificar si es admin oficial del proyecto B ANTES de validar enabled
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    is_admin_project_b = (user.username == admin_username and user.parent_id is None)
    
    # IMPORTANTE: El admin del proyecto B NO tiene restricciones, incluso si está inhabilitado
    # Solo los usuarios normales del proyecto B deben estar habilitados para recibir consultas externas
    if not is_admin_project_b and not user.enabled:
        return jsonify({"error": "User is disabled"}), 403

    # --- VALIDACIÓN DE LAS 2 CONDICIONES (PROYECTO B) ---
    authorized = False
    
    # Condición 1: Mismo usuario en ambos proyectos (Confianza total)
    if origin_user and origin_user.lower() == user.username.lower():
        authorized = True
        
    # Condición 2: El usuario en este proyecto se llama como el nombre del dominio (sin extensión)
    # Ejemplo: dominio "tupremiumm.com" -> usuario "tupremiumm"
    # Esto protege la identidad del admin y no revela si es admin o usuario normal
    else:
        # Obtener nombre del dominio de este proyecto (B) sin extensión
        my_host = request.host.lower().split(':')[0] # e.g. "tupremiumm.com"
        my_domain_name = my_host.split('.')[0] # e.g. "tupremiumm"
        
        # Solo aceptar el nombre del dominio sin extensión
        if user.username.lower() == my_domain_name:
            authorized = True

    if not authorized:
        # ===== SEGURIDAD: Logging seguro (no exponer datos sensibles) =====
        current_app.logger.warning(
            f"[AUTH-FAILED] External search denied for user: {user.username}. "
            f"Origin user '{origin_user or 'unknown'}' does not match security conditions."
        )
        return jsonify({"error": "Unauthorized: Security conditions not met"}), 403

    email_normalized = email_to_search.lower().strip()
    # Correo de prueba de conexión: no consultar IMAP ni SMS.
    if email_normalized in {
        "linked-api-probe@example.com",
        "linked-licenses-api-probe@example.com",
    }:
        return jsonify({"results": []}), 200

    # ===== SEGURIDAD: Logging seguro (no exponer datos sensibles) =====
    current_app.logger.info(
        f"[EXTERNAL-SEARCH] Authorized! User: {user.username} | "
        f"Search: {safe_log_email(email_to_search)} | "
        f"From: {origin_user or 'unknown'} | "
        f"Domain: {origin_domain or 'unknown'}"
    )

    # Mismo servicio lógico que en el proyecto origen: por nombre si el id numérico no coincide entre BDs
    resolved_sid = _resolve_external_service_id(
        ext_service_id, service_name_raw, match_key_raw
    )
    if resolved_sid:
        guest_button = ServiceModel.query.get(resolved_sid)
        if not service_allowed_in_partner_api(guest_button):
            return jsonify({"results": []}), 200

    # --- VALIDACIONES DE CORREOS (misma idea que search_mails: sin usar TwoFAConfig) ---
    # Aplicar las mismas validaciones que search_mails
    # IMPORTANTE: El admin del proyecto B NO tiene restricciones (incluso si está inhabilitado)
    if not _is_site_admin(user) and _email_reserved_for_other_user(user, email_normalized):
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    if user_mail_not_on_list(user, email_normalized, require_link=True):
        from app.services.search_service import MailPermissionDenied

        try:
            mail_result = search_linked_projects_only(
                email_to_search, user, service_id=resolved_sid
            )
        except MailPermissionDenied:
            return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
        if mail_result:
            return jsonify({"results": [mail_result]}), 200
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403

    # IMPORTANTE: Pasamos el usuario REAL del proyecto B para que se respeten TODAS sus reglas
    # resolved_sid: servicio local tras resolver por nombre si vino desde otro proyecto
    from app.services.search_service import MailPermissionDenied

    try:
        mail_result = search_and_apply_filters(
            email_to_search,
            service_id=resolved_sid,
            user=user,
            api_buttons_only=True,
        )
    except MailPermissionDenied:
        return jsonify({"error": MAIL_PERMISSION_MESSAGE}), 403
    
    partner_service = ServiceModel.query.get(resolved_sid) if resolved_sid else None
    partner_extra = {}
    if (
        partner_service
        and getattr(partner_service, "consult_sms_2fa", False)
        and (partner_service.visibility_mode or "") != "sms"
    ):
        partner_extra = _button_extra_payload(
            partner_service, email_to_search, user, for_api=True
        )

    if mail_result:
        payload = {"results": [mail_result]}
        payload.update(partner_extra)
        return jsonify(payload), 200

    if partner_extra:
        extra_sms = partner_extra.get("extra_sms") or {}
        messages = extra_sms.get("sms_messages") or []
        if messages:
            return jsonify({
                "results": [{
                    "sms_messages": messages,
                    "sms_config_phone": extra_sms.get("sms_config_phone", ""),
                    "email_searched": email_to_search,
                    "is_sms_result": True,
                }],
                "fetch_2fa": bool(partner_extra.get("fetch_2fa")),
            }), 200
        return jsonify({"results": [], "fetch_2fa": bool(partner_extra.get("fetch_2fa"))}), 200

    # Intentar búsqueda en SMS (también con el usuario real para respetar sus reglas)
    # Pasar origin_domain para logging y trazabilidad
    sms_response = search_sms_messages(email_to_search, user=user, origin_domain=origin_domain)
    
    if sms_response.status_code == 200:
        return sms_response
        
    return jsonify({"results": []}), 200


@api_bp.route("/external/licenses/search", methods=["POST"])
@csrf_exempt_api
def external_licenses_search():
    """
    API externa de licencias.

    Usa el token del usuario (el mismo de códigos). La IP tiene que tener
    marcado el permiso de licencias en IPs permitidas.
    """
    client_ip = get_client_ip()
    if not check_rate_limit(client_ip):
        return jsonify({"error": "Rate limit exceeded. Please try again later."}), 429

    if not validate_request_host():
        return jsonify({"error": "Invalid request host"}), 403

    MAX_JSON_SIZE = 10 * 1024
    if request.content_length and request.content_length > MAX_JSON_SIZE:
        return jsonify({"error": "Payload too large"}), 413

    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "No data received"}), 400

    token = (data.get("token") or "").strip()
    if not token:
        return jsonify({"error": "Missing token"}), 400

    user = None
    all_users = User.query.filter(User.master_token.isnot(None)).all()
    for u in all_users:
        if u.master_token and secrets.compare_digest(u.master_token, token):
            user = u
            break
    if not user:
        secrets.compare_digest("dummy", "dummy")
        return jsonify({"error": "Invalid token"}), 401

    from app.store.partner_api import partner_external_scope_forbidden

    ip_deny = partner_external_scope_forbidden(user, 'licenses')
    if ip_deny is not None:
        return ip_deny

    from app.store.models import LicenseAccount

    email = (data.get('email') or data.get('email_to_search') or '').strip().lower()
    query = LicenseAccount.query.filter(LicenseAccount.assigned_to_user_id == user.id)
    if email:
        query = query.filter(db.func.lower(LicenseAccount.email) == email)
    accounts = query.order_by(LicenseAccount.id.desc()).limit(50).all()
    results = []
    for acc in accounts:
        lic = getattr(acc, 'license', None)
        product = ''
        if lic is not None and getattr(lic, 'product', None) is not None:
            product = lic.product.name or ''
        expires = acc.expires_at.isoformat() if acc.expires_at else None
        results.append({
            'id': acc.id,
            'product': product,
            'email': acc.email or '',
            'identifier': acc.account_identifier or '',
            'status': acc.status or '',
            'expires_at': expires,
        })
    return jsonify({'results': results, 'scope': 'licenses'}), 200

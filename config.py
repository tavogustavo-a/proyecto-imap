import os
from datetime import timedelta

from branding_domain import load_site_branding

basedir = os.path.abspath(os.path.dirname(__file__))
_site = load_site_branding() or {}

class Config:
    FLASK_ENV = os.getenv("FLASK_ENV", "development")
    DEBUG = (FLASK_ENV == "development")
    
    BLOCK_TIME_MINUTES = int(os.getenv("BLOCK_TIME_MINUTES", 5))
    ALLOWED_ATTEMPTS = int(os.getenv("ALLOWED_ATTEMPTS", 5))

    ADMIN_USER = os.getenv("ADMIN_USER") or ("admin" if FLASK_ENV == "development" else None)
    ADMIN_PASS = os.getenv("ADMIN_PASS") or ("adminpass" if FLASK_ENV == "development" else None)

    if FLASK_ENV != "development" and (not ADMIN_USER or not ADMIN_PASS):
        raise RuntimeError("ADMIN_USER y ADMIN_PASS deben estar definidos en producción.")

    # SQLite por defecto en instance/dev.db (copias en instance/backups).
    # No usar sqlite:///dev.db solo: en el cwd del proyecto suele crear otro archivo vacío
    # que no coincide con la BD donde persisten usuarios/inventario.
    DATABASE_PATH = os.path.join(basedir, 'instance', 'dev.db')
    _db_uri_default = 'sqlite:///' + DATABASE_PATH.replace('\\', '/')
    _env_db_uri = os.getenv('DATABASE_URI')
    if _env_db_uri and str(_env_db_uri).strip():
        DATABASE_URI = str(_env_db_uri).strip()
    else:
        DATABASE_URI = _db_uri_default
    SQLALCHEMY_DATABASE_URI = DATABASE_URI
    # Copias automáticas SQLite (instance/backups)
    BACKUPS_DIR = os.path.join(basedir, 'instance', 'backups')
    AUTO_BACKUP_MAX_FILES = int(os.getenv('AUTO_BACKUP_MAX_FILES', '5'))
    # Espacio libre mínimo en disco (MB) para crear backups y avisar al admin si falta.
    MIN_FREE_DISK_MB = int(os.getenv('MIN_FREE_DISK_MB', '500'))
    # Umbral (GB) bajo el cual se pausan ventas y subidas de archivos del chat, con aviso al admin.
    DISK_SPACE_MIN_FREE_GB = float(os.getenv('DISK_SPACE_MIN_FREE_GB', '2'))
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    # Limitar conexiones por worker (evita saturar PostgreSQL con varios procesos Gunicorn).
    if str(DATABASE_URI).startswith('postgresql'):
        SQLALCHEMY_ENGINE_OPTIONS = {
            'pool_size': int(os.getenv('SQLALCHEMY_POOL_SIZE', '2')),
            'max_overflow': int(os.getenv('SQLALCHEMY_MAX_OVERFLOW', '2')),
            'pool_pre_ping': True,
            'pool_recycle': int(os.getenv('SQLALCHEMY_POOL_RECYCLE', '300')),
        }
    elif str(DATABASE_URI).startswith('sqlite'):
        # Espera corta ante lock: con gevent, el wait de SQLite (código C) congela
        # TODO el proceso; 5s evita frisadas largas y WAL reduce los choques.
        SQLALCHEMY_ENGINE_OPTIONS = {
            'connect_args': {'timeout': int(os.getenv('SQLITE_BUSY_TIMEOUT', '5'))},
        }

    TWOFA_KEY = os.getenv("TWOFA_KEY")
    if not TWOFA_KEY:
        if FLASK_ENV == "development":
            TWOFA_KEY = "Z3B3dHBCQ3I0R2lCTHFnTE9CZ1FtZ3k2RXB4OXlnQ2g="
            print("[WARN] Usando TWOFA_KEY insegura por defecto SOLO para desarrollo.")
        else:
            raise RuntimeError("TWOFA_KEY no configurada en entorno de producción.")
    TWOFA_METHOD = os.getenv("TWOFA_METHOD", "TOTP")

    # ===== CONFIGURACIÓN SERVIDOR SMTP =====
    # Puerto 25 para recepción de emails (SMTP entrante)
    # Puerto 587 para envío de emails (SMTP saliente)
    
    # Puerto SMTP para recibir emails
    SMTP_PORT = int(os.getenv("SMTP_PORT", "25"))
    SMTP_HOST = os.getenv("SMTP_HOST", "0.0.0.0")
    
    # Puerto SMTP para enviar emails (reply/forward)
    SMTP_SEND_PORT = int(os.getenv("SMTP_SEND_PORT", "587"))
    SMTP_SEND_HOST = os.getenv("SMTP_SEND_HOST", "127.0.0.1")

    # Para sesión permanente de 15 días
    PERMANENT_SESSION_LIFETIME = timedelta(days=15)

    # SSE recargas multi-worker (Gunicorn): pub/sub Redis (BALANCE_RECHARGE_EVENTS_REDIS_URL, REDIS_URL o REDIS_HOST).
    _br_events_redis = (
        (os.getenv('BALANCE_RECHARGE_EVENTS_REDIS_URL') or os.getenv('REDIS_URL') or '').strip()
    )
    if not _br_events_redis:
        _redis_host = (os.getenv('REDIS_HOST') or '').strip()
        if _redis_host:
            _redis_port = (os.getenv('REDIS_PORT') or '6379').strip()
            _redis_db = (os.getenv('REDIS_DB') or '0').strip()
            _redis_password = (os.getenv('REDIS_PASSWORD') or '').strip()
            if _redis_password:
                _br_events_redis = (
                    f'redis://:{_redis_password}@{_redis_host}:{_redis_port}/{_redis_db}'
                )
            else:
                _br_events_redis = f'redis://{_redis_host}:{_redis_port}/{_redis_db}'
    BALANCE_RECHARGE_EVENTS_REDIS_URL = _br_events_redis or None

    # Si estás en producción, setea estas variables en .env
    SESSION_COOKIE_SECURE_ENV = os.getenv("SESSION_COOKIE_SECURE")
    if SESSION_COOKIE_SECURE_ENV is not None:
        # Si está configurado en .env, usar ese valor
        SESSION_COOKIE_SECURE = (SESSION_COOKIE_SECURE_ENV == "True")
    else:
        # Si no está configurado, usar False en desarrollo y True en producción
        SESSION_COOKIE_SECURE = (FLASK_ENV != "development")
        if FLASK_ENV == "development":
            print("[INFO] SESSION_COOKIE_SECURE=False en desarrollo (permite HTTP).")
    
    # La app de Play abre el sitio en su WebView. Con Lax esa ventana no
    # devuelve la cookie en el POST del login y SeaSurf responde Forbidden.
    # None + Secure sí viaja en ese envío. En HTTP local se queda Lax:
    # el navegador rechaza None si la cookie no es Secure.
    _samesite_env = (os.getenv("SESSION_COOKIE_SAMESITE") or "").strip()
    if _samesite_env:
        SESSION_COOKIE_SAMESITE = _samesite_env
    elif SESSION_COOKIE_SECURE:
        SESSION_COOKIE_SAMESITE = "None"
    else:
        SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_HTTPONLY = (os.getenv("SESSION_COOKIE_HTTPONLY", "True") == "True")
    # La cookie del token CSRF tiene que viajar igual que la de sesión.
    # Si una se guarda y la otra no, el login de la app vuelve a Forbidden.
    CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
    CSRF_COOKIE_SAMESITE = SESSION_COOKIE_SAMESITE

    # Tamaño del pool gevent (para búsqueda IMAP en paralelo)
    GEVENT_POOL_SIZE = int(os.getenv("GEVENT_POOL_SIZE", "40"))
    
    # ✅ NUEVO: Configuración para archivos grandes
    MAX_CONTENT_LENGTH = 1000 * 1024 * 1024  # 1GB máximo
    MAX_CONTENT_PATH = None  # Sin límite de ruta
    
    # ✅ NUEVO: Configuración para SocketIO
    SOCKETIO_HOST = os.getenv('SOCKETIO_HOST', '0.0.0.0')
    SOCKETIO_PORT = int(os.getenv('SOCKETIO_PORT', 5001))
    SOCKETIO_DEBUG = (FLASK_ENV == 'development')
    # Preferí DOMINIO.txt; .env solo si querés forzar una lista distinta
    SOCKETIO_CORS_ORIGINS = (
        os.getenv('SOCKETIO_CORS_ORIGINS')
        or _site.get('cors_origins')
        or None
    )
    if not SOCKETIO_CORS_ORIGINS:
        if FLASK_ENV == "development":
            SOCKETIO_CORS_ORIGINS = "*"
            print("[WARN] Usando SOCKETIO_CORS_ORIGINS='*' (permite todos los orígenes) SOLO para desarrollo.")
        else:
            raise RuntimeError(
                "SOCKETIO_CORS_ORIGINS no configurada: definí DOMINIO.txt en la raíz "
                "o SOCKETIO_CORS_ORIGINS en .env."
            )
    # --- Seguridad ---------------------------------------------------------
    _INSECURE_SECRET_KEYS = frozenset({
        "dev-secret-key-change-me",
        "changeme",
        "secret",
        "secret_key",
        "change-me",
    })
    _INSECURE_ADMIN_SECURITY_CODES = frozenset({
        "cambia-esto-en-produccion",
        "changeme",
        "change-me",
    })

    ADMIN_CONFIG_SECURITY_CODE = os.getenv("ADMIN_CONFIG_SECURITY_CODE")
    if not ADMIN_CONFIG_SECURITY_CODE:
        if FLASK_ENV == "development":
            ADMIN_CONFIG_SECURITY_CODE = "cambia-esto-en-produccion"
            print("[WARN] Usando ADMIN_CONFIG_SECURITY_CODE insegura por defecto SOLO para desarrollo.")
        else:
            raise RuntimeError("ADMIN_CONFIG_SECURITY_CODE no configurada en entorno de producción.")
    elif FLASK_ENV != "development" and ADMIN_CONFIG_SECURITY_CODE.strip() in _INSECURE_ADMIN_SECURITY_CODES:
        raise RuntimeError(
            "ADMIN_CONFIG_SECURITY_CODE insegura en producción. "
            "Definí un valor fuerte distinto del placeholder de desarrollo."
        )

    SECRET_KEY = os.getenv("SECRET_KEY")
    if not SECRET_KEY:
        if FLASK_ENV == "development":
            SECRET_KEY = "dev-secret-key-change-me"
            print("[WARN] Usando SECRET_KEY insegura por defecto SOLO para desarrollo.")
        else:
            raise RuntimeError("SECRET_KEY no configurada en entorno de producción.")
    elif FLASK_ENV != "development" and SECRET_KEY.strip() in _INSECURE_SECRET_KEYS:
        raise RuntimeError(
            "SECRET_KEY insegura en producción. "
            "Definí un valor fuerte distinto del placeholder de desarrollo."
        )
    
    # ✅ Configuración para recibir SMS desde Android
    # Obligatoria en el endpoint /api/sms/android-receive (BD o esta env).
    ANDROID_SMS_API_KEY = os.getenv("ANDROID_SMS_API_KEY", None)

    # Bemovil (distribuidor). Token de staging o producción, o celular y clave del portal.
    BEMOVIL_API_BASE = os.getenv("BEMOVIL_API_BASE", "https://apiv2.bemovil.net").rstrip("/")
    BEMOVIL_TOKEN = os.getenv("BEMOVIL_TOKEN", None)
    BEMOVIL_CELLPHONE = os.getenv("BEMOVIL_CELLPHONE", None)
    BEMOVIL_PASSWORD = os.getenv("BEMOVIL_PASSWORD", None)
    BEMOVIL_COUNTRY = os.getenv("BEMOVIL_COUNTRY", "CO")

    # Push nativo app Android (FCM HTTP v1 — cuenta de servicio).
    # Ruta al JSON de Firebase → Project settings → Service accounts → Generate new private key.
    FCM_SERVICE_ACCOUNT_FILE = os.getenv("FCM_SERVICE_ACCOUNT_FILE", None)
    # Legacy (ya no disponible en proyectos nuevos). Se mantiene por compatibilidad.
    FCM_SERVER_KEY = os.getenv("FCM_SERVER_KEY", None)

    # App Links: package desde DOMINIO.txt → com.<dominio>.app (+ legado Capacitor).
    # No hace falta ANDROID_APP_PACKAGE en .env salvo override puntual.
    # Huellas SHA-256 sí van en .env (keystore / Play App Signing).
    ANDROID_APP_PACKAGE = (
        os.getenv("ANDROID_APP_PACKAGE")
        or _site.get("android_app_package")
        or "com.imap.storeclient"
    )
    ANDROID_APP_SHA256_FINGERPRINTS = os.getenv("ANDROID_APP_SHA256_FINGERPRINTS", "")
    # Origen público (útil para logs / enlaces); viene de DOMINIO.txt
    PUBLIC_SITE_URL = os.getenv("PUBLIC_SITE_URL") or _site.get("site_url") or ""

    # Chatbot respuestas-preguntas (opcional, capa gratuita de Google / Groq)
    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", None)
    GROQ_API_KEY = os.getenv("GROQ_API_KEY", None)

    # CSP: sin 'unsafe-inline' en script-src (JS en archivos externos).
    # En producción el header lo pone nginx; Flask solo si CONTENT_SECURITY_POLICY_FROM_APP=1.
    _CSP_DEFAULT = (
        "default-src 'self'; "
        "media-src 'self' data: blob: https://drive.google.com; "
        "script-src 'self' https://apis.google.com https://accounts.google.com "
        "https://cdn.socket.io https://cdnjs.cloudflare.com https://code.iconify.design; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://www.gstatic.com; "
        "img-src 'self' data: blob: https://cdn.jsdelivr.net https://api.iconify.design https://t2.gstatic.com "
        "https://ssl.gstatic.com https://www.gstatic.com https://*.gstatic.com "
        "https://raw.githubusercontent.com https://github.com https://*.github.com "
        "https://*.disney-plus.net https://*.mail.disneyplus.com https://*.mail2.disneyplus.com "
        "https://*.hbo.com https://*.hbomax.com https://*.vix.com https://braze-images.com "
        "https://*.crunchyroll.com https://cdn-web-assets.dyspatch.io https://*.canva.com "
        "https://*.pplusstatic.com https://m.media-amazon.com https://*.primevideo.com "
        "https://*.scdn.co https://*.netflix.net https://*.nflxext.com https://*.nflximg.net "
        "https://image.tmdb.org https://openweathermap.org "
        "https://lh3.googleusercontent.com https://*.googleusercontent.com https://drive.google.com; "
        "font-src 'self' https://fonts.gstatic.com https://*.scdn.co https://*.nflxext.com; "
        "connect-src 'self' https://www.googleapis.com https://api.themoviedb.org "
        "https://api.iconify.design https://tupremiumm.com wss://tupremiumm.com "
        "ws://tupremiumm.com https://cdn.socket.io https://cdnjs.cloudflare.com; "
        "frame-ancestors 'self'; "
        "frame-src 'self' https://drive.google.com https://www.youtube.com "
        "https://www.youtube-nocookie.com; "
        "form-action 'self'; "
        "base-uri 'self'; "
        "object-src 'none'"
    )
    CONTENT_SECURITY_POLICY = (os.getenv("CONTENT_SECURITY_POLICY") or "").strip() or _CSP_DEFAULT
    CONTENT_SECURITY_POLICY_FROM_APP = (
        (os.getenv("CONTENT_SECURITY_POLICY_FROM_APP") or "").strip().lower()
        in ("1", "true", "yes", "on")
    ) or (FLASK_ENV == "development")
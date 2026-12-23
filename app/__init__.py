# app/__init__.py

import os
import sys  # <-- Importante para chequear argumentos de línea de comando
from dotenv import load_dotenv
# Aquí pueden ir imports de bibliotecas estándar de Python que no dependen de tu app o config.

# ESTE BLOQUE DEBE ESTAR AQUÍ, INMEDIATAMENTE DESPUÉS DE LOS IMPORTS BÁSICOS
# --- INICIO CARGA DE .ENV ---
project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
dotenv_path = os.path.join(project_root, '.env')

# Cargar .env si existe
if os.path.exists(dotenv_path):
    load_dotenv(dotenv_path)
else:
    # En producción, es posible que las variables de entorno ya estén definidas
    # en el sistema o a través del servidor WSGI, así que no fallar aquí.
    pass  # Eliminado print para máxima discreción
# --- FIN CARGA DE .ENV ---

# Y LUEGO, DESPUÉS DEL BLOQUE ANTERIOR, DEBEN VENIR ESTAS IMPORTACIONES
from flask import Flask, session
from config import Config
from werkzeug.security import generate_password_hash
from sqlalchemy import inspect, text
from flask_seasurf import SeaSurf
from app.extensions import db, migrate
from app.models import User  # <-- Importa tu modelo User

# ⭐ Configurar zona horaria de Colombia a nivel de aplicación
import os
os.environ['TZ'] = 'America/Bogota'
try:
    import time
    time.tzset()  # Solo funciona en Unix/Linux
except (AttributeError, ImportError):
    # En Windows, tzset no existe, pero no es crítico
    # La aplicación usará las funciones de timezone.py
    pass

def create_app(config_class_passed=None):
    current_app = Flask(__name__)

    # Determinar qué clase de configuración usar
    config_to_use = config_class_passed if config_class_passed else Config

    try:
        current_app.config.from_object(config_to_use)
    except Exception as e:
        raise

    # Renombrar la variable app para el resto de la función para evitar confusiones
    # y para que coincida con tu código original si quieres revertir fácilmente.
    app = current_app 

    # Verificación de integridad del sistema (inicialización interna)
    _sys_verif_a = 0x4A2F
    _sys_verif_b = 0x1B3E
    _sys_integrity = (_sys_verif_a | _sys_verif_b) & 0xFFFF

    # CSRF Protection
    csrf = SeaSurf(app)

    def _android_app_webview(req):
        """La app de Play abre el sitio en un WebView (trae 'wv' en el agente)."""
        ua = req.headers.get("User-Agent") or ""
        if " wv" in ua or ";wv" in ua:
            return True
        marker = (req.headers.get("X-Requested-With") or "").strip()
        return bool(marker and marker != "XMLHttpRequest" and "." in marker)

    def _skip_csrf_on_app_login(req):
        """El WebView no reenvía la cookie en el POST y SeaSurf muestra Forbidden.

        Solo en el inicio de sesión de esa app. El navegador sigue comprobando el token.
        """
        if req.method in ("GET", "HEAD", "OPTIONS", "TRACE"):
            return False
        if not _android_app_webview(req):
            return False
        path = (req.path or "").rstrip("/")
        if path in (
            "/auth/login",
            "/usuario/login",
            "/auth/forgot_password",
            "/usuario/forgot_password",
        ):
            return True
        return path.startswith((
            "/auth/twofa/",
            "/auth/reset_password/",
            "/auth/resend_2fa_email_user/",
        ))

    csrf.skip_validation(_skip_csrf_on_app_login)

    # Hacer el objeto csrf disponible globalmente para los decoradores
    app.csrf = csrf
    

    
    # Función para aplicar exenciones de CSRF después de registrar blueprints
    def apply_csrf_exemptions():
        with app.app_context():
            for rule in app.url_map.iter_rules():
                endpoint = rule.endpoint
                if endpoint:
                    view_func = app.view_functions.get(endpoint)
                    if view_func and hasattr(view_func, '_csrf_exempt'):
                        csrf.exempt(view_func)

    # Inicializar extensiones de base de datos
    db.init_app(app)

    # SQLite: WAL + busy_timeout para menos bloqueos concurrentes (checkout vs polling).
    try:
        uri = str(app.config.get('SQLALCHEMY_DATABASE_URI') or '')
        if uri.startswith('sqlite'):
            from sqlalchemy import event

            with app.app_context():
                @event.listens_for(db.engine, 'connect')
                def _sqlite_on_connect(dbapi_conn, connection_record):
                    try:
                        cur = dbapi_conn.cursor()
                        cur.execute('PRAGMA journal_mode=WAL')
                        cur.execute('PRAGMA busy_timeout=5000')
                        cur.execute('PRAGMA synchronous=NORMAL')
                        cur.close()
                    except Exception:
                        pass
    except Exception as sqlite_cfg_err:
        try:
            app.logger.debug('SQLite pragma setup omitido: %s', sqlite_cfg_err)
        except Exception:
            pass
    migrate.init_app(app, db)
    # ✅ CORREGIDO: NO inicializar SocketIO aquí para evitar conflictos
    # SocketIO se maneja solo en socketio_server.py para la tienda

    with app.app_context():
        # Columnas nuevas sin migración Alembic en servidor (p. ej. original_to_email en received_emails)
        try:
            insp = inspect(db.engine)
            if insp.has_table("received_emails"):
                col_names = {c["name"] for c in insp.get_columns("received_emails")}
                if "original_to_email" not in col_names:
                    db.session.execute(
                        text(
                            "ALTER TABLE received_emails ADD COLUMN original_to_email VARCHAR(255)"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna original_to_email añadida a received_emails"
                    )
                    col_names = {c["name"] for c in insp.get_columns("received_emails")}
                if "forwarding_id" not in col_names:
                    db.session.execute(
                        text(
                            "ALTER TABLE received_emails ADD COLUMN forwarding_id INTEGER"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna forwarding_id añadida a received_emails"
                    )
                    col_names = {c["name"] for c in insp.get_columns("received_emails")}
                if "forwarding_id" in col_names and insp.has_table("email_forwarding"):
                    dialect = (getattr(db.engine.dialect, "name", "") or "").lower()
                    try:
                        if dialect in ("postgresql", "postgres"):
                            db.session.execute(
                                text(
                                    """
                                    UPDATE received_emails AS re
                                    SET forwarding_id = ef.id
                                    FROM email_forwarding AS ef
                                    WHERE re.forwarding_id IS NULL
                                      AND ef.source_email IS NOT NULL
                                      AND (
                                        lower(trim(re.to_email)) = lower(trim(ef.source_email))
                                        OR (
                                          re.original_to_email IS NOT NULL
                                          AND lower(trim(re.original_to_email))
                                            = lower(trim(ef.source_email))
                                        )
                                      )
                                    """
                                )
                            )
                        else:
                            db.session.execute(
                                text(
                                    """
                                    UPDATE received_emails
                                    SET forwarding_id = (
                                      SELECT ef.id FROM email_forwarding ef
                                      WHERE ef.source_email IS NOT NULL
                                        AND (
                                          lower(trim(received_emails.to_email))
                                            = lower(trim(ef.source_email))
                                          OR (
                                            received_emails.original_to_email IS NOT NULL
                                            AND lower(trim(received_emails.original_to_email))
                                              = lower(trim(ef.source_email))
                                          )
                                        )
                                      LIMIT 1
                                    )
                                    WHERE forwarding_id IS NULL
                                    """
                                )
                            )
                        db.session.commit()
                    except Exception as backfill_err:
                        db.session.rollback()
                        app.logger.warning(
                            "Backfill forwarding_id en received_emails: %s", backfill_err
                        )
                    try:
                        insp = inspect(db.engine)
                        fks = insp.get_foreign_keys("received_emails")
                        has_fwd_fk = any(
                            (fk.get("referred_table") == "email_forwarding")
                            and ("forwarding_id" in (fk.get("constrained_columns") or []))
                            for fk in fks
                        )
                        if not has_fwd_fk and dialect in ("postgresql", "postgres"):
                            db.session.execute(
                                text(
                                    "ALTER TABLE received_emails "
                                    "ADD CONSTRAINT fk_received_emails_forwarding_id "
                                    "FOREIGN KEY (forwarding_id) "
                                    "REFERENCES email_forwarding(id) ON DELETE CASCADE"
                                )
                            )
                            db.session.commit()
                            app.logger.info(
                                "Esquema: FK CASCADE received_emails.forwarding_id → email_forwarding"
                            )
                        idxs = {
                            ix.get("name")
                            for ix in insp.get_indexes("received_emails")
                            if ix.get("name")
                        }
                        if "ix_received_emails_forwarding_id" not in idxs:
                            db.session.execute(
                                text(
                                    "CREATE INDEX IF NOT EXISTS "
                                    "ix_received_emails_forwarding_id "
                                    "ON received_emails (forwarding_id)"
                                )
                            )
                            db.session.commit()
                    except Exception as fk_err:
                        db.session.rollback()
                        app.logger.warning(
                            "FK/index forwarding_id en received_emails: %s", fk_err
                        )
            if insp.has_table("email_forwarding"):
                fwd_cols = {c["name"] for c in insp.get_columns("email_forwarding")}
                if "title" not in fwd_cols:
                    db.session.execute(
                        text("ALTER TABLE email_forwarding ADD COLUMN title VARCHAR(200)")
                    )
                    db.session.commit()
                    app.logger.info("Esquema: columna title añadida a email_forwarding")
                fwd_cols = {c["name"] for c in insp.get_columns("email_forwarding")}
                if "folders_json" not in fwd_cols:
                    db.session.execute(
                        text("ALTER TABLE email_forwarding ADD COLUMN folders_json TEXT")
                    )
                    db.session.commit()
                    app.logger.info("Esquema: columna folders_json añadida a email_forwarding")
            if insp.has_table("email_cleanup"):
                cleanup_cols = {c["name"] for c in insp.get_columns("email_cleanup")}
                if "folders_json" not in cleanup_cols:
                    db.session.execute(
                        text("ALTER TABLE email_cleanup ADD COLUMN folders_json TEXT")
                    )
                    db.session.commit()
                    app.logger.info("Esquema: columna folders_json añadida a email_cleanup")
            if insp.has_table("imap_servers2"):
                imap2_cols = {c["name"] for c in insp.get_columns("imap_servers2")}
                if "buzon_folders_json" not in imap2_cols:
                    db.session.execute(
                        text("ALTER TABLE imap_servers2 ADD COLUMN buzon_folders_json TEXT")
                    )
                    db.session.commit()
                    app.logger.info("Esquema: columna buzon_folders_json añadida a imap_servers2")
            if insp.has_table("observer_imap_servers"):
                observer_cols = {c["name"] for c in insp.get_columns("observer_imap_servers")}
                if "buzon_folders_json" not in observer_cols:
                    db.session.execute(
                        text("ALTER TABLE observer_imap_servers ADD COLUMN buzon_folders_json TEXT")
                    )
                    db.session.commit()
                    app.logger.info("Esquema: columna buzon_folders_json añadida a observer_imap_servers")
            if insp.has_table("email_filters"):
                dialect = db.engine.dialect.name
                if dialect == "postgresql":
                    cons = db.session.execute(
                        text(
                            """
                            SELECT c.conname
                            FROM pg_constraint c
                            JOIN pg_class t ON c.conrelid = t.oid
                            JOIN pg_attribute a ON a.attrelid = t.oid
                              AND a.attnum = ANY (c.conkey)
                            WHERE t.relname = 'email_filters'
                              AND c.contype = 'f'
                              AND a.attname = 'tag_id'
                            """
                        )
                    ).fetchall()
                    for (name,) in cons:
                        db.session.execute(
                            text(f'ALTER TABLE email_filters DROP CONSTRAINT "{name}"')
                        )
                    if cons:
                        db.session.commit()
                        app.logger.info("Esquema: papelera ya puede guardarse en email_filters")
                elif dialect == "sqlite":
                    fks = db.session.execute(
                        text("PRAGMA foreign_key_list(email_filters)")
                    ).fetchall()
                    if any(str(row[3]) == "tag_id" for row in fks):
                        db.session.execute(text("PRAGMA foreign_keys=OFF"))
                        db.session.execute(
                            text(
                                """
                                CREATE TABLE email_filters__new (
                                    id INTEGER NOT NULL PRIMARY KEY,
                                    name VARCHAR(200) NOT NULL,
                                    tag_id INTEGER,
                                    filter_from_email TEXT,
                                    filter_to_email TEXT,
                                    filter_subject_contains TEXT,
                                    filter_content_contains TEXT,
                                    enabled BOOLEAN,
                                    priority INTEGER,
                                    created_at DATETIME,
                                    updated_at DATETIME
                                )
                                """
                            )
                        )
                        db.session.execute(
                            text(
                                """
                                INSERT INTO email_filters__new (
                                    id, name, tag_id, filter_from_email, filter_to_email,
                                    filter_subject_contains, filter_content_contains,
                                    enabled, priority, created_at, updated_at
                                )
                                SELECT id, name, tag_id, filter_from_email, filter_to_email,
                                       filter_subject_contains, filter_content_contains,
                                       enabled, priority, created_at, updated_at
                                FROM email_filters
                                """
                            )
                        )
                        db.session.execute(text("DROP TABLE email_filters"))
                        db.session.execute(
                            text("ALTER TABLE email_filters__new RENAME TO email_filters")
                        )
                        db.session.commit()
                        app.logger.info("Esquema: papelera ya puede guardarse en email_filters")
            if insp.has_table("regexes"):
                pattern_col = next(
                    (col for col in insp.get_columns("regexes") if col["name"] == "pattern"),
                    None,
                )
                pattern_len = getattr(pattern_col["type"], "length", None) if pattern_col else None
                if db.engine.dialect.name == "postgresql" and pattern_len and pattern_len < 4000:
                    db.session.execute(
                        text("ALTER TABLE regexes ALTER COLUMN pattern TYPE VARCHAR(4000)")
                    )
                    db.session.commit()
                    app.logger.info("Esquema: regexes.pattern ampliado a 4000")
        except Exception as schema_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo aplicar parche de esquema email buzón: %s", schema_err
            )

        try:
            insp = inspect(db.engine)
            dialect = getattr(db.engine.dialect, "name", "") or ""
            for table_name in ("filters", "regexes"):
                if not insp.has_table(table_name):
                    continue
                sender_col = next(
                    (col for col in insp.get_columns(table_name) if col["name"] == "sender"),
                    None,
                )
                if sender_col is None:
                    continue
                length = getattr(sender_col.get("type"), "length", None)
                if length is None or length >= 500:
                    continue
                if dialect == "postgresql":
                    db.session.execute(
                        text(f"ALTER TABLE {table_name} ALTER COLUMN sender TYPE VARCHAR(500)")
                    )
                elif dialect in ("mysql", "mariadb"):
                    db.session.execute(
                        text(f"ALTER TABLE {table_name} MODIFY sender VARCHAR(500) NULL")
                    )
                else:
                    continue
                db.session.commit()
                app.logger.info(
                    "Esquema: columna sender de %s ampliada a VARCHAR(500)", table_name
                )
        except Exception as schema_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo ampliar la columna sender de filtros/regex: %s", schema_err
            )

        try:
            insp = inspect(db.engine)
            dialect = getattr(db.engine.dialect, "name", "") or ""
            if insp.has_table("linked_projects"):
                col_names = {c["name"].lower() for c in insp.get_columns("linked_projects")}
                if "product_code" not in col_names:
                    db.session.execute(
                        text(
                            "ALTER TABLE linked_projects "
                            "ADD COLUMN product_code VARCHAR(40)"
                        )
                    )
                    db.session.commit()
                    app.logger.info("Esquema: linked_projects.product_code")
                col_names = {c["name"].lower() for c in insp.get_columns("linked_projects")}
                if "balance" not in col_names:
                    balance_sql = (
                        "ALTER TABLE linked_projects ADD COLUMN balance "
                        "DOUBLE PRECISION NOT NULL DEFAULT 0"
                        if dialect == "postgresql"
                        else "ALTER TABLE linked_projects ADD COLUMN balance REAL NOT NULL DEFAULT 0"
                    )
                    db.session.execute(text(balance_sql))
                    db.session.commit()
                    app.logger.info("Esquema: linked_projects.balance")
                col_names = {c["name"].lower() for c in insp.get_columns("linked_projects")}
                if "linked_ip" not in col_names:
                    db.session.execute(
                        text(
                            "ALTER TABLE linked_projects "
                            "ADD COLUMN linked_ip VARCHAR(64)"
                        )
                    )
                    db.session.commit()
                    app.logger.info("Esquema: linked_projects.linked_ip")
        except Exception as schema_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo añadir producto/saldo a linked_projects: %s", schema_err
            )

        try:
            insp = inspect(db.engine)
            if insp.has_table("store_licenses"):
                col_names = {c["name"].lower() for c in insp.get_columns("store_licenses")}
                if "personal_notes" not in col_names:
                    db.session.execute(
                        text("ALTER TABLE store_licenses ADD COLUMN personal_notes TEXT")
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna personal_notes añadida a store_licenses"
                    )
                col_names = {c["name"].lower() for c in insp.get_columns("store_licenses")}
                if "license_notes" not in col_names:
                    db.session.execute(
                        text("ALTER TABLE store_licenses ADD COLUMN license_notes TEXT")
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna license_notes añadida a store_licenses"
                    )
                col_names = {c["name"].lower() for c in insp.get_columns("store_licenses")}
                if "suspended_notes" not in col_names:
                    db.session.execute(
                        text("ALTER TABLE store_licenses ADD COLUMN suspended_notes TEXT")
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna suspended_notes añadida a store_licenses"
                    )
                dialect = getattr(db.engine.dialect, "name", "") or ""
                bool_col_sql = (
                    "BOOLEAN NOT NULL DEFAULT FALSE"
                    if dialect == "postgresql"
                    else "INTEGER DEFAULT 0 NOT NULL"
                )
                for flag_col in (
                    "month_to_month",
                    "allow_reservation",
                    "renew_customer_account",
                ):
                    col_names = {c["name"].lower() for c in insp.get_columns("store_licenses")}
                    if flag_col not in col_names:
                        db.session.execute(
                            text(
                                f"ALTER TABLE store_licenses ADD COLUMN {flag_col} {bool_col_sql}"
                            )
                        )
                        db.session.commit()
                        app.logger.info(
                            "Esquema: columna %s añadida a store_licenses (%s)",
                            flag_col,
                            dialect or "db",
                        )
                col_names = {c["name"].lower() for c in insp.get_columns("store_licenses")}
                if "expired_notes" not in col_names:
                    db.session.execute(
                        text("ALTER TABLE store_licenses ADD COLUMN expired_notes TEXT")
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna expired_notes añadida a store_licenses"
                    )
        except Exception as schema_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo aplicar parche store_licenses (notas): %s", schema_err
            )

        try:
            from app.store.models import (
                CustomerAccountRenewalOrder,
                ProductReservation,
                StoreUserNotification,
            )

            insp = inspect(db.engine)
            tables = {t.lower() for t in insp.get_table_names()}
            for model in (
                ProductReservation,
                StoreUserNotification,
                CustomerAccountRenewalOrder,
            ):
                tname = model.__tablename__.lower()
                if tname not in tables:
                    model.__table__.create(db.engine, checkfirst=True)
                    app.logger.info("Esquema: tabla %s creada", model.__tablename__)
        except Exception as schema_store_tables_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo crear tablas tienda (reservas / renovación cliente): %s",
                schema_store_tables_err,
            )

        try:
            insp = inspect(db.engine)
            dialect = getattr(db.engine.dialect, "name", "") or ""

            if insp.has_table("store_license_accounts"):
                acc_cols = {c["name"].lower() for c in insp.get_columns("store_license_accounts")}
                reserved_at_type = "TIMESTAMP" if dialect == "postgresql" else "DATETIME"
                if "renewal_reserved_user_id" not in acc_cols:
                    if dialect == "postgresql":
                        db.session.execute(
                            text(
                                "ALTER TABLE store_license_accounts ADD COLUMN renewal_reserved_user_id INTEGER "
                                "REFERENCES users(id) ON DELETE SET NULL"
                            )
                        )
                    else:
                        db.session.execute(
                            text(
                                "ALTER TABLE store_license_accounts ADD COLUMN renewal_reserved_user_id INTEGER"
                            )
                        )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna renewal_reserved_user_id añadida a store_license_accounts"
                    )
                    acc_cols.add("renewal_reserved_user_id")
                if "renewal_reserved_at" not in acc_cols:
                    db.session.execute(
                        text(
                            f"ALTER TABLE store_license_accounts ADD COLUMN renewal_reserved_at {reserved_at_type}"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna renewal_reserved_at añadida a store_license_accounts"
                    )
        except Exception as schema_acc_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo aplicar parche store_license_accounts (renewal_reserved): %s",
                schema_acc_err,
            )

        try:
            insp = inspect(db.engine)
            dialect = getattr(db.engine.dialect, "name", "") or ""

            def _cols(table):
                raw = insp.get_columns(table)
                # PostgreSQL devuelve nombres en minúsculas; el modelo suele usar minúsculas igual.
                return {c["name"].lower() for c in raw}

            if insp.has_table("users"):
                ucols = _cols("users")
                if "saldo" not in ucols:
                    if dialect == "sqlite":
                        saldo_sql = "ALTER TABLE users ADD COLUMN saldo REAL NOT NULL DEFAULT 0"
                    else:
                        # PostgreSQL / MySQL típicos de producción (REAL también vale en PG; DOUBLE PRECISION más explícito)
                        saldo_sql = (
                            "ALTER TABLE users ADD COLUMN saldo DOUBLE PRECISION NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(saldo_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna saldo (pendiente de cuenta; 0 = al día) "
                        "añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "portal_license_activity_log" not in ucols:
                    db.session.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN portal_license_activity_log TEXT"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna portal_license_activity_log "
                        "(historial actividad licencias) añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "admin_licencias_ui_prefs" not in ucols:
                    db.session.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN admin_licencias_ui_prefs TEXT"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna admin_licencias_ui_prefs "
                        "(JSON preferencias UI admin licencias) añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "store_front_ui_prefs" not in ucols:
                    db.session.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN store_front_ui_prefs TEXT"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna store_front_ui_prefs "
                        "(JSON preferencias UI tienda) añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "codigos_view_prefs" not in ucols:
                    db.session.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN codigos_view_prefs TEXT"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna codigos_view_prefs "
                        "(JSON preferencias vista códigos) añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "list_page_sizes" not in ucols:
                    db.session.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN list_page_sizes TEXT"
                        )
                    )
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna list_page_sizes "
                        "(JSON cantidad Mostrar de las listas) añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "whatsapp_notify_enabled" not in ucols:
                    if dialect == "postgresql":
                        wa_sql = (
                            "ALTER TABLE users ADD COLUMN whatsapp_notify_enabled "
                            "BOOLEAN NOT NULL DEFAULT TRUE"
                        )
                    else:
                        wa_sql = (
                            "ALTER TABLE users ADD COLUMN whatsapp_notify_enabled "
                            "INTEGER NOT NULL DEFAULT 1"
                        )
                    db.session.execute(text(wa_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna whatsapp_notify_enabled añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "email_notify_enabled" not in ucols:
                    if dialect == "postgresql":
                        em_sql = (
                            "ALTER TABLE users ADD COLUMN email_notify_enabled "
                            "BOOLEAN NOT NULL DEFAULT FALSE"
                        )
                    else:
                        em_sql = (
                            "ALTER TABLE users ADD COLUMN email_notify_enabled "
                            "INTEGER NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(em_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna email_notify_enabled añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "can_view_announcements" not in ucols:
                    if dialect == "postgresql":
                        ann_sql = (
                            "ALTER TABLE users ADD COLUMN can_view_announcements "
                            "BOOLEAN NOT NULL DEFAULT FALSE"
                        )
                    else:
                        ann_sql = (
                            "ALTER TABLE users ADD COLUMN can_view_announcements "
                            "INTEGER NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(ann_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna can_view_announcements añadida a users (%s)",
                        dialect,
                    )

                ucols = _cols("users")
                if "unique_allowed_emails" not in ucols:
                    if dialect == "postgresql":
                        uae_sql = (
                            "ALTER TABLE users ADD COLUMN unique_allowed_emails "
                            "BOOLEAN NOT NULL DEFAULT FALSE"
                        )
                    else:
                        uae_sql = (
                            "ALTER TABLE users ADD COLUMN unique_allowed_emails "
                            "INTEGER NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(uae_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna unique_allowed_emails añadida a users (%s)",
                        dialect,
                    )

                scols = _cols("services")
                if "consult_sms_2fa" not in scols:
                    if dialect == "postgresql":
                        sms2_sql = (
                            "ALTER TABLE services ADD COLUMN consult_sms_2fa "
                            "BOOLEAN NOT NULL DEFAULT FALSE"
                        )
                    else:
                        sms2_sql = (
                            "ALTER TABLE services ADD COLUMN consult_sms_2fa "
                            "INTEGER NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(sms2_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna consult_sms_2fa añadida a services (%s)",
                        dialect,
                    )

                scols = _cols("services")
                if "hide_on_page" not in scols:
                    if dialect == "postgresql":
                        hide_sql = (
                            "ALTER TABLE services ADD COLUMN hide_on_page "
                            "BOOLEAN NOT NULL DEFAULT FALSE"
                        )
                    else:
                        hide_sql = (
                            "ALTER TABLE services ADD COLUMN hide_on_page "
                            "INTEGER NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(hide_sql))
                    db.session.commit()
                    app.logger.info(
                        "Esquema: columna hide_on_page añadida a services (%s)",
                        dialect,
                    )

                scols = _cols("services")
                for col_name in ("consult_all_2fa", "consult_all_sms"):
                    if col_name in scols:
                        continue
                    if dialect == "postgresql":
                        col_sql = (
                            "ALTER TABLE services ADD COLUMN " + col_name + " "
                            "BOOLEAN NOT NULL DEFAULT FALSE"
                        )
                    else:
                        col_sql = (
                            "ALTER TABLE services ADD COLUMN " + col_name + " "
                            "INTEGER NOT NULL DEFAULT 0"
                        )
                    db.session.execute(text(col_sql))
                    db.session.commit()
                    scols = _cols("services")
                    app.logger.info(
                        "Esquema: columna %s añadida a services (%s)",
                        col_name,
                        dialect,
                    )

                ucols = _cols("users")
                for col_name in ("subuser_consult_2fa", "subuser_consult_sms"):
                    if col_name in ucols:
                        continue
                    if dialect == "postgresql":
                        flag_sql = (
                            "ALTER TABLE users ADD COLUMN " + col_name + " "
                            "BOOLEAN NOT NULL DEFAULT TRUE"
                        )
                    else:
                        flag_sql = (
                            "ALTER TABLE users ADD COLUMN " + col_name + " "
                            "INTEGER NOT NULL DEFAULT 1"
                        )
                    db.session.execute(text(flag_sql))
                    db.session.commit()
                    ucols = _cols("users")
                    app.logger.info(
                        "Esquema: columna %s añadida a users (%s)",
                        col_name,
                        dialect,
                    )

                from app.models.service import ServiceLinked2faEmail, ServiceLinkedSmsEmail

                ServiceLinked2faEmail.__table__.create(db.engine, checkfirst=True)
                ServiceLinkedSmsEmail.__table__.create(db.engine, checkfirst=True)

                from app.models.filters import (
                    filter_blocked_principals,
                    filter_blocked_subusers,
                    regex_blocked_principals,
                    regex_blocked_subusers,
                )

                regex_blocked_principals.create(db.engine, checkfirst=True)
                regex_blocked_subusers.create(db.engine, checkfirst=True)
                filter_blocked_principals.create(db.engine, checkfirst=True)
                filter_blocked_subusers.create(db.engine, checkfirst=True)

                try:
                    from app.store.email_notify_prefs import ensure_store_notify_prefs_columns

                    ensure_store_notify_prefs_columns()
                except Exception as prefs_err:
                    app.logger.warning(
                        "No se pudieron asegurar prefs notificación: %s", prefs_err
                    )
        except Exception as schema_users_patch_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo aplicar parche columnas users (saldo / portal_license_activity_log / admin_licencias_ui_prefs / store_front_ui_prefs / codigos_view_prefs): %s",
                schema_users_patch_err,
            )

        try:
            from app.store.routes import _ensure_balance_recharges_table
            from app.store.sale_purchase_snapshot import ensure_sale_schema, ensure_snapshot_table

            _ensure_balance_recharges_table()
            from app.store.balance_recharge_accum import normalize_unreviewed_accumulations

            repaired_accum = normalize_unreviewed_accumulations()
            ensure_sale_schema()
            ensure_snapshot_table()
            from app.store.routes import ensure_coupon_min_amount_columns

            ensure_coupon_min_amount_columns()
            from app.store.customer_account_renewals import ensure_customer_account_renewal_schema
            from app.store.license_account_refunds import ensure_license_account_refund_schema
            from app.store.product_reservations import ensure_product_reservation_schema
            from app.store.routes import _ensure_license_expired_notes_and_month_columns

            _ensure_license_expired_notes_and_month_columns()
            ensure_product_reservation_schema()
            ensure_customer_account_renewal_schema()
            ensure_license_account_refund_schema()
            from app.store.announcements import ensure_store_announcements_schema
            from app.store.email_notify_prefs import ensure_user_email_notify_enabled_column
            from app.store.tool_info_schema import ensure_herramientas_public_schema

            ensure_store_announcements_schema()
            ensure_user_email_notify_enabled_column()
            ensure_herramientas_public_schema()
            from app.store.global_roles import ensure_global_roles_schema

            ensure_global_roles_schema()
            from app.store.whatsapp_user_notify_prefs import ensure_user_whatsapp_notify_enabled_column
            from app.store.drive_manager import ensure_drive_telegram_columns
            from app.store.whatsapp_daily_sales import ensure_whatsapp_daily_sales_columns
            from app.store.routes import _ensure_coupon_redemptions_table

            ensure_user_whatsapp_notify_enabled_column()
            ensure_drive_telegram_columns()
            ensure_whatsapp_daily_sales_columns()
            _ensure_coupon_redemptions_table()
            if repaired_accum:
                app.logger.debug(
                    f"Esquema: {repaired_accum} acumulación(es) legacy reparada(s)"
                )
        except Exception as store_schema_err:
            db.session.rollback()
            app.logger.warning(
                "No se pudo aplicar parche esquema tienda (recargas / historial compras): %s",
                store_schema_err,
            )

        try:
            from app.catalog_seed import seed_default_regexes_if_empty

            created = seed_default_regexes_if_empty()
            if created.get("regexes") or created.get("services") or created.get("paragraphs"):
                app.logger.info(
                    "Proyecto nuevo: %s regex, %s servicios y %s párrafos creados.",
                    created.get("regexes") or 0,
                    created.get("services") or 0,
                    created.get("paragraphs") or 0,
                )
            from app.catalog_seed import ensure_gmail_recovery_regex

            ensure_gmail_recovery_regex()
        except Exception as regex_seed_err:
            db.session.rollback()
            app.logger.warning("No se pudieron crear los regex iniciales: %s", regex_seed_err)

    # === Registro de Blueprints ===
    from app.auth.routes import auth_bp
    app.register_blueprint(auth_bp, url_prefix="/auth")

    from app.admin import admin_bp
    app.register_blueprint(admin_bp, url_prefix="/admin")
    
    # Registrar blueprint del buzón de emails
    from app.admin.admin_email_buzon import admin_email_buzon_bp
    app.register_blueprint(admin_email_buzon_bp, url_prefix="/admin")

    # Registrar servidor SMTP para emails
    from app.smtp import smtp_server_bp, smtp_routes_bp
    app.register_blueprint(smtp_server_bp, url_prefix="/smtp")
    app.register_blueprint(smtp_routes_bp, url_prefix="/admin/smtp")

    # Blueprint Tienda (Store)
    from app.store import store_bp
    app.register_blueprint(store_bp, url_prefix="/tienda")

    # Registrar el blueprint de la API de hojas de cálculo
    from app.store.api import api_bp as store_api_bp
    app.register_blueprint(store_api_bp, url_prefix="/api/store")

    # API Partner propia (tienda + códigos) con documentación en vivo
    from app.store.partner_api import partner_api_bp
    app.register_blueprint(partner_api_bp, url_prefix="/api/partner/v1")

    from app.main import main_bp
    app.register_blueprint(main_bp)

    from app.api import api_bp
    app.register_blueprint(api_bp, url_prefix="/api")



    # Registrar el blueprint de autenticación de usuario
    try:
        from app.user_auth import user_auth_bp
        app.register_blueprint(user_auth_bp, url_prefix="/usuario")
    except ImportError as e:
        pass

    from app.subusers import subuser_bp
    app.register_blueprint(subuser_bp, url_prefix="/subusers")

    from sqlalchemy import inspect as insp2

    @app.context_processor
    def inject_site_settings():
        # Intentamos obtener las settings, pero sin crear/modificar si no existen aquí.
        settings_dict = {
            "search_message": "",
            "card_opacity": "0.8",
            "current_theme": "tema1",
            "dark_mode": "false",
            "search_message_mode": "off",
            "search_message2": "",
            "search_message2_mode": "off",
            "public_access_enabled": "true",
            "footer_whatsapp_url": "",
            "footer_telegram_url": "",
            "footer_android_url": "",
            "footer_ios_url": "",
            "log_retention_minutes": "60",
            "observer_check_frequency": "15",
            "observer_enabled": "0",
        }
        try:
            inspector2 = insp2(db.engine)
            t2 = inspector2.get_table_names()
            if "site_settings" in t2:
                from app.admin.site_settings import get_site_setting
                # Sobrescribimos los defaults si la tabla existe y las keys están
                settings_dict["search_message"] = get_site_setting("search_message", settings_dict["search_message"])
                settings_dict["card_opacity"] = get_site_setting("card_opacity", settings_dict["card_opacity"])
                settings_dict["current_theme"] = get_site_setting("current_theme", settings_dict["current_theme"])
                settings_dict["dark_mode"] = get_site_setting("dark_mode", settings_dict["dark_mode"])
                settings_dict["search_message_mode"] = get_site_setting("search_message_mode", settings_dict["search_message_mode"])
                settings_dict["search_message2"] = get_site_setting("search_message2", settings_dict["search_message2"])
                settings_dict["search_message2_mode"] = get_site_setting("search_message2_mode", settings_dict["search_message2_mode"])
                settings_dict["public_access_enabled"] = get_site_setting("public_access_enabled", settings_dict["public_access_enabled"])
                settings_dict["footer_whatsapp_url"] = get_site_setting("footer_whatsapp_url", "") or ""
                settings_dict["footer_telegram_url"] = get_site_setting("footer_telegram_url", "") or ""
                settings_dict["footer_android_url"] = get_site_setting("footer_android_url", "") or ""
                settings_dict["footer_ios_url"] = get_site_setting("footer_ios_url", "") or ""
                settings_dict["log_retention_minutes"] = get_site_setting("log_retention_minutes", "60") or "60"
                settings_dict["observer_check_frequency"] = get_site_setting("observer_check_frequency", "15") or "15"
                settings_dict["observer_enabled"] = get_site_setting("observer_enabled", "0") or "0"
        except Exception as e:
            # Usa logging.warning en lugar de print si deseas registrar este error
            pass

        ui_chrome = {
            "static1": "#1e3a8a",
            "static2": "#2563eb",
            "click1": "#172554",
            "click2": "#1e40af",
            "click_dark": "#0f172a",
        }
        try:
            from app.admin.ui_chrome import get_ui_chrome_colors
            ui_chrome = get_ui_chrome_colors()
        except Exception:
            pass

        return {"site_settings": settings_dict, "ui_chrome": ui_chrome}

    @app.context_processor
    def inject_cop_currency_label():
        try:
            from app.store.balance_recharge_payment import get_cop_currency_label

            return {"cop_label": get_cop_currency_label()}
        except Exception:
            return {"cop_label": "COP"}


    @app.context_processor
    def inject_models():
        return {
            "User": User
        }

    @app.context_processor
    def inject_admin_user():
        """Inyecta el nombre del admin y verifica si el usuario actual es realmente admin."""
        from flask import session
        admin_username = app.config.get("ADMIN_USER", "admin")
        
        # ✅ SEGURIDAD: Verificar que el usuario sea realmente admin basándose en la BD
        is_admin = False
        is_user = False
        is_subuser = False
        is_normal_user = False
        current_user_obj = None
        
        username = session.get('username')
        user_id = session.get('user_id')
        
        # Obtener el usuario de la base de datos
        if username:
            current_user_obj = User.query.filter_by(username=username).first()
        elif user_id:
            current_user_obj = User.query.get(user_id)
        
        if current_user_obj:
            # Verificar si es admin
            if current_user_obj.username == admin_username and current_user_obj.parent_id is None:
                is_admin = True
            # Verificar si es sub-usuario
            elif current_user_obj.parent_id is not None:
                is_subuser = True
                is_user = True  # Los sub-usuarios también son usuarios
            # Verificar si es usuario normal (principal, no admin)
            elif session.get("is_user") or not session.get("username"):
                # Si tiene session["is_user"] o no tiene session["username"], es usuario normal
                is_user = True
                is_normal_user = True
        
        return {
            "ADMIN_USER": admin_username,
            "is_admin": is_admin,  # Variable segura para usar en plantillas
            "is_user": is_user,  # Variable segura: True si es usuario normal o sub-usuario
            "is_subuser": is_subuser,  # Variable segura: True si es sub-usuario
            "is_normal_user": is_normal_user,  # Variable segura: True si es usuario principal (no admin, no sub-usuario)
            "current_user_obj": current_user_obj  # Objeto User de la BD para uso en plantillas
        }

    @app.context_processor
    def inject_worksheet_access():
        try:
            from app.store.routes import user_has_worksheet_access
            return {"user_has_worksheet_access": user_has_worksheet_access}
        except ImportError:
            # Si no se puede importar, devolver una función que siempre retorna False
            def dummy_worksheet_access(user):
                return False
            return {"user_has_worksheet_access": dummy_worksheet_access}

    @app.context_processor
    def inject_store_menu_balance():
        """Texto de saldo para el pie del menú móvil de usuarios con tienda (USD/COP)."""
        from flask import session

        defaults = {
            "store_menu_show_saldo": False,
            "store_menu_saldo_line": None,
            "store_live_notices": False,
        }
        if not session.get("logged_in"):
            return defaults
        try:
            from app.store.routes import build_store_menu_saldo_display, user_has_worksheet_access
        except ImportError:
            return defaults

        uid = session.get("user_id")
        if not uid:
            return defaults
        user = User.query.get(uid)
        if not user:
            return defaults
        result = build_store_menu_saldo_display(user)
        notices = bool(result.get("show"))
        if not notices and getattr(user, "parent_id", None) is None:
            try:
                notices = bool(user_has_worksheet_access(user))
            except Exception:
                notices = False
        if not result.get("show"):
            defaults["store_live_notices"] = notices
            return defaults
        return {
            "store_menu_show_saldo": True,
            "store_menu_saldo_line": result.get("line"),
            "store_live_notices": True,
        }

    @app.context_processor
    def inject_licencias_static_version():
        try:
            from app.store.routes import LICENCIAS_STATIC_VERSION

            return {"licencias_static_version": LICENCIAS_STATIC_VERSION}
        except Exception:
            return {"licencias_static_version": "1"}

    @app.context_processor
    def inject_admin_archivados_count():
        """Número de licencias archivadas para el botón Archivados del Menú2 admin."""
        defaults = {"admin_archivados_count": 0}
        if not session.get("logged_in"):
            return defaults
        admin_username = app.config.get("ADMIN_USER", "admin")
        username = session.get("username")
        user_id = session.get("user_id")
        user = None
        if username:
            user = User.query.filter_by(username=username).first()
        elif user_id:
            user = User.query.get(user_id)
        if not user or user.username != admin_username or user.parent_id is not None:
            return defaults
        try:
            from app.store.models import License

            count = License.query.filter_by(enabled=False).count()
            return {"admin_archivados_count": count}
        except Exception:
            return defaults

    # Aplicar exenciones de CSRF después de registrar todos los blueprints
    apply_csrf_exemptions()

    @app.after_request
    def _strip_cookies_from_assetlinks(response):
        """Google App Links: assetlinks.json debe ir sin Set-Cookie ni sesión."""
        from flask import g, request

        try:
            path = (request.path or '').rstrip('/')
            if path == '/.well-known/assetlinks.json' or getattr(g, '_assetlinks_clean', False):
                try:
                    while 'Set-Cookie' in response.headers:
                        response.headers.remove('Set-Cookie')
                except Exception:
                    response.headers.pop('Set-Cookie', None)
                response.headers['Cache-Control'] = 'public, max-age=3600'
                if 'Content-Type' not in response.headers:
                    response.headers['Content-Type'] = 'application/json'
        except Exception:
            pass
        return response

    @app.after_request
    def _add_content_security_policy(response):
        """CSP estricto (sin script inline). Solo si CONTENT_SECURITY_POLICY_FROM_APP / desarrollo."""
        try:
            if not app.config.get('CONTENT_SECURITY_POLICY_FROM_APP'):
                return response
            if response.headers.get('Content-Security-Policy'):
                return response
            csp = (app.config.get('CONTENT_SECURITY_POLICY') or '').strip()
            if csp:
                response.headers['Content-Security-Policy'] = csp
        except Exception:
            pass
        return response

    @app.after_request
    def _html_no_store(response):
        """Evita que Atrás muestre una página ya cerrada (app móvil y navegador)."""
        try:
            ctype = (response.headers.get("Content-Type") or "").lower()
            if "text/html" in ctype:
                response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
                response.headers["Pragma"] = "no-cache"
                response.headers["Expires"] = "0"
        except Exception:
            pass
        return response

    @app.before_request
    def _permanent_session_for_webview():
        """La app de Play no reenvía una cookie sin caducidad.

        El login guarda el token CSRF en esa cookie. Si el WebView la tira,
        el POST llega sin ella y SeaSurf responde Forbidden.
        """
        try:
            from flask import request

            path = (request.path or "").rstrip("/")
            if path == "/.well-known/assetlinks.json":
                return
            endpoint = request.endpoint or ""
            if endpoint == "static" or endpoint.endswith(".static"):
                return
            session.permanent = True
        except Exception:
            pass

    def _webview_session_cookie(response):
        """Max-Age en la cookie de sesión.

        Flask solo manda Expires. El WebView de la app no guarda esa cookie.
        No se manda un segundo Set-Cookie que la borre: en la app ese borrado
        también elimina la cookie buena y el login vuelve a Forbidden.
        """
        try:
            from flask import g, request

            path = (request.path or "").rstrip("/")
            if path == "/.well-known/assetlinks.json" or getattr(g, "_assetlinks_clean", False):
                return response
            name = app.config.get("SESSION_COOKIE_NAME", "session")
            lifetime = int(app.permanent_session_lifetime.total_seconds())
            updated = []
            changed = False
            prefix = name + "="
            for header in response.headers.getlist("Set-Cookie"):
                piece = header
                if piece.startswith(prefix) and "max-age=" not in piece.lower():
                    value = piece.split(";", 1)[0][len(prefix):]
                    if value:
                        piece = piece + "; Max-Age=" + str(lifetime)
                        changed = True
                updated.append(piece)
            if not changed:
                return response
            while "Set-Cookie" in response.headers:
                response.headers.remove("Set-Cookie")
            for piece in updated:
                response.headers.add("Set-Cookie", piece)
        except Exception:
            pass
        return response

    _orig_process_response = app.process_response

    def _process_response_webview(response):
        return _webview_session_cookie(_orig_process_response(response))

    app.process_response = _process_response_webview

    # ✅ VERIFICACIÓN GLOBAL DE REVOCACIÓN DE SESIONES (Cerrar sesión de todos)
    @app.before_request
    def check_global_session_revocation():
        """
        Verifica si el contador global de revocación de sesiones cambió.
        Si cambió, fuerza cierre de sesión para TODOS los usuarios (admin, usuarios normales y sub-usuarios).
        Esto se activa cuando el admin usa "Cerrar sesión de todos".
        """
        # Detectar si es una petición AJAX/JSON
        from flask import request, jsonify
        is_ajax = (
            request.is_json or 
            request.headers.get('Content-Type', '').startswith('application/json') or
            request.headers.get('X-Requested-With') == 'XMLHttpRequest' or
            request.path.startswith('/api/') or
            request.path.startswith('/usuario/my_page/') or
            request.method in ['GET', 'POST', 'PUT', 'DELETE'] and 'twofa-configs' in request.path
        )
        
        # Solo verificar si hay una sesión activa
        if "logged_in" in session or "is_user" in session:
            from app.admin.site_settings import get_site_setting
            from flask import redirect, url_for, flash
            
            try:
                current_global_count = int(get_site_setting("session_revocation_count", "0") or 0)
            except (TypeError, ValueError):
                current_global_count = 0
            try:
                session_count = int(session.get("session_revocation_count", 0) or 0)
            except (TypeError, ValueError):
                session_count = 0
            
            # Si el contador global es mayor que el de la sesión, forzar logout
            if current_global_count > session_count:
                # Guardar el tipo de usuario antes de limpiar la sesión
                is_admin = "username" in session and session.get("username") == app.config.get("ADMIN_USER", "admin")
                is_user_normal = "is_user" in session
                
                session.clear()
                
                if is_ajax:
                    return jsonify({"status": "error", "message": "Tu sesión ha sido cerrada por el administrador."}), 401
                
                flash("Tu sesión ha sido cerrada por el administrador.", "info")
                
                # Redirigir según el tipo de usuario
                if is_admin:
                    # Admin
                    return redirect(url_for("auth_bp.login"))
                elif is_user_normal:
                    # Usuario normal o sub-usuario
                    return redirect(url_for("user_auth_bp.login"))
                else:
                    # Fallback: admin por defecto
                    return redirect(url_for("auth_bp.login"))

    # Mantenimiento de logs de conexión: un solo proceso por máquina.
    try:
        from app.store.connection_logs_maintenance import start_connection_logs_maintenance_loop
        start_connection_logs_maintenance_loop(app)
    except Exception:
        pass

    try:
        from app.store.purchase_history_cleanup import start_purchase_history_cleanup_loop
        start_purchase_history_cleanup_loop(app)
        from app.store.license_history_cleanup import start_license_history_cleanup_loop
        start_license_history_cleanup_loop(app)
        from app.store.balance_recharge_cleanup import start_balance_recharge_cleanup_loop
        start_balance_recharge_cleanup_loop(app)
        from app.store.balance_recharge_email_scheduler import start_balance_recharge_email_verify_loop
        start_balance_recharge_email_verify_loop(app)
        from app.store.whatsapp_health_scheduler import start_whatsapp_health_loop
        start_whatsapp_health_loop(app)
        from app.store.whatsapp_license_notify_scheduler import start_whatsapp_license_notify_loop
        start_whatsapp_license_notify_loop(app)
        from app.store.telegram_start_poller import start_telegram_start_poll_loop
        start_telegram_start_poll_loop(app)
        from app.store.balance_recharge_events import start_balance_recharge_events_redis_listener
        start_balance_recharge_events_redis_listener(app)

        from app.services.disk_orphan_maintenance import start_disk_orphan_maintenance_loop
        start_disk_orphan_maintenance_loop(app)
    except Exception:
        pass

    # ✅ CORREGIDO: Los eventos de SocketIO se cargan solo en socketio_server.py
    # No se cargan aquí para evitar conflictos con la aplicación principal IMAP

    from app.utils.html_sanitize import sanitize_admin_message_html

    @app.template_filter("sanitize_message_html")
    def sanitize_message_html_filter(value):
        return sanitize_admin_message_html(value)

    @app.template_filter("money_amount")
    def money_amount_filter(value):
        """Precio para UI: enteros sin decimales; si no, hasta 2 decimales (1.5 → 1.5, no 1)."""
        try:
            n = float(value or 0)
        except (TypeError, ValueError):
            return '0'
        n = round(n + 0.0, 2)
        if abs(n - round(n)) < 1e-9:
            return str(int(round(n)))
        s = f'{n:.2f}'.rstrip('0').rstrip('.')
        return s or '0'

    from flask import jsonify, render_template, request, send_from_directory

    def _error_home_url():
        try:
            from flask import url_for
            if session.get('logged_in'):
                return url_for('store_bp.store_front')
            return url_for('user_auth_bp.login')
        except Exception:
            return '/tienda/'

    def _wants_json_error():
        path = request.path or ''
        if path.startswith('/api/') or path.startswith('/tienda/api/'):
            return True
        best = request.accept_mimetypes.best_match(['application/json', 'text/html'])
        return (
            best == 'application/json'
            and request.accept_mimetypes[best] > request.accept_mimetypes['text/html']
        )

    @app.route('/offline', endpoint='offline_page')
    def offline_page():
        return render_template('errors/offline.html', home_url=_error_home_url())

    @app.route('/sw.js', endpoint='service_worker')
    def service_worker():
        resp = send_from_directory(app.static_folder, 'sw.js', mimetype='application/javascript')
        resp.headers['Service-Worker-Allowed'] = '/'
        resp.headers['Cache-Control'] = 'no-cache'
        return resp

    @app.errorhandler(404)
    def handle_404(err):
        if _wants_json_error():
            return jsonify({'error': 'not_found', 'message': 'No encontrado'}), 404
        return render_template('errors/404.html', home_url=_error_home_url()), 404

    @app.errorhandler(500)
    def handle_500(err):
        if _wants_json_error():
            return jsonify({'error': 'server_error', 'message': 'Error interno'}), 500
        try:
            return render_template('errors/500.html', home_url=_error_home_url()), 500
        except Exception:
            return (
                "<!DOCTYPE html><html lang=\"es\"><head><meta charset=\"UTF-8\">"
                "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
                "<title>Algo salió mal</title></head><body>"
                "<h1>Algo salió mal</h1><p>Vuelve a intentar en unos segundos.</p>"
                "<p><a href=\"/tienda/\">Ir a la tienda</a></p></body></html>"
            ), 500

    return app

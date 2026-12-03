# app/admin/admin_imap2.py

from flask import (
    request, redirect, url_for, flash, render_template, jsonify, abort, current_app
)
from .admin_bp import admin_bp
from app.extensions import db
from app.models import IMAPServer2, FilterModel, RegexModel, User
from app.models.imap import IMAPServer
from app.models.imap2 import IMAP2TwoFAConfig
from app.services.filter_service import filter_list_order_by
from app.services.regex_service import regex_list_order_by
from app.services.imap_service import (
    create_imap_server,
    update_imap_server,
    test_imap_connection,
    delete_imap_server,
    cleanup_orphaned_imap2_backgrounds,
)
from app.services.imap_crypto import encrypt_password
from app.admin.decorators import admin_required
from urllib.parse import unquote, urlparse
from datetime import datetime
from werkzeug.utils import secure_filename
import re
import os
import unicodedata

# Decorator para excluir rutas del CSRF (para AJAX)
def csrf_exempt_route(func):
    """Decorator para excluir rutas del CSRF"""
    func._csrf_exempt = True
    return func


def validate_route_path(route_path, server_id=None):
    """
    Valida que una ruta no entre en conflicto con rutas del sistema.
    La ruta es OBLIGATORIA y debe empezar con '/'.
    Retorna (is_valid, error_message)
    """
    if not route_path:
        return False, "La ruta es obligatoria y no puede estar vacía."
    
    # Validar que empiece con '/'
    if not route_path.startswith('/'):
        return False, "La ruta debe empezar con '/' (ej: /codigos4, /pagina2)."
    
    # Normalizar la ruta (sin barras iniciales/finales y en minúsculas)
    route_normalized = route_path.lower().strip('/')
    
    # Prefijos excluidos que no pueden usarse
    EXCLUDED_PREFIXES = [
        'admin',     # /admin/* - admin_bp
        'auth',      # /auth/* - auth_bp
        'tienda',    # /tienda/* - store_bp
        'api',       # /api/* - api_bp
        'smtp',      # /smtp/* - smtp_server_bp
        'usuario',   # /usuario/* - user_auth_bp
        'subusers',  # /subusers/* - subuser_bp
        'static',    # /static/* - Flask maneja esto automáticamente
    ]
    
    # Rutas específicas que también deben ser excluidas
    EXCLUDED_ROUTES = [
        'favicon.ico',
        'robots.txt',
        'sitemap.xml',
    ]
    
    # Verificar contra rutas específicas excluidas
    if route_normalized in EXCLUDED_ROUTES:
        return False, f"La ruta '{route_path}' está reservada y no puede ser utilizada."
    
    # Verificar que la ruta no empiece con ningún prefijo excluido
    # Esto debe validarse ANTES de verificar duplicados, porque rutas inválidas no deberían permitirse
    for prefix in EXCLUDED_PREFIXES:
        if route_normalized.startswith(prefix + '/') or route_normalized == prefix:
            return False, f"La ruta '{route_path}' entra en conflicto con rutas del sistema. No puede empezar con '{prefix}'."
    
    # Validar caracteres permitidos (solo letras, números, guiones, guiones bajos y barras)
    if not re.match(r'^[a-zA-Z0-9_\-/]+$', route_path):
        return False, "La ruta solo puede contener letras, números, guiones, guiones bajos y barras."
    
    # Validar que no haya otro servidor con el mismo route_path
    route_path_normalized = '/' + route_path if not route_path.startswith('/') else route_path
    query = IMAPServer2.query.filter(
        (IMAPServer2.route_path == route_path_normalized) |
        (IMAPServer2.route_path == route_path)
    )
    if server_id:
        query = query.filter(IMAPServer2.id != server_id)
    existing = query.first()
    if existing:
        return False, f"Ya existe otro servidor con la ruta '{route_path}'"
    
    return True, None


def validate_custom_domain(domain, server_id=None):
    """
    Valida que un dominio personalizado sea válido y no esté duplicado.
    El dominio es OPCIONAL.
    Retorna (is_valid, error_message)
    """
    if not domain or not domain.strip():
        # Dominio vacío es válido (opcional)
        return True, None
    
    domain = domain.strip().lower()
    
    # Validar formato básico de dominio
    # Permitir dominios como: tudominio.com, www.tudominio.com, subdomain.tudominio.com
    domain_pattern = r'^([a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$'
    
    if not re.match(domain_pattern, domain):
        return False, "Formato de dominio inválido. Ejemplo válido: tudominio.com"
    
    # Validar que no haya otro servidor con el mismo dominio
    query = IMAPServer2.query.filter(IMAPServer2.custom_domain == domain)
    if server_id:
        query = query.filter(IMAPServer2.id != server_id)
    existing = query.first()
    if existing:
        return False, f"Ya existe otro servidor con el dominio '{domain}'"
    
    return True, None


# Filtros y regex que se marcan al crear una página nueva (Gestionar mi página / IMAP2).
DEFAULT_IMAP2_FILTER_DESCRIPTIONS = (
    "codigo netflix hogar 1",
    "codigo netflix hogar 2",
    "codigo netflix viaje 1",
    "codigo netflix viaje 2",
    "confirma tu nuevo inicio de sesion de crunchyroll 1",
    "confirma tu nuevo inicio de sesion de crunchyroll 2",
    "ingreso sesion netflix 6 digitos",
)
DEFAULT_IMAP2_REGEX_DESCRIPTIONS = (
    "codigo disney hogar",
    "codigo netflix hogar",
    "codigo netflix viaje",
    "confirma tu nuevo inicio de sesion en crunchyroll",
    "confirma tu nuevo inicio de sesion en max/hbo",
    "consultar codigo viaje y hogar de max/hbo",
    "ingreso sesion netflix 6 digitos",
)


def _normalize_assoc_description(value):
    text = unicodedata.normalize("NFD", str(value or "").strip().lower())
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return " ".join(text.split())


def build_imap2_consultas_rows(filters, regexes, associated_filter_ids, associated_regex_ids):
    """Una sola lista de filtros y regex, ordenada por descripción."""
    filter_ids = set(associated_filter_ids or [])
    regex_ids = set(associated_regex_ids or [])
    rows = []
    for item in filters or []:
        rows.append({
            "kind": "filter",
            "id": item.id,
            "description": item.description or "Sin descripción",
            "checked": item.id in filter_ids,
        })
    for item in regexes or []:
        rows.append({
            "kind": "regex",
            "id": item.id,
            "description": item.description or "Sin descripción",
            "checked": item.id in regex_ids,
        })
    rows.sort(key=lambda row: (_normalize_assoc_description(row["description"]), row["kind"], row["id"]))
    return rows


def apply_default_imap2_filter_regex(srv):
    """Asocia a una página nueva los filtros y regex predeterminados por descripción."""
    if srv is None:
        return
    if getattr(srv, "id", None) is None:
        db.session.flush()

    wanted_filters = {_normalize_assoc_description(name) for name in DEFAULT_IMAP2_FILTER_DESCRIPTIONS}
    wanted_regexes = {_normalize_assoc_description(name) for name in DEFAULT_IMAP2_REGEX_DESCRIPTIONS}

    for filt in FilterModel.query.all():
        if _normalize_assoc_description(filt.description) in wanted_filters and filt not in srv.filters:
            srv.filters.append(filt)

    for regex in RegexModel.query.all():
        if _normalize_assoc_description(regex.description) in wanted_regexes and regex not in srv.regexes:
            srv.regexes.append(regex)


@admin_bp.route("/manage_imap2", methods=["POST"])
@admin_required
def manage_imap2():
    server_id = request.form.get("server_id")
    description = request.form.get("description", "").strip()
    host = request.form.get("host", "")
    port = request.form.get("port", 993)
    username = request.form.get("username", "")
    password = request.form.get("password", "")
    folders = request.form.get("folders", "INBOX")
    route_path = request.form.get("route_path", "").strip()
    # paragraph solo se obtiene al crear nuevos servidores (no se usa al editar)
    paragraph_raw = request.form.get("paragraph", "").strip() if not server_id else ""
    paragraph = ""
    if paragraph_raw:
        from app.utils.html_sanitize import sanitize_admin_message_html_str
        paragraph = sanitize_admin_message_html_str(paragraph_raw)

    if server_id:
        srv = IMAPServer2.query.get_or_404(server_id)
        update_imap_server(server_id, host, port, username, password, folders, model_cls=IMAPServer2)
        # Actualizar description y route_path
        # NOTA: paragraph NO se actualiza aquí porque tiene su propio formulario separado
        srv.description = description if description else None
        # IMPORTANTE: route_path es ahora obligatorio
        if not route_path:
            flash("La ruta es obligatoria y debe empezar con '/'.", "danger")
            return redirect(url_for("admin_bp.edit_imap2", server_id=server_id))
        
        is_valid, error_msg = validate_route_path(route_path, server_id=server_id)
        if not is_valid:
            flash(error_msg, "danger")
            return redirect(url_for("admin_bp.edit_imap2", server_id=server_id))
        srv.route_path = route_path
        # Preservar el paragraph existente - NO sobrescribirlo
        # El paragraph se actualiza mediante el endpoint update_imap2_paragraph
        db.session.commit()
        flash(f"Editado servidor IMAP2 {host}:{port}", "info")
    else:
        # Validar route_path (ahora es obligatorio)
        if not route_path:
            flash("La ruta es obligatoria y debe empezar con '/'.", "danger")
            return redirect(url_for("admin_bp.dashboard"))
        
        is_valid, error_msg = validate_route_path(route_path)
        if not is_valid:
            flash(error_msg, "danger")
            return redirect(url_for("admin_bp.dashboard"))
        
        srv = create_imap_server(host, port, username, password, folders, model_cls=IMAPServer2)
        srv.description = description if description else None
        srv.route_path = route_path
        srv.paragraph = paragraph if paragraph else None
        apply_default_imap2_filter_regex(srv)
        db.session.commit()
        flash(f"Creado servidor IMAP2 {host}:{port}", "success")

    return redirect(url_for("admin_bp.dashboard"))

@admin_bp.route("/test_imap2/<int:server_id>", methods=["POST"])
@admin_required
def test_imap2(server_id):
    is_ok, message = test_imap_connection(server_id, model_cls=IMAPServer2)

    if is_ok:
        flash(f"Éxito probando servidor IMAP2 ID {server_id}: {message}", "success")
    else:
        flash(f"Error probando servidor IMAP2 ID {server_id}: {message}", "danger")

    return redirect(url_for("admin_bp.dashboard"))

@admin_bp.route("/edit_imap2/<int:server_id>", methods=["GET"])
@admin_required
def edit_imap2(server_id):
    srv = IMAPServer2.query.get_or_404(server_id)
    # Obtener todos los filtros y regex disponibles
    all_filters = filter_list_order_by(
        FilterModel.query.filter_by(enabled=True)
    ).all()
    all_regexes = regex_list_order_by(
        RegexModel.query.filter_by(enabled=True)
    ).all()
    
    # Obtener IDs de filtros y regex asociados a este servidor
    associated_filter_ids = [f.id for f in srv.filters]
    associated_regex_ids = [r.id for r in srv.regexes]
    
    # Obtener todos los servidores IMAP disponibles (para vincular)
    all_imap_servers = IMAPServer.query.order_by(IMAPServer.host.asc(), IMAPServer.username.asc()).all()
    # Obtener servidores IMAP ya vinculados a este IMAPServer2
    linked_imap_ids = [imap.id for imap in srv.linked_imap_servers]
    
    # Obtener usuarios vinculados a este IMAPServer2
    allowed_users = srv.allowed_users.all()
    
    return render_template(
        "edit_imap2.html",
        srv=srv,
        all_filters=all_filters,
        all_regexes=all_regexes,
        associated_filter_ids=associated_filter_ids,
        associated_regex_ids=associated_regex_ids,
        consultas_rows=build_imap2_consultas_rows(
            all_filters, all_regexes, associated_filter_ids, associated_regex_ids
        ),
        all_imap_servers=all_imap_servers,
        linked_imap_ids=linked_imap_ids,
        allowed_users=allowed_users
    )

# =========== RUTAS AJAX ===========

@admin_bp.route("/search_imap2_ajax", methods=["GET"])
@admin_required
def search_imap2_ajax():
    query = request.args.get("query", "").strip().lower()
    servers_q = IMAPServer2.query
    if query:
        servers_q = servers_q.filter(
            (IMAPServer2.host.ilike(f"%{query}%"))
            | (IMAPServer2.username.ilike(f"%{query}%"))
        )
    servers = servers_q.all()

    data = []
    for s in servers:
        data.append({
            "id": s.id,
            "host": s.host,
            "port": s.port,
            "username": s.username,
            "folders": s.folders,
            "enabled": s.enabled,
            "route_path": s.route_path if s.route_path else None,
            "description": s.description if s.description else None,
            "custom_domain": s.custom_domain if s.custom_domain else None,
            "buzon_folders": s.buzon_folder_keys(),
            "linked_users": [u.username for u in s.allowed_users.all()],
        })
    return jsonify({"status": "ok", "servers": data})

@admin_bp.route("/create_imap2_ajax", methods=["POST"])
@admin_required
def create_imap2_ajax():
    """Crea un nuevo servidor IMAP2 vía AJAX"""
    try:
        data = request.get_json()
        description = data.get("description", "").strip()
        host = data.get("host", "").strip()
        port = data.get("port", 993)
        username = data.get("username", "").strip()
        password = data.get("password", "").strip()
        folders = data.get("folders", "INBOX").strip()
        route_path = data.get("route_path", "").strip()

        if not host or not username:
            return jsonify({"status": "error", "message": "Host y usuario son obligatorios."}), 400

        # Validar route_path (ahora es obligatorio)
        if not route_path:
            return jsonify({"status": "error", "message": "La ruta es obligatoria y debe empezar con '/'."}), 400
        
        is_valid, error_msg = validate_route_path(route_path)
        if not is_valid:
            return jsonify({"status": "error", "message": error_msg}), 400

        # Crear el servidor
        password_enc = encrypt_password(password)
        srv = IMAPServer2(
            host=host,
            port=port,
            username=username,
            password_enc=password_enc,
            folders=folders or "INBOX",
            description=description if description else None,
            route_path=route_path,  # Obligatorio
            paragraph=None
        )
        db.session.add(srv)
        db.session.flush()
        apply_default_imap2_filter_regex(srv)
        db.session.commit()

        # Obtener todos los servidores para devolver la lista actualizada
        all_servers = IMAPServer2.query.all()
        servers_data = []
        for s in all_servers:
            servers_data.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled,
                "route_path": s.route_path if s.route_path else None,
                "description": s.description if s.description else None,
                "custom_domain": s.custom_domain if s.custom_domain else None,
            "buzon_folders": s.buzon_folder_keys(),
            "linked_users": [u.username for u in s.allowed_users.all()],
            })

        return jsonify({
            "status": "ok",
            "message": f"Servidor IMAP2 {host}:{port} creado correctamente",
            "servers": servers_data
        }), 200

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al crear servidor IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/delete_imap2_ajax", methods=["POST"])
@csrf_exempt_route
@admin_required
def delete_imap2_ajax():
    try:
        data = request.get_json()
        if not data:
            return jsonify({"status": "error", "message": "No se recibieron datos"}), 400
        
        server_id = data.get("server_id")
        if not server_id:
            return jsonify({"status": "error", "message": "server_id es requerido"}), 400
        
        # Validar que el servidor existe antes de intentar eliminarlo
        server = IMAPServer2.query.get(server_id)
        if not server:
            return jsonify({"status": "error", "message": f"Servidor con ID {server_id} no encontrado"}), 404
        
        # Eliminar el servidor
        delete_imap_server(server_id, model_cls=IMAPServer2)

        # Retornamos todos los servers actualizados
        servers = IMAPServer2.query.all()
        data_out = []
        for s in servers:
            data_out.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled,
                "route_path": s.route_path if s.route_path else None,
                "description": s.description if s.description else None,
                "custom_domain": s.custom_domain if s.custom_domain else None,
            "buzon_folders": s.buzon_folder_keys(),
            "linked_users": [u.username for u in s.allowed_users.all()],
            })
        return jsonify({"status": "ok", "servers": data_out})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar servidor IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500

# Marcar la función como exenta de CSRF
delete_imap2_ajax._csrf_exempt = True

@admin_bp.route("/test_imap2_ajax", methods=["POST"])
@admin_required
@csrf_exempt_route
def test_imap2_ajax():
    """Prueba la conexión de un servidor IMAP2 vía AJAX"""
    try:
        data = request.get_json()
        server_id = data.get("server_id")
        
        if not server_id:
            return jsonify({"status": "error", "message": "server_id es requerido"}), 400
        
        is_ok, message = test_imap_connection(server_id, model_cls=IMAPServer2)
        
        if is_ok:
            return jsonify({"status": "ok", "message": message}), 200
        else:
            return jsonify({"status": "error", "message": message}), 200
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/toggle_imap2_ajax", methods=["POST"])
@admin_required
def toggle_imap2_ajax():
    """
    Recibe { server_id, currently_enabled }
    Cambia server.enabled = not currently_enabled
    Retorna la lista en JSON
    """
    try:
        data = request.get_json()
        srv_id = data.get("server_id")
        currently_enabled = data.get("currently_enabled", True)

        if isinstance(currently_enabled, str):
            currently_enabled = (currently_enabled.lower() == "true")

        srv = IMAPServer2.query.get_or_404(srv_id)
        srv.enabled = not currently_enabled
        db.session.commit()

        # Refrescamos la lista
        servers = IMAPServer2.query.all()
        data_out = []
        for s in servers:
            data_out.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled,
                "route_path": s.route_path if s.route_path else None,
                "description": s.description if s.description else None,
                "custom_domain": s.custom_domain if s.custom_domain else None,
                "buzon_folders": s.buzon_folder_keys(),
                "linked_users": [u.username for u in s.allowed_users.all()],
            })
        return jsonify({"status": "ok", "servers": data_out})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:server_id>/update_primary_imap", methods=["POST"])
@admin_required
@csrf_exempt_route
def update_imap2_primary_ajax(server_id):
    """Edita el servidor IMAP2 principal desde la lista. No se puede eliminar."""
    try:
        srv = IMAPServer2.query.get_or_404(server_id)
        data = request.get_json() or {}
        host = (data.get("host") or "").strip()
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        folders = (data.get("folders") or "INBOX").strip() or "INBOX"
        description = (data.get("description") or "").strip()
        route_path = (data.get("route_path") or "").strip()
        try:
            port = int(data.get("port") or 993)
        except (TypeError, ValueError):
            port = 993

        if not host or not username:
            return jsonify({"status": "error", "message": "Host y usuario son obligatorios."}), 400
        if not route_path:
            return jsonify({"status": "error", "message": "La ruta es obligatoria y debe empezar con '/'."}), 400

        is_valid, error_msg = validate_route_path(route_path, server_id=server_id)
        if not is_valid:
            return jsonify({"status": "error", "message": error_msg}), 400

        srv.host = host
        srv.port = port
        srv.username = username
        srv.folders = folders
        srv.description = description or None
        srv.route_path = route_path
        if str(password).strip():
            srv.password_enc = encrypt_password(str(password).strip())
        db.session.commit()
        return jsonify({
            "status": "ok",
            "message": "Servidor actualizado.",
            "server": {
                "id": srv.id,
                "host": srv.host,
                "port": srv.port,
                "username": srv.username,
                "folders": srv.folders or "INBOX",
                "description": srv.description or "",
                "route_path": srv.route_path or "",
                "enabled": bool(srv.enabled),
            },
        }), 200
    except Exception as e:
        db.session.rollback()
        current_app.logger.error("Error al editar IMAP2 principal: %s", e, exc_info=True)
        return jsonify({"status": "error", "message": "No se pudo guardar el servidor."}), 400


@admin_bp.route("/update_imap2_paragraph/<int:server_id>", methods=["POST"])
@admin_required
def update_imap2_paragraph(server_id):
    """Actualiza el párrafo personalizado de un servidor IMAP2"""
    try:
        srv = IMAPServer2.query.get_or_404(server_id)
        from app.utils.html_sanitize import sanitize_admin_message_html_str

        paragraph = sanitize_admin_message_html_str(request.form.get("paragraph", ""))
        srv.paragraph = paragraph if paragraph else None
        db.session.commit()
        flash("Párrafo actualizado correctamente.", "success")
        return redirect(url_for("admin_bp.edit_imap2", server_id=server_id))
    except Exception as e:
        current_app.logger.error(f"Error al actualizar párrafo de IMAP2 {server_id}: {e}", exc_info=True)
        flash("Error al actualizar el párrafo.", "danger")
        return redirect(url_for("admin_bp.edit_imap2", server_id=server_id))

@admin_bp.route("/update_imap2_filter_association_ajax", methods=["POST"])
@admin_required
def update_imap2_filter_association_ajax():
    """Actualiza la asociación de un filtro con un servidor IMAP2"""
    try:
        data = request.get_json()
        server_id = data.get("server_id")
        filter_id = data.get("filter_id")
        is_checked = data.get("checked", False)

        if not server_id or not filter_id:
            return jsonify({"status": "error", "message": "Faltan parámetros requeridos"}), 400

        srv = IMAPServer2.query.get_or_404(server_id)
        filter_obj = FilterModel.query.get_or_404(filter_id)

        if is_checked:
            # Añadir asociación si no existe
            if filter_obj not in srv.filters:
                srv.filters.append(filter_obj)
        else:
            # Remover asociación si existe
            if filter_obj in srv.filters:
                srv.filters.remove(filter_obj)

        db.session.commit()
        return jsonify({"status": "ok", "message": "Asociación actualizada correctamente"})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar asociación filtro-IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/update_imap2_regex_association_ajax", methods=["POST"])
@admin_required
def update_imap2_regex_association_ajax():
    """Actualiza la asociación de un regex con un servidor IMAP2"""
    try:
        data = request.get_json()
        server_id = data.get("server_id")
        regex_id = data.get("regex_id")
        is_checked = data.get("checked", False)

        if not server_id or not regex_id:
            return jsonify({"status": "error", "message": "Faltan parámetros requeridos"}), 400

        srv = IMAPServer2.query.get_or_404(server_id)
        regex_obj = RegexModel.query.get_or_404(regex_id)

        if is_checked:
            # Añadir asociación si no existe
            if regex_obj not in srv.regexes:
                srv.regexes.append(regex_obj)
        else:
            # Remover asociación si existe
            if regex_obj in srv.regexes:
                srv.regexes.remove(regex_obj)

        db.session.commit()
        return jsonify({"status": "ok", "message": "Asociación actualizada correctamente"})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar asociación regex-IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500


# ============================================================================
# ✅ RUTAS PARA GESTIÓN DE 2FA POR CORREO ESPECÍFICO DE IMAP2
# ============================================================================

@admin_bp.route("/imap2/<int:server_id>/twofa-configs", methods=["GET"])
@admin_required
def list_imap2_twofa_configs(server_id):
    """Lista todas las configuraciones 2FA de un servidor IMAP2 específico"""
    try:
        from app.utils.totp_config_serialize import serialize_twofa_config

        server = IMAPServer2.query.get_or_404(server_id)
        configs = IMAP2TwoFAConfig.query.filter_by(imap_server_id=server_id).order_by(IMAP2TwoFAConfig.created_at.desc()).all()
        configs_data = [serialize_twofa_config(c, include_secret=False) for c in configs]
        return jsonify({'success': True, 'configs': configs_data}), 200
    except Exception as e:
        current_app.logger.error(f"Error al listar configuraciones 2FA de IMAP2: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@admin_bp.route("/imap2/twofa-configs/<int:config_id>", methods=["GET"])
@admin_required
def get_imap2_twofa_config(config_id):
    """Detalle de una config 2FA (incluye secreto para editar)."""
    try:
        from app.utils.totp_config_serialize import serialize_twofa_config

        config = IMAP2TwoFAConfig.query.get_or_404(config_id)
        return jsonify({
            'success': True,
            'config': serialize_twofa_config(config, include_secret=True),
        }), 200
    except Exception as e:
        current_app.logger.error(f"Error al obtener configuración 2FA de IMAP2: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@admin_bp.route("/imap2/<int:server_id>/twofa-configs", methods=["POST"])
@admin_required
def create_imap2_twofa_config(server_id):
    """Crea una nueva configuración 2FA para un servidor IMAP2 específico"""
    try:
        import re
        
        server = IMAPServer2.query.get_or_404(server_id)
        data = request.get_json()
        if not data:
            return jsonify({'success': False, 'error': 'No se recibieron datos'}), 400
        
        secret_key = data.get('secret_key', '').strip().upper().replace(' ', '').replace('-', '')
        emails_input = data.get('emails', '').strip()
        
        if not secret_key:
            return jsonify({'success': False, 'error': 'El secreto TOTP es obligatorio'}), 400
        
        # Validar formato Base32 (aceptar A-Z, 0-9 para compatibilidad con Microsoft y otras apps)
        # Validar formato (aceptar A-Z, 0-9 para compatibilidad con Microsoft y otras apps)
        # Bajamos el mínimo a 8 caracteres porque Microsoft a veces usa secretos cortos (ej: 15 chars)
        if not re.match(r'^[A-Z0-9]{8,}$', secret_key):
            return jsonify({'success': False, 'error': 'El secreto TOTP debe tener al menos 8 caracteres alfanuméricos'}), 400
        
        if not emails_input:
            return jsonify({'success': False, 'error': 'Debes agregar al menos un correo'}), 400
        
        # Normalizar correos: separar por coma o espacio, limpiar y validar
        emails_list = []
        for email in re.split(r'[,\s]+', emails_input):
            email = email.strip().lower()
            if email:
                # Validar formato básico de email
                if re.match(r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$', email):
                    emails_list.append(email)
                else:
                    return jsonify({'success': False, 'error': f'Correo inválido: {email}'}), 400
        
        if not emails_list:
            return jsonify({'success': False, 'error': 'No se encontraron correos válidos'}), 400
        
        # Verificar si algún correo ya está asociado a otra configuración del mismo servidor
        existing_configs = IMAP2TwoFAConfig.query.filter_by(
            imap_server_id=server_id,
            is_enabled=True
        ).all()
        for existing_config in existing_configs:
            existing_emails = existing_config.get_emails_list()
            duplicates = set(emails_list) & set(existing_emails)
            if duplicates:
                return jsonify({
                    'success': False, 
                    'error': f'Los correos {", ".join(duplicates)} ya están asociados a otra configuración 2FA de este servidor'
                }), 400
        
        # Crear nueva configuración
        new_config = IMAP2TwoFAConfig(
            imap_server_id=server_id,
            secret_key=secret_key,
            emails=','.join(emails_list),
            is_enabled=True
        )
        db.session.add(new_config)
        
        # Obtener el ID del usuario actual de la sesión antes del commit
        from flask import session as flask_session
        current_user_id = flask_session.get("user_id")
        
        db.session.commit()
        
        # Asegurar que la sesión del usuario actual no se haya perdido después del commit
        if current_user_id:
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            'success': True,
            'message': 'Configuración 2FA creada correctamente',
            'config': {
                'id': new_config.id,
                'secret_key': new_config.secret_key,
                'emails': new_config.emails,
                'emails_list': new_config.get_emails_list(),
                'is_enabled': new_config.is_enabled
            }
        }), 201
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al crear configuración 2FA de IMAP2: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@admin_bp.route("/imap2/twofa-configs/<int:config_id>", methods=["PUT"])
@admin_required
def update_imap2_twofa_config(config_id):
    """Actualiza una configuración 2FA de IMAP2"""
    try:
        import re
        
        config = IMAP2TwoFAConfig.query.get_or_404(config_id)
        data = request.get_json()
        
        if not data:
            return jsonify({'success': False, 'error': 'No se recibieron datos'}), 400
        
        # Actualizar secreto si se proporciona
        if 'secret_key' in data:
            secret_key = data.get('secret_key', '').strip().upper().replace(' ', '').replace('-', '')
            if secret_key:
                # Validar formato (aceptar A-Z, 0-9 para compatibilidad)
                if not re.match(r'^[A-Z0-9]{8,}$', secret_key):
                    return jsonify({'success': False, 'error': 'El secreto TOTP debe tener al menos 8 caracteres alfanuméricos'}), 400
                config.secret_key = secret_key
        
        # Actualizar correos si se proporcionan
        if 'emails' in data:
            emails_input = data.get('emails', '').strip()
            if emails_input:
                emails_list = []
                for email in re.split(r'[,\s]+', emails_input):
                    email = email.strip().lower()
                    if email:
                        if re.match(r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$', email):
                            emails_list.append(email)
                        else:
                            return jsonify({'success': False, 'error': f'Correo inválido: {email}'}), 400
                
                if emails_list:
                    # Verificar duplicados en otras configuraciones del mismo servidor (excluyendo la actual)
                    existing_configs = IMAP2TwoFAConfig.query.filter(
                        IMAP2TwoFAConfig.id != config_id,
                        IMAP2TwoFAConfig.imap_server_id == config.imap_server_id,
                        IMAP2TwoFAConfig.is_enabled == True
                    ).all()
                    for existing_config in existing_configs:
                        existing_emails = existing_config.get_emails_list()
                        duplicates = set(emails_list) & set(existing_emails)
                        if duplicates:
                            return jsonify({
                                'success': False,
                                'error': f'Los correos {", ".join(duplicates)} ya están asociados a otra configuración 2FA de este servidor'
                            }), 400
                    
                    config.emails = ','.join(emails_list)
        
        # Actualizar estado si se proporciona
        if 'is_enabled' in data:
            config.is_enabled = bool(data.get('is_enabled'))
        
        config.updated_at = datetime.utcnow()
        
        # Obtener el ID del usuario actual de la sesión antes del commit
        from flask import session as flask_session
        current_user_id = flask_session.get("user_id")
        
        db.session.commit()
        
        # Asegurar que la sesión del usuario actual no se haya perdido después del commit
        if current_user_id:
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            'success': True,
            'message': 'Configuración 2FA actualizada correctamente',
            'config': {
                'id': config.id,
                'secret_key': config.secret_key,
                'emails': config.emails,
                'emails_list': config.get_emails_list(),
                'is_enabled': config.is_enabled
            }
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar configuración 2FA de IMAP2: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@admin_bp.route("/imap2/twofa-configs/<int:config_id>", methods=["DELETE"])
@admin_required
def delete_imap2_twofa_config(config_id):
    """Elimina una configuración 2FA de IMAP2"""
    try:
        config = IMAP2TwoFAConfig.query.get_or_404(config_id)
        db.session.delete(config)
        
        # Obtener el ID del usuario actual de la sesión antes del commit
        from flask import session as flask_session
        current_user_id = flask_session.get("user_id")
        
        db.session.commit()
        
        # Asegurar que la sesión del usuario actual no se haya perdido después del commit
        if current_user_id:
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            'success': True,
            'message': 'Configuración 2FA eliminada correctamente'
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar configuración 2FA de IMAP2: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@admin_bp.route("/imap2/twofa-configs/read-qr", methods=["POST"])
@admin_required
def read_imap2_qr_code():
    """Lee un código QR y extrae el secreto TOTP para configuraciones 2FA de IMAP2"""
    try:
        from PIL import Image
        import io
        import re
        
        if 'qr_file' not in request.files:
            return jsonify({'success': False, 'error': 'No se recibió archivo QR'}), 400
        
        qr_file = request.files['qr_file']
        if qr_file.filename == '':
            return jsonify({'success': False, 'error': 'No se seleccionó ningún archivo'}), 400
        
        # Leer la imagen
        image_data = qr_file.read()
        image = Image.open(io.BytesIO(image_data))
        
        # Intentar leer el QR code
        try:
            from pyzbar import pyzbar
            decoded_objects = pyzbar.decode(image)
        except ImportError:
            # Intentar import alternativo
            from pyzbar.pyzbar import decode as pyzbar_decode
            decoded_objects = pyzbar_decode(image)
        
        if not decoded_objects:
            return jsonify({'success': False, 'error': 'No se pudo leer el código QR'}), 400
        
        qr_data = decoded_objects[0].data.decode('utf-8')
        
        # Extraer el secreto del formato otpauth://totp/...
        # Formato: otpauth://totp/Label?secret=SECRET&issuer=Issuer
        # El secreto puede tener padding Base32 (=) y puede terminar con & o al final de la cadena
        secret_match = re.search(r'secret=([A-Z0-9=]+?)(?:&|$)', qr_data, re.IGNORECASE)
        if secret_match:
            secret_key = secret_match.group(1).upper().strip().replace(' ', '').replace('-', '')
            # Eliminar ceros y unos si se colaron por error de lectura (común en fuentes parecidas)
            # Aunque permitimos 0 y 1 en la validación, en el secreto real de Microsoft suelen ser O e I
            return jsonify({
                'success': True,
                'secret_key': secret_key,
                'qr_data': qr_data
            }), 200
        else:
            # Si no está en formato otpauth, buscar cualquier cadena alfanumérica larga (secreto puro)
            potential_secret = re.search(r'([A-Z0-9]{16,})', qr_data, re.IGNORECASE)
            if potential_secret:
                secret_key = potential_secret.group(1).upper().strip().replace(' ', '').replace('-', '')
                return jsonify({
                    'success': True,
                    'secret_key': secret_key,
                    'qr_data': qr_data
                }), 200
            else:
                return jsonify({'success': False, 'error': 'El código QR no contiene un secreto TOTP válido'}), 400
                    
    except ImportError:
        return jsonify({'success': False, 'error': 'Biblioteca pyzbar no instalada. Instala con: pip install pyzbar'}), 500
    except Exception as e:
        current_app.logger.error(f"Error al leer QR code: {e}", exc_info=True)
        return jsonify({'success': False, 'error': f'Error al leer el código QR: {str(e)}'}), 500

# =========== RUTAS AJAX PARA VINCULAR SERVIDORES IMAP ===========

@admin_bp.route("/imap2/<int:imap2_id>/create_and_link_imap", methods=["POST"])
@admin_required
@csrf_exempt_route
def create_and_link_imap_to_imap2(imap2_id):
    """Crea un nuevo servidor IMAP y lo vincula automáticamente a un servidor IMAP2"""
    try:
        data = request.get_json()
        host = data.get("host", "").strip()
        port = data.get("port", 993)
        username = data.get("username", "").strip()
        password = data.get("password", "").strip()
        folders = data.get("folders", "INBOX").strip()

        if not host or not username:
            return jsonify({"status": "error", "message": "Host y usuario son obligatorios."}), 400

        # Obtener el servidor IMAP2
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)

        # Crear el servidor IMAP
        from app.services.imap_service import create_imap_server
        new_imap_server = create_imap_server(host, port, username, password, folders or "INBOX")
        
        # Vincular automáticamente al IMAP2
        imap2_server.linked_imap_servers.append(new_imap_server)
        db.session.commit()

        # Obtener todos los servidores IMAP vinculados para devolver la lista actualizada
        linked_servers = imap2_server.linked_imap_servers.all()
        servers_data = []
        for s in linked_servers:
            servers_data.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled
            })

        return jsonify({
            "status": "ok",
            "message": f"Servidor IMAP {host}:{port} creado y vinculado correctamente.",
            "servers": servers_data
        }), 200
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al crear y vincular servidor IMAP: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:imap2_id>/link_imap/<int:imap_id>", methods=["POST"])
@admin_required
@csrf_exempt_route
def link_imap_to_imap2(imap2_id, imap_id):
    """Vincula un servidor IMAP existente a un servidor IMAP2"""
    try:
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        imap_server = IMAPServer.query.get_or_404(imap_id)
        
        # Verificar que no esté ya vinculado
        if imap_server in imap2_server.linked_imap_servers:
            return jsonify({"status": "error", "message": "Este servidor IMAP ya está vinculado."}), 400
        
        imap2_server.linked_imap_servers.append(imap_server)
        db.session.commit()
        
        return jsonify({
            "status": "ok",
            "message": f"Servidor IMAP {imap_server.host}:{imap_server.port} vinculado correctamente."
        }), 200
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al vincular servidor IMAP: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:imap2_id>/unlink_imap/<int:imap_id>", methods=["POST"])
@admin_required
@csrf_exempt_route
def unlink_imap_from_imap2(imap2_id, imap_id):
    """Desvincula y ELIMINA un servidor IMAP de un servidor IMAP2 (elimina completamente de la BD)"""
    try:
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        imap_server = IMAPServer.query.get_or_404(imap_id)
        
        # Verificar que esté vinculado
        if imap_server not in imap2_server.linked_imap_servers:
            return jsonify({"status": "error", "message": "Este servidor IMAP no está vinculado."}), 400
        
        # Eliminar la vinculación primero
        imap2_server.linked_imap_servers.remove(imap_server)
        
        # Eliminar el servidor IMAP completamente de la base de datos
        db.session.delete(imap_server)
        db.session.commit()
        
        return jsonify({
            "status": "ok",
            "message": f"Servidor IMAP {imap_server.host}:{imap_server.port} eliminado correctamente."
        }), 200
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar servidor IMAP: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:imap2_id>/linked_imap_servers", methods=["GET"])
@admin_required
def get_linked_imap_servers(imap2_id):
    """Obtiene la lista de servidores IMAP vinculados a un IMAP2"""
    try:
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        linked_servers = imap2_server.linked_imap_servers.all()
        
        servers_data = []
        for s in linked_servers:
            servers_data.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled
            })
        
        return jsonify({"status": "ok", "servers": servers_data}), 200
    except Exception as e:
        current_app.logger.error(f"Error al obtener servidores IMAP vinculados: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400
            
    except Exception as e:
        current_app.logger.error(f"Error al procesar QR code de IMAP2: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500

@admin_bp.route("/imap2/<int:imap2_id>/upload_background", methods=["POST"])
@admin_required
@csrf_exempt_route
def upload_imap2_background(imap2_id):
    """Sube un fondo personalizado para una página dinámica IMAP2"""
    try:
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        
        if 'background' not in request.files:
            return jsonify({"status": "error", "message": "No se envió ningún archivo"}), 400
        
        file = request.files['background']
        if not file or not file.filename:
            return jsonify({"status": "error", "message": "Archivo inválido"}), 400
        
        # Validar que sea una imagen
        allowed_extensions = {'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'}
        filename = secure_filename(file.filename)
        if not ('.' in filename and filename.rsplit('.', 1)[1].lower() in allowed_extensions):
            return jsonify({"status": "error", "message": "Solo se permiten archivos de imagen"}), 400
        
        # Crear directorio de uploads si no existe
        upload_dir = os.path.join(current_app.root_path, 'static', 'uploads', 'imap2_backgrounds')
        os.makedirs(upload_dir, exist_ok=True)
        
        # Guardar referencia al archivo anterior ANTES de hacer cambios
        old_background_filename = imap2_server.background_image
        
        # Generar nombre único para el archivo
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        file_extension = filename.rsplit('.', 1)[1].lower()
        unique_filename = f"imap2_{imap2_id}_{timestamp}.{file_extension}"
        
        # Guardar el archivo NUEVO primero
        file_path = os.path.join(upload_dir, unique_filename)
        file.save(file_path)
        
        # Actualizar el modelo
        imap2_server.background_image = unique_filename
        
        # Obtener el ID del usuario actual de la sesión antes del commit
        from flask import session as flask_session
        current_user_id = flask_session.get("user_id")
        
        # Hacer commit PRIMERO para asegurar que la nueva imagen está guardada
        db.session.commit()
        
        # DESPUÉS del commit exitoso, eliminar el archivo anterior si existe
        if old_background_filename and old_background_filename != unique_filename:
            old_file_path = os.path.join(upload_dir, old_background_filename)
            if os.path.exists(old_file_path):
                try:
                    os.remove(old_file_path)
                    current_app.logger.info(f"Archivo anterior eliminado: {old_background_filename}")
                except Exception as e:
                    current_app.logger.warning(f"No se pudo eliminar el archivo anterior {old_background_filename}: {e}")

        cleanup_orphaned_imap2_backgrounds()
        
        # Asegurar que la sesión del usuario actual no se haya perdido después del commit
        if current_user_id:
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            "status": "ok",
            "message": "Fondo subido correctamente",
            "background_url": url_for('static', filename=f'uploads/imap2_backgrounds/{unique_filename}')
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al subir fondo de IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:imap2_id>/delete_background", methods=["POST"])
@admin_required
@csrf_exempt_route
def delete_imap2_background(imap2_id):
    """Elimina el fondo personalizado de una página dinámica IMAP2"""
    try:
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        
        if not imap2_server.background_image:
            return jsonify({"status": "error", "message": "No hay fondo configurado"}), 400
        
        # Eliminar archivo del sistema de archivos
        upload_dir = os.path.join(current_app.root_path, 'static', 'uploads', 'imap2_backgrounds')
        file_path = os.path.join(upload_dir, imap2_server.background_image)
        
        if os.path.exists(file_path):
            try:
                os.remove(file_path)
            except Exception as e:
                current_app.logger.warning(f"No se pudo eliminar el archivo: {e}")
        
        # Limpiar el campo en la base de datos
        imap2_server.background_image = None
        
        # Obtener el ID del usuario actual de la sesión antes del commit
        from flask import session as flask_session
        current_user_id = flask_session.get("user_id")
        
        db.session.commit()
        cleanup_orphaned_imap2_backgrounds()
        
        # Asegurar que la sesión del usuario actual no se haya perdido después del commit
        if current_user_id:
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            "status": "ok",
            "message": "Fondo eliminado correctamente"
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar fondo de IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/cleanup_orphaned_backgrounds", methods=["POST"])
@admin_required
@csrf_exempt_route
def cleanup_orphaned_imap2_backgrounds_route():
    """Ruta para limpiar archivos de fondo huérfanos de IMAP2"""
    try:
        orphaned_count = cleanup_orphaned_imap2_backgrounds()
        return jsonify({
            "status": "ok",
            "message": f"Limpieza completada. Se eliminaron {orphaned_count} archivo(s) huérfano(s).",
            "orphaned_count": orphaned_count
        }), 200
    except Exception as e:
        current_app.logger.error(f"Error al limpiar fondos huérfanos: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/imap2/<int:imap2_id>/search_users_ajax", methods=["GET"])
@admin_required
def search_users_for_imap2_ajax(imap2_id):
    """Busca usuarios para vincular a una página dinámica IMAP2"""
    try:
        query = request.args.get("query", "").strip().lower()
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        
        # Obtener usuarios ya vinculados
        linked_user_ids = [u.id for u in imap2_server.allowed_users.all()]
        
        # Buscar usuarios principales (no sub-usuarios)
        user_q = User.query.filter(User.parent_id.is_(None))
        
        # Excluir admin
        admin_username = current_app.config.get("ADMIN_USER", "admin")
        user_q = user_q.filter(User.username != admin_username)
        
        if query:
            user_q = user_q.filter(
                (User.username.ilike(f"%{query}%"))
                | (User.full_name.ilike(f"%{query}%") if hasattr(User, 'full_name') else False)
            )
        
        users = user_q.limit(20).all()
        
        results = []
        for u in users:
            results.append({
                "id": u.id,
                "username": u.username,
                "full_name": getattr(u, 'full_name', '') or u.username,
                "is_linked": u.id in linked_user_ids
            })
        
        return jsonify({"status": "ok", "users": results}), 200
        
    except Exception as e:
        current_app.logger.error(f"Error al buscar usuarios para IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:imap2_id>/link_user/<int:user_id>", methods=["POST"])
@admin_required
@csrf_exempt_route
def link_user_to_imap2(imap2_id, user_id):
    """Vincula un usuario a una página dinámica IMAP2"""
    try:
        from flask import session as flask_session
        
        # Obtener el ID del usuario actual de la sesión antes de cualquier operación
        current_user_id = flask_session.get("user_id")
        
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        user = User.query.get_or_404(user_id)
        
        # Verificar que no esté ya vinculado
        # allowed_users es lazy="dynamic", así que usamos .all() para obtener la lista
        linked_users = imap2_server.allowed_users.all()
        if user in linked_users:
            return jsonify({"status": "error", "message": "El usuario ya está vinculado"}), 400
        
        # Vincular usuario
        imap2_server.allowed_users.append(user)
        db.session.commit()
        
        # Asegurar que la sesión del usuario actual no se haya perdido
        # Si el usuario modificado es el mismo que el de la sesión, refrescar la sesión
        if current_user_id and current_user_id == user_id:
            # Si modificamos el usuario actual, asegurar que la sesión siga activa
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            "status": "ok",
            "message": f"Usuario {user.username} vinculado correctamente",
            "user": {
                "id": user.id,
                "username": user.username,
                "full_name": getattr(user, 'full_name', '') or user.username
            }
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al vincular usuario a IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/imap2/<int:imap2_id>/unlink_user/<int:user_id>", methods=["POST"])
@admin_required
@csrf_exempt_route
def unlink_user_from_imap2(imap2_id, user_id):
    """Desvincula un usuario de una página dinámica IMAP2"""
    try:
        from flask import session as flask_session
        
        # Obtener el ID del usuario actual de la sesión antes de cualquier operación
        current_user_id = flask_session.get("user_id")
        
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        user = User.query.get_or_404(user_id)
        
        # Verificar que esté vinculado
        # allowed_users es lazy="dynamic", así que usamos .all() para obtener la lista
        linked_users = imap2_server.allowed_users.all()
        if user not in linked_users:
            return jsonify({"status": "error", "message": "El usuario no está vinculado"}), 400
        
        # Desvincular usuario
        imap2_server.allowed_users.remove(user)
        db.session.commit()
        
        # Asegurar que la sesión del usuario actual no se haya perdido
        # Si el usuario modificado es el mismo que el de la sesión, refrescar la sesión
        if current_user_id and current_user_id == user_id:
            # Si modificamos el usuario actual, asegurar que la sesión siga activa
            current_user = User.query.get(current_user_id)
            if current_user:
                flask_session["user_session_rev_count_local"] = current_user.user_session_rev_count
        
        return jsonify({
            "status": "ok",
            "message": f"Usuario {user.username} desvinculado correctamente"
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al desvincular usuario de IMAP2: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 400


@admin_bp.route("/imap2/<int:imap2_id>/update_custom_domain", methods=["POST"])
@csrf_exempt_route
@admin_required
def update_imap2_custom_domain(imap2_id):
    """Actualiza el dominio personalizado de un servidor IMAP2"""
    try:
        data = request.get_json()
        custom_domain = data.get("custom_domain", "").strip() if data.get("custom_domain") else None
        
        # Si está vacío, establecer como None
        if not custom_domain:
            custom_domain = None
        
        # Validar dominio si se proporciona
        if custom_domain:
            is_valid, error_msg = validate_custom_domain(custom_domain, server_id=imap2_id)
            if not is_valid:
                return jsonify({"status": "error", "message": error_msg}), 400
        
        # Obtener servidor
        imap2_server = IMAPServer2.query.get_or_404(imap2_id)
        
        # Actualizar dominio
        imap2_server.custom_domain = custom_domain
        db.session.commit()
        
        return jsonify({
            "status": "ok",
            "message": "Dominio personalizado actualizado correctamente" if custom_domain else "Dominio personalizado eliminado correctamente",
            "custom_domain": custom_domain
        }), 200
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar dominio personalizado: {e}", exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500

# Marcar la función como exenta de CSRF
update_imap2_custom_domain._csrf_exempt = True


@admin_bp.route("/imap2/<int:server_id>/buzon_folders", methods=["POST"])
@csrf_exempt_route
@admin_required
def update_imap2_buzon_folders(server_id):
    """Guarda las carpetas del buzón que consulta este IMAP2. Lista vacía: no consulta el buzón."""
    srv = IMAPServer2.query.get_or_404(server_id)
    data = request.get_json(silent=True) or {}
    keys = srv.set_buzon_folders(data.get("folders"))
    db.session.commit()
    return jsonify({"status": "ok", "folders": keys})

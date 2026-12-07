# app/admin/admin_imap.py

from flask import (
    request, redirect, url_for, flash, render_template, jsonify, abort, current_app
)
from .admin_bp import admin_bp
from app.extensions import db
from app.models import IMAPServer
from app.services.imap_service import (
    create_imap_server,
    update_imap_server,
    test_imap_connection,
    delete_imap_server
)
from app.admin.decorators import admin_required
from urllib.parse import unquote, urlparse
from sqlalchemy.exc import IntegrityError

@admin_bp.route("/manage_imap", methods=["POST"])
@admin_required
def manage_imap():
    server_id = request.form.get("server_id")
    description = request.form.get("description", "").strip()
    host = request.form.get("host", "")
    port = request.form.get("port", 993)
    username = request.form.get("username", "")
    password = request.form.get("password", "")
    folders = request.form.get("folders", "INBOX")

    if server_id:
        update_imap_server(server_id, host, port, username, password, folders, description=description if description else None)
        flash(f"Editado servidor IMAP {host}:{port}", "info")
    else:
        create_imap_server(host, port, username, password, folders, description=description if description else None)
        flash(f"Creado servidor IMAP {host}:{port}", "success")

    return redirect(url_for("admin_bp.dashboard"))

@admin_bp.route("/enable_imap/<int:server_id>", methods=["POST"])
@admin_required
def enable_imap(server_id):
    srv = IMAPServer.query.get_or_404(server_id)
    srv.enabled = True
    db.session.commit()
    flash(f"Habilitado IMAP server {srv.host}", "info")
    return redirect(url_for("admin_bp.dashboard"))

@admin_bp.route("/disable_imap/<int:server_id>", methods=["POST"])
@admin_required
def disable_imap(server_id):
    srv = IMAPServer.query.get_or_404(server_id)
    srv.enabled = False
    db.session.commit()
    flash(f"Deshabilitado IMAP server {srv.host}", "info")
    return redirect(url_for("admin_bp.dashboard"))

@admin_bp.route("/test_imap/<int:server_id>", methods=["POST"])
@admin_required
def test_imap(server_id):
    is_ok, message = test_imap_connection(server_id)

    if is_ok:
        flash(f"Éxito probando servidor ID {server_id}: {message}", "success")
    else:

        flash(f"Error probando servidor ID {server_id}: {message}", "danger")

    return redirect(url_for("admin_bp.dashboard"))

def _imap_public_dict(server):
    return {
        "id": server.id,
        "host": server.host,
        "port": server.port,
        "username": server.username,
        "folders": server.folders,
        "enabled": server.enabled,
        "description": server.description or "",
    }


@admin_bp.route("/edit_imap/<int:server_id>", methods=["GET"])
@admin_required
def edit_imap(server_id):
    return redirect(url_for("admin_bp.dashboard"))


@admin_bp.route("/update_imap_ajax", methods=["POST"])
@admin_required
def update_imap_ajax():
    data = request.get_json(silent=True) or {}
    try:
        server_id = int(data.get("id"))
    except (TypeError, ValueError):
        return jsonify({"status": "error", "message": "Servidor no encontrado"}), 404
    srv = IMAPServer.query.get(server_id)
    if not srv:
        return jsonify({"status": "error", "message": "Servidor no encontrado"}), 404
    host = str(data.get("host") or "").strip()
    username = str(data.get("username") or "").strip()
    if not host:
        return jsonify({"status": "error", "message": "El host del servidor es obligatorio."}), 400
    if not username:
        return jsonify({"status": "error", "message": "El usuario es obligatorio."}), 400
    try:
        port = int(data.get("port") or 993)
    except (TypeError, ValueError):
        port = 993
    try:
        update_imap_server(
            server_id,
            host,
            port,
            username,
            str(data.get("password") or ""),
            str(data.get("folders") or "INBOX"),
            description=str(data.get("description") or "").strip() or None,
        )
    except IntegrityError:
        db.session.rollback()
        return jsonify({"status": "error", "message": "Ya existe un servidor con el mismo host, puerto y usuario."}), 400
    except Exception:
        db.session.rollback()
        current_app.logger.exception("Error editando IMAP")
        return jsonify({"status": "error", "message": "No se pudo guardar el servidor."}), 500
    return jsonify({"status": "ok", "server": _imap_public_dict(IMAPServer.query.get(server_id))})

# =========== RUTAS AJAX ===========

@admin_bp.route("/search_imap_ajax", methods=["GET"])
@admin_required
def search_imap_ajax():
    query = request.args.get("query", "").strip().lower()
    servers_q = IMAPServer.query
    
    # Excluir servidores IMAP que están vinculados a algún IMAP2 (son exclusivos de edit_imap2)
    from app.models.imap2 import imap2_linked_imap
    linked_imap_ids = db.session.query(imap2_linked_imap.c.imap_id).distinct().all()
    linked_imap_ids_list = [row[0] for row in linked_imap_ids]
    
    if linked_imap_ids_list:
        servers_q = servers_q.filter(~IMAPServer.id.in_(linked_imap_ids_list))
    
    if query:
        servers_q = servers_q.filter(
            (IMAPServer.host.ilike(f"%{query}%"))
            | (IMAPServer.username.ilike(f"%{query}%"))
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
            "description": s.description or ""
        })
    return jsonify({"status": "ok", "servers": data})

@admin_bp.route("/delete_imap_ajax", methods=["POST"])
@admin_required
def delete_imap_ajax():
    try:
        data = request.get_json()
        server_id = data.get("server_id")
        delete_imap_server(server_id)

        # Retornamos todos los servers actualizados (excluyendo servidores vinculados a IMAP2)
        from app.models.imap2 import imap2_linked_imap
        linked_imap_ids = db.session.query(imap2_linked_imap.c.imap_id).distinct().all()
        linked_imap_ids_list = [row[0] for row in linked_imap_ids]
        
        servers_query = IMAPServer.query
        if linked_imap_ids_list:
            servers_query = servers_query.filter(~IMAPServer.id.in_(linked_imap_ids_list))
        servers = servers_query.all()
        data_out = []
        for s in servers:
            data_out.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled,
                "description": s.description or ""
            })
        return jsonify({"status": "ok", "servers": data_out})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/test_imap_ajax", methods=["POST"])
@admin_required
def test_imap_ajax():
    """Prueba la conexión de un servidor IMAP vía AJAX"""
    try:
        data = request.get_json()
        server_id = data.get("server_id")
        
        if not server_id:
            return jsonify({"status": "error", "message": "server_id es requerido"}), 400
        
        is_ok, message = test_imap_connection(server_id)
        
        if is_ok:
            return jsonify({"status": "ok", "message": message}), 200
        else:
            return jsonify({"status": "error", "message": message}), 200
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/toggle_imap_ajax", methods=["POST"])
@admin_required
def toggle_imap_ajax():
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

        srv = IMAPServer.query.get_or_404(srv_id)
        srv.enabled = not currently_enabled
        db.session.commit()

        # Refrescamos la lista (excluyendo servidores vinculados a IMAP2)
        from app.models.imap2 import imap2_linked_imap
        linked_imap_ids = db.session.query(imap2_linked_imap.c.imap_id).distinct().all()
        linked_imap_ids_list = [row[0] for row in linked_imap_ids]
        
        servers_query = IMAPServer.query
        if linked_imap_ids_list:
            servers_query = servers_query.filter(~IMAPServer.id.in_(linked_imap_ids_list))
        servers = servers_query.all()
        data_out = []
        for s in servers:
            data_out.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled,
                "description": s.description or ""
            })
        return jsonify({"status": "ok", "servers": data_out})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/create_imap_ajax", methods=["POST"])
@admin_required
def create_imap_ajax():
    """Crea un nuevo servidor IMAP vía AJAX"""
    try:
        data = request.get_json()
        description = data.get("description", "").strip()
        host = data.get("host", "").strip()
        port = data.get("port", 993)
        username = data.get("username", "").strip()
        password = data.get("password", "").strip()
        folders = data.get("folders", "INBOX").strip()

        if not host or not username:
            return jsonify({"status": "error", "message": "Host y usuario son obligatorios."}), 400

        # Crear el servidor
        create_imap_server(host, port, username, password, folders, description=description if description else None)

        # Obtener todos los servidores para devolver la lista actualizada
        # Excluir servidores IMAP que están vinculados a algún IMAP2 (son exclusivos de edit_imap2)
        from app.models.imap2 import imap2_linked_imap
        linked_imap_ids = db.session.query(imap2_linked_imap.c.imap_id).distinct().all()
        linked_imap_ids_list = [row[0] for row in linked_imap_ids]
        
        servers_query = IMAPServer.query
        if linked_imap_ids_list:
            servers_query = servers_query.filter(~IMAPServer.id.in_(linked_imap_ids_list))
        servers = servers_query.all()
        servers_data = []
        for s in servers:
            servers_data.append({
                "id": s.id,
                "host": s.host,
                "port": s.port,
                "username": s.username,
                "folders": s.folders,
                "enabled": s.enabled,
                "description": s.description or ""
            })
        return jsonify({"status": "ok", "servers": servers_data})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

# ADDED: Nueva ruta para redirigir enlaces reescritos en parser.py
@admin_bp.route("/redirect_to")
def redirect_to():
    encoded_url = request.args.get("url", "")
    real_url = unquote(encoded_url)
    return redirect(real_url)

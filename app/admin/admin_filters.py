# app/admin/admin_filters.py

from flask import (
    request, redirect, url_for, flash, jsonify, session, current_app
)
from .admin_bp import admin_bp
from app.extensions import db
from app.models import FilterModel, User
from app.services.filter_service import (
    create_filter_service,
    update_filter_service,
    delete_filter_service
)
from app.admin.decorators import admin_required
from app.services.sender_list import InvalidSenderError, normalize_sender_list

@admin_bp.route("/create_filter", methods=["POST"])
@admin_required
def create_filter():
    keyword = request.form.get("keyword", "").strip()
    try:
        sender = normalize_sender_list(request.form.get("sender", ""))
    except InvalidSenderError as exc:
        flash(str(exc), "danger")
        return redirect(url_for("admin_bp.filters_page"))
    enabled = request.form.get("enabled") == "on" 
    # Obtener el valor de cut_after_html
    cut_after_html = request.form.get("cut_after_html", "").strip() # Obtener valor
    cut_before_html = request.form.get("cut_before_html", "").strip() # Obtener valor
    description = request.form.get("description", "").strip() # Obtener descripción

    # Verificamos si es el admin => para saltarse el forced logout
    admin_username = current_app.config["ADMIN_USER"]
    is_admin = (session.get("username") == admin_username)

    if not sender and not keyword:
        flash("Se requiere al menos un remitente o una palabra clave.", "danger")
        return redirect(url_for("admin_bp.filters_page"))

    # Validar que description no esté vacío
    if not description:
        flash("La descripción del Filtro es obligatoria.", "danger")
        return redirect(url_for("admin_bp.filters_page"))

    new_filter = FilterModel(
        sender=sender,
        keyword=keyword if keyword else None,
        enabled=enabled,
        cut_after_html=cut_after_html if cut_after_html else None,
        cut_before_html=cut_before_html if cut_before_html else None,
        description=description,
        is_default=True
    )
    db.session.add(new_filter)

    try:
        # Commit 1: Guardar el nuevo Filtro para obtener su ID
        db.session.commit()
        flash(f"Filtro '{sender or keyword}' creado exitosamente.", "success")

        # --- INICIO: Asignar a defaults de usuarios PADRE con can_create_subusers ---
        users_to_update_defaults = User.query.filter_by(parent_id=None, can_create_subusers=True).all()
        updated_defaults_count = 0
        if users_to_update_defaults:
            for user in users_to_update_defaults:
                if new_filter not in user.default_filters_for_subusers:
                    # No necesitamos db.session.add(user) aquí, la relación se maneja en memoria
                    user.default_filters_for_subusers.append(new_filter)
                    updated_defaults_count += 1
            
            if updated_defaults_count > 0:
                # Commit 2: Guardar las nuevas relaciones de defaults M2M
                # Nota: Es posible que este commit sea redundante si el siguiente bloque también hace commit.
                # Se puede optimizar si se confirma que el siguiente bloque siempre se ejecuta y hace commit.
                db.session.commit()

        # --- INICIO: Asignar a la lista _allowed de TODOS los usuarios PRINCIPALES --- 
        all_principal_users = User.query.filter_by(parent_id=None).all() 
        updated_allowed_principal_count = 0
        if all_principal_users:
            for user in all_principal_users:
                if new_filter not in user.filters_allowed:
                    user.filters_allowed.append(new_filter)
                    # No necesitamos db.session.add(user) aquí tampoco
                    updated_allowed_principal_count += 1
            
            if updated_allowed_principal_count > 0:
                # Commit 3 (o 2): Guardar las nuevas relaciones allowed M2M para principales
                db.session.commit()
        # --- FIN: Asignar a allowed PRINCIPALES --- 

        # --- INICIO: NUEVO - Asignar a la lista _allowed de TODOS los SUB-USUARIOS existentes ---
        all_subusers = User.query.filter(User.parent_id.isnot(None)).all()
        updated_allowed_subuser_count = 0
        if all_subusers:
            for subuser in all_subusers:
                # Verificamos si el padre del subusuario tiene el permiso (debería tenerlo por el bloque anterior)
                # Esta verificación es una seguridad adicional.
                parent = subuser.parent # Asumiendo que la relación 'parent' está definida en el modelo User
                if parent and new_filter in parent.filters_allowed:
                    if new_filter not in subuser.filters_allowed:
                        subuser.filters_allowed.append(new_filter)
                        updated_allowed_subuser_count += 1
                else:
                    pass
            if updated_allowed_subuser_count > 0:
                # Commit 4 (o 3, o 2): Guardar las nuevas relaciones allowed M2M para sub-usuarios
                db.session.commit()
        # --- FIN: Asignar a allowed SUB-USUARIOS ---

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al crear Filtro o asignar a defaults/allowed de usuarios: {e}", exc_info=True)
        flash("Error al crear el Filtro o asignarlo.", "danger")

    return redirect(url_for("admin_bp.filters_page"))


@admin_bp.route("/edit_filter/<int:filter_id>", methods=["GET", "POST"])
@admin_required
def edit_filter(filter_id):
    return redirect(url_for("admin_bp.regex_page"))


@admin_bp.route("/update_filter_ajax", methods=["POST"])
@admin_required
def update_filter_ajax():
    data = request.get_json(silent=True) or {}
    try:
        filter_id = int(data.get("id"))
    except (TypeError, ValueError):
        return jsonify({"status": "error", "message": "Filtro no encontrado"}), 404
    f = FilterModel.query.get(filter_id)
    if not f:
        return jsonify({"status": "error", "message": "Filtro no encontrado"}), 404
    try:
        sender = normalize_sender_list(data.get("sender", ""))
    except InvalidSenderError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    keyword = str(data.get("keyword") or "").strip()
    cut_after_html = str(data.get("cut_after_html") or "").strip()
    cut_before_html = str(data.get("cut_before_html") or "").strip()
    description = str(data.get("description") or "").strip()
    if not sender and not keyword:
        return jsonify({"status": "error", "message": "Se requiere al menos un remitente o una palabra clave."}), 400
    if not description:
        return jsonify({"status": "error", "message": "La descripción del filtro es obligatoria."}), 400
    update_filter_service(
        f,
        sender,
        keyword,
        bool(data.get("enabled")),
        cut_after_html,
        cut_before_html,
        description,
    )
    return jsonify({"status": "ok"})


@admin_bp.route("/toggle_filter/<int:filter_id>", methods=["POST"])
@admin_required
def toggle_filter(filter_id):
    f = FilterModel.query.get_or_404(filter_id)
    f.enabled = not f.enabled
    db.session.commit()
    status = "habilitado" if f.enabled else "deshabilitado"
    flash(f"Filtro {status}.", "info")
    return redirect(url_for("admin_bp.filters_page"))


@admin_bp.route("/delete_filter/<int:filter_id>", methods=["POST"])
@admin_required
def delete_filter(filter_id):
    # También chequeamos si es admin => skip_revocation
    admin_username = current_app.config["ADMIN_USER"]
    is_admin = (session.get("username") == admin_username)

    delete_filter_service(filter_id, skip_revocation=is_admin)
    flash("Filtro eliminado.", "danger")
    return redirect(url_for("admin_bp.filters_page"))


@admin_bp.route("/search_filters_ajax", methods=["GET"])
@admin_required
def search_filters_ajax():
    query = request.args.get("query", "").strip().lower()
    filters_q = FilterModel.query
    if query:
        filters_q = filters_q.filter(
            (FilterModel.sender.ilike(f"%{query}%"))
            | (FilterModel.keyword.ilike(f"%{query}%"))
            | (FilterModel.description.ilike(f"%{query}%"))
        )
    filters_list = filters_q.all()

    data = []
    for f in filters_list:
        data.append({
            "id": f.id,
            "sender": f.sender or "",
            "keyword": f.keyword or "",
            "cut_after_html": f.cut_after_html or "",
            "cut_before_html": f.cut_before_html or "",
            "enabled": f.enabled,
            "description": f.description or ""
        })

    return jsonify({"status": "ok", "filters": data})


@admin_bp.route("/toggle_filter_ajax", methods=["POST"])
@admin_required
def toggle_filter_ajax():
    try:
        data = request.get_json()
        filter_id = data.get("filter_id")
        currently_enabled = data.get("currently_enabled")

        f = FilterModel.query.get_or_404(filter_id)
        f.enabled = not currently_enabled
        db.session.commit()

        filters_list = FilterModel.query.all()
        data_resp = []
        for fil in filters_list:
            data_resp.append({
                "id": fil.id,
                "sender": fil.sender or "",
                "keyword": fil.keyword or "",
                "cut_after_html": fil.cut_after_html or "",
                "cut_before_html": fil.cut_before_html or "",
                "enabled": fil.enabled,
                "description": fil.description or ""
            })
        return jsonify({"status": "ok", "filters": data_resp})

    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400


@admin_bp.route("/delete_filter_ajax", methods=["POST"])
@admin_required
def delete_filter_ajax():
    try:
        data = request.get_json()
        filter_id = data.get("filter_id")

        # Chequeamos admin => skip revocation
        admin_username = current_app.config["ADMIN_USER"]
        is_admin = (session.get("username") == admin_username)

        delete_filter_service(filter_id, skip_revocation=is_admin)

        filters_list = FilterModel.query.all()
        data_resp = []
        for fil in filters_list:
            data_resp.append({
                "id": fil.id,
                "sender": fil.sender or "",
                "keyword": fil.keyword or "",
                "cut_after_html": fil.cut_after_html or "",
                "cut_before_html": fil.cut_before_html or "",
                "enabled": fil.enabled,
                "description": fil.description or ""
            })
        return jsonify({"status": "ok", "filters": data_resp})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

# app/subusers/routes.py

from flask import (
    request, jsonify, render_template, session,
    redirect, url_for, current_app, flash
)
from app.subusers import subuser_bp
from app.extensions import db
from app.models import User, FilterModel, RegexModel, RememberDevice, ServiceModel
from werkzeug.security import generate_password_hash
import re
from app.helpers import increment_global_session_revocation_count
from app.services.email_service import send_otp_email
from datetime import datetime, timedelta
from functools import wraps
from app.models.user import AllowedEmail
from sqlalchemy.exc import IntegrityError
from sqlalchemy import or_
# Eliminar la siguiente línea si Flask-Login no se usa
# from flask_login import current_user, login_required

def login_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if 'logged_in' not in session:
            flash('Por favor inicie sesión para acceder a esta página.', 'danger')
            return redirect(url_for('user_auth_bp.login'))
        # Misma validación de session_token que usuarios / admin
        if session.get('is_user'):
            from app.auth.session_guards import ensure_user_session_token_valid
            token_reject = ensure_user_session_token_valid()
            if token_reject is not None:
                return token_reject
        return f(*args, **kwargs)
    return decorated_function

def can_access_subusers():
    """
    Determina si el usuario actual (sesión) está logueado
    y tiene permiso para manejar sub-usuarios.
    """
    if not session.get("logged_in"):
        return False

    admin_username = current_app.config.get("ADMIN_USER", "admin")
    # El admin puede manipular cualquier sub-usuario
    if session.get("username") == admin_username:
        return True

    # Caso usuario normal con can_create_subusers
    if session.get("is_user"):
        parent_id = session.get("user_id")
        parent_user = User.query.get(parent_id)
        if parent_user and parent_user.parent_id is None and parent_user.can_create_subusers:
            return True

    return False


def _principal_can_manage_saved_emails(user):
    """Borrar masivamente (soporte) también abre búsqueda y eliminación de sus correos."""
    return bool(user and not user.parent_id and user.can_bulk_delete_emails)


def _codigos_item_title(item, fallback):
    text = (getattr(item, "description", None) or "").strip()
    if text:
        return text
    extra = (getattr(item, "pattern", None) or getattr(item, "keyword", None) or getattr(item, "sender", None) or "").strip()
    return extra or fallback


def _subuser_parent_or_error(sub_user):
    if not sub_user or not sub_user.parent_id:
        return None, (jsonify({"status": "error", "message": "No es un sub-usuario."}), 400)
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    if session.get("username") == admin_username:
        parent = User.query.get(sub_user.parent_id)
        if not parent:
            return None, (jsonify({"status": "error", "message": "No se encontró el usuario padre."}), 404)
        return parent, None
    parent_id = session.get("user_id")
    if sub_user.parent_id != parent_id:
        return None, (jsonify({"status": "error", "message": "No existe o no te pertenece"}), 403)
    parent = User.query.get(parent_id)
    if not parent:
        return None, (jsonify({"status": "error", "message": "No se encontró el usuario padre."}), 404)
    return parent, None


@subuser_bp.route("/manage_subusers")
def manage_subusers():
    """
    Renderiza la plantilla principal de administración
    de sub-usuarios (creación, toggle, eliminación, etc.).
    """
    if not can_access_subusers():
        current = User.query.get(session.get("user_id")) if session.get("user_id") else None
        if current and current.parent_id is not None:
            return redirect(url_for("main_bp.home"))
        flash("No autorizado", "danger")
        return redirect(url_for("user_auth_bp.login"))
    
    # Obtener usuario actual
    current_user = None
    username = session.get('username')
    user_id = session.get('user_id')
    
    if username:
        current_user = User.query.filter_by(username=username).first()
    elif user_id:
        current_user = User.query.get(user_id)

    parent_has_store_role = bool(
        current_user
        and not current_user.parent_id
        and isinstance(current_user.user_prices, dict)
        and current_user.user_prices.get('tipo_precio') in ['USD', 'COP']
    )
    parent_saved_emails = []
    if current_user and not current_user.parent_id:
        parent_saved_emails = [
            ae.email
            for ae in current_user.allowed_email_entries.order_by(AllowedEmail.email.asc()).all()
            if ae.email
        ]

    return render_template(
        "manage_subusers.html",
        current_user=current_user,
        parent_has_store_role=parent_has_store_role,
        parent_saved_emails=parent_saved_emails,
    )


@subuser_bp.route("/list_subusers_ajax", methods=["GET"])
def list_subusers_ajax():
    """
    Devuelve en JSON la lista de sub-usuarios del parent actual
    (o todos, si eres admin), con posibilidad de filtrar por ?query=.
    # Quitamos la parte de correos de aquí
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    admin_username = current_app.config.get("ADMIN_USER", "admin")
    current_username = session.get("username")

    query_str = request.args.get("query", "").strip().lower()
    parent_id_from_request = request.args.get("parent_id", type=int) 

    # Volvemos a la lógica original de obtención de subusuarios
    sub_q = None
    parent_id_context = None # Para la función auxiliar _get_subusers_data si se usa

    if current_username == admin_username:
        if parent_id_from_request:
            parent_user = User.query.get(parent_id_from_request)
            if not parent_user:
                 return jsonify({"status": "error", "message": f"Usuario padre con ID {parent_id_from_request} no encontrado."}), 404
            sub_q = User.query.filter_by(parent_id=parent_user.id)
            parent_id_context = parent_user.id
        else:
            # Admin sin especificar parent_id lista TODOS los sub-usuarios
            sub_q = User.query.filter(User.parent_id.isnot(None))
            # No hay parent_id_context aquí
    else:
        # Usuario normal
        real_parent_id = session.get("user_id")
        if parent_id_from_request and parent_id_from_request != real_parent_id:
            return jsonify({"status":"error","message":"No tienes permiso para ver subusuarios de otro padre."}), 403
        
        parent_user = User.query.get(real_parent_id)
        if not parent_user:
            session.clear()
            return jsonify({"status":"error","message":"Error de sesión, usuario padre no encontrado."}), 500
        
        sub_q = User.query.filter_by(parent_id=parent_user.id)
        parent_id_context = parent_user.id

    if query_str and sub_q is not None: # Asegurarse que sub_q está definido
        sub_q = sub_q.filter(User.username.ilike(f"%{query_str}%"))

    # Si sub_q no se inicializó (ej: admin sin parent_id), devolver lista vacía o error
    if sub_q is None:
        # Podríamos decidir devolver error o lista vacía si el admin no especifica padre
        # Por consistencia con el código anterior, devolvemos todos los subusers en este caso para admin
        if current_username == admin_username and not parent_id_from_request:
             sub_q = User.query.filter(User.parent_id.isnot(None))
        else:
            # Situación inesperada o usuario normal sin padre (ya manejado)
             return jsonify({
                 "status": "ok",
                 "subusers": [],
                 "pagination": {
                     "page": 1,
                     "per_page": 0,
                     "total": 0,
                     "pages": 1,
                     "has_prev": False,
                     "has_next": False,
                     "prev_num": None,
                     "next_num": None,
                 },
             }), 200

    page = request.args.get("page", 1, type=int)
    per_page_param = (request.args.get("per_page", "all") or "all").strip().lower()
    sub_q = sub_q.order_by(User.username.asc())

    pagination_meta = {
        "page": 1,
        "per_page": 0,
        "total": 0,
        "pages": 1,
        "has_prev": False,
        "has_next": False,
        "prev_num": None,
        "next_num": None,
    }

    if per_page_param == "all":
        subusers = sub_q.all()
        pagination_meta["per_page"] = len(subusers)
        pagination_meta["total"] = len(subusers)
    else:
        try:
            per_page = max(1, int(per_page_param))
        except (TypeError, ValueError):
            per_page = 10
        pagination = sub_q.paginate(page=page, per_page=per_page, error_out=False)
        subusers = pagination.items
        pagination_meta = {
            "page": pagination.page,
            "per_page": pagination.per_page,
            "total": pagination.total,
            "pages": pagination.pages or 1,
            "has_prev": pagination.has_prev,
            "has_next": pagination.has_next,
            "prev_num": pagination.prev_num,
            "next_num": pagination.next_num,
        }

    data = []
    for su in subusers:
        data.append({
            "id": su.id,
            "username": su.username,
            "enabled": su.enabled
        })

    # Ya no devolvemos parent_emails
    return jsonify({"status": "ok", "subusers": data, "pagination": pagination_meta}), 200


@subuser_bp.route("/create_subuser_ajax", methods=["POST"])
def create_subuser_ajax():
    """
    Crea un nuevo sub-usuario (hijo de un usuario principal).
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    data = request.get_json()
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    if not username or not password:
        return jsonify({"status":"error","message":"Faltan datos"}), 400

    existing = User.query.filter_by(username=username).first()
    if existing:
        return jsonify({"status":"error","message":f"El usuario '{username}' ya existe."}), 400

    # --- OBTENER PADRE DESDE LA SESIÓN --- 
    parent_user_id = session.get("user_id")
    if not parent_user_id:
        current_app.logger.error("[CreateSubuser] No se encontró parent_user_id en la sesión.")
        return jsonify({"status": "error", "message": "Error de sesión."}), 500
        
    parent_user = User.query.get(parent_user_id)
    if not parent_user:
        current_app.logger.error(f"[CreateSubuser] No se encontró usuario padre con ID {parent_user_id}.")
        session.clear()
        return jsonify({"status": "error", "message": "Error de sesión."}), 500
    # --- FIN OBTENER PADRE --- 

    # Verificar permiso del padre obtenido
    if not parent_user.can_create_subusers:
         return jsonify({"status":"error","message":"No tienes permiso"}), 403

    # Crear sub-usuario
    hashed_pass = generate_password_hash(password)
    new_subuser = User(
        username=username,
        password=hashed_pass,
        parent_id=parent_user.id, # Usar ID del padre obtenido
        enabled=True,
        can_add_own_emails=False,  # Por defecto desactivado
        can_bulk_delete_emails=False,  # Por defecto desactivado (los sub-usuarios no pueden tener este permiso)
        can_manage_2fa_emails=False  # Por defecto desactivado (los sub-usuarios no pueden tener este permiso)
        # Otros campos por defecto: color, position, can_search_any=False, etc.
    )
    db.session.add(new_subuser)

    # --- INICIO: Asignar Permisos PERMITIDOS del Padre --- 
    parent_allowed_regexes = parent_user.regexes_allowed
    new_subuser.regexes_allowed = list(parent_allowed_regexes)

    parent_allowed_filters = parent_user.filters_allowed
    new_subuser.filters_allowed = list(parent_allowed_filters)
    # --- FIN: Asignar Permisos --- 

    # --- Asignar Servicios --- 
    all_services = ServiceModel.query.all()
    if all_services:
        new_subuser.services_allowed = all_services

    try:
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al crear sub-usuario {username} o asignar permisos: {e}", exc_info=True)
        return jsonify({"status":"error", "message": "Error interno al crear sub-usuario."}), 500

    # Recargar y devolver lista actualizada
    updated_subusers = _get_subusers_data(parent_user.id)
    return jsonify({"status":"ok","subusers":updated_subusers}),200


@subuser_bp.route("/toggle_subuser/<int:subuser_id>", methods=["POST"])
@login_required
def toggle_subuser(subuser_id):
    """
    Alternar el estado enabled/disabled de un sub-usuario.
    """
    subuser = User.query.get_or_404(subuser_id)
    
    # Verificar que el usuario actual es el padre del sub-usuario
    if subuser.parent_id != session.get("user_id"):
        flash("No tienes permiso para modificar este sub-usuario.", "danger")
        return redirect(url_for("subuser_bp.manage_subusers"))

    # Si el sub-usuario está siendo desactivado, guardar su estado anterior
    if subuser.enabled:
        subuser.was_enabled = True
    else:
        subuser.was_enabled = None  # Limpiar el estado anterior si se está activando

    # Cambiar el estado del sub-usuario
    subuser.enabled = not subuser.enabled
    db.session.commit()

    flash(f"Sub-usuario {subuser.username} {'habilitado' if subuser.enabled else 'deshabilitado'}.", "success")
    return redirect(url_for("subuser_bp.manage_subusers"))


@subuser_bp.route("/toggle_subuser_ajax", methods=["POST"])
def toggle_subuser_ajax():
    """
    Activa/Desactiva un sub-usuario específico.
    Retorna la lista actualizada de sub-usuarios del mismo padre.
    Usa un solo commit.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    sub_id = data.get("sub_id")
    currently_enabled = data.get("currently_enabled", True)

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    parent_id_of_sub = sub_user.parent_id # Guardar el ID del padre
    parent_user = None
    if current_username != admin_username:
        parent_id_session = session.get("user_id")
        if parent_id_of_sub != parent_id_session:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403
        parent_user = User.query.get(parent_id_session)
    
    # Validar si el padre está habilitado (si no es admin)
    if parent_user and not parent_user.enabled:
         return jsonify({"status":"error","message":"El usuario padre está desactivado."}),403

    try:
        new_status = not currently_enabled
        sub_user.enabled = new_status
        # Si se deshabilita => limpiar sesión/token
        if not new_status:
            RememberDevice.query.filter_by(user_id=sub_user.id).delete()
            sub_user.user_session_rev_count += 1
        
        # Commit único
        db.session.commit()

        # Recargar la lista usando función auxiliar
        # Necesitamos el ID del padre para la función auxiliar
        if not parent_id_of_sub:
             current_app.logger.error(f"Sub-usuario {sub_id} no tiene parent_id!")
             # Decide cómo manejar esto, quizás devolver lista vacía o error
             updated_subusers = [] 
        else:
             updated_subusers = _get_subusers_data(parent_id_of_sub)
             
        return jsonify({"status":"ok","subusers":updated_subusers}),200

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al hacer toggle a sub-user {sub_id}: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error interno al cambiar estado."}), 500


@subuser_bp.route("/delete_subuser_ajax", methods=["POST"])
def delete_subuser_ajax():
    """
    Elimina un sub-usuario por su ID.
    Retorna la lista actualizada de sub-usuarios del mismo padre.
    Usa un solo commit.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    sub_id = data.get("subuser_id")

    if sub_id is None:
         return jsonify({"status": "error", "message": "Falta el ID del sub-usuario."}), 400

    sub_user = User.query.get_or_404(sub_id)
    parent_id_of_sub = sub_user.parent_id # Guardar ID del padre ANTES de borrar

    if not parent_id_of_sub:
        # No debería pasar si la lógica de creación es correcta, pero por seguridad
        return jsonify({"status":"error","message":"El usuario no es un sub-usuario válido."}), 400

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        parent_id_session = session.get("user_id")
        if parent_id_of_sub != parent_id_session:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403

    try:
        from app.services.user_deletion_cleanup import prepare_users_for_deletion

        prepare_users_for_deletion(current_app._get_current_object(), sub_user.id)
        # Eliminar el sub-usuario
        # Nota: RememberDevice se elimina automáticamente por CASCADE (ondelete='CASCADE')
        # CASCADE también eliminará automáticamente:
        # - AllowedEmail (ondelete='CASCADE')
        # - Relaciones M2M (user_regex, user_filter, user_service, etc.)
        # - ChatSession, ChatMessage (ondelete='CASCADE')
        # - TriggerLog (ondelete='CASCADE')
        # - Y todas las demás relaciones con CASCADE
        db.session.delete(sub_user)
        
        # 3. Commit único
        db.session.commit()

        # Recargar la lista de sub-usuarios usando función auxiliar
        updated_subusers = _get_subusers_data(parent_id_of_sub)
        return jsonify({"status":"ok","subusers":updated_subusers}),200
    
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar sub-user {sub_id}: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error interno al eliminar sub-usuario."}), 500


@subuser_bp.route("/edit/<int:sub_id>", methods=["GET"])
def edit_subuser(sub_id):
    """
    Muestra la plantilla "edit_subuser.html" para administrar
    un sub-usuario (cambiar pass, correos...).
    Ahora obtiene los correos permitidos del sub-usuario y los del padre.
    """
    if not can_access_subusers():
        flash("No autorizado", "danger")
        return redirect(url_for("user_auth_bp.login"))
    _ensure_can_use_telegram_bot_column()

    sub_user = User.query.get_or_404(sub_id)

    # --- Validación de Pertenencia y obtención del Padre --- 
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    parent_user = None # Inicializar parent_user

    if not sub_user.parent_id:
         flash("Este usuario no parece ser un sub-usuario válido.", "danger")
         return redirect(url_for("subuser_bp.manage_subusers")) # O a donde corresponda

    if current_username != admin_username:
        parent_id_session = session.get("user_id")
        if sub_user.parent_id != parent_id_session:
            flash("No tienes permiso para editar este sub-usuario.", "danger")
            return redirect(url_for("subuser_bp.manage_subusers"))
        # Obtener el padre desde la sesión si es usuario normal
        parent_user = User.query.get(parent_id_session)
        if not parent_user:
            session.clear()
            flash("Error de sesión, usuario padre no encontrado.", "danger")
            return redirect(url_for("user_auth_bp.login"))
    else:
        # Si es admin, obtener el padre directamente del sub-usuario
        parent_user = User.query.get(sub_user.parent_id)
        if not parent_user:
            # Esto sería un error de datos inconsistentes
            flash(f"Error: El padre (ID: {sub_user.parent_id}) de este sub-usuario no existe.", "danger")
            return redirect(url_for("subuser_bp.manage_subusers")) # O a vista admin
    # --- Fin Validación y obtención del Padre --- 

    # Obtener correos asignados al sub-usuario (lista de strings)
    assigned_emails_entries = sub_user.allowed_email_entries.order_by(AllowedEmail.email.asc()).all()
    assigned_emails = [ae.email for ae in assigned_emails_entries]

    # Obtener correos permitidos para el padre (lista de strings)
    # parent_user ya está definido y validado arriba
    parent_allowed_emails_entries = parent_user.allowed_email_entries.order_by(AllowedEmail.email.asc()).all()
    parent_allowed_emails = [ae.email for ae in parent_allowed_emails_entries]

    # Mantener el texto multilinea original por si aún se usa en algún sitio de la plantilla antigua
    allowed_emails_text = "\n".join(assigned_emails) 

    # --- Herramientas públicas habilitadas del padre y del sub-usuario ---
    from app.store.models import ToolInfo, HtmlInfo, YouTubeListing, ApiInfo
    parent_tools = ToolInfo.query.filter(
        ToolInfo.enabled == True,
        ToolInfo.usuarios_vinculados.any(id=parent_user.id)
    ).all()
    subuser_tools = ToolInfo.query.filter(
        ToolInfo.enabled == True,
        ToolInfo.usuarios_vinculados.any(id=sub_user.id)
    ).all()
    # --- HTML públicos habilitados del padre y del sub-usuario ---
    parent_htmls = HtmlInfo.query.filter(
        HtmlInfo.enabled == True,
        HtmlInfo.users.any(id=parent_user.id)
    ).all()
    subuser_htmls = HtmlInfo.query.filter(
        HtmlInfo.enabled == True,
        HtmlInfo.users.any(id=sub_user.id)
    ).all()
    # --- Videos de Producción habilitados del padre y del sub-usuario ---
    parent_youtube_listings = YouTubeListing.query.filter(
        YouTubeListing.enabled == True,
        YouTubeListing.users.any(id=parent_user.id)
    ).all()
    subuser_youtube_listings = YouTubeListing.query.filter(
        YouTubeListing.enabled == True,
        YouTubeListing.users.any(id=sub_user.id)
    ).all()
    # --- APIs públicas habilitadas del padre y del sub-usuario ---
    parent_apis = ApiInfo.query.filter(
        ApiInfo.enabled == True,
        ApiInfo.users.any(id=parent_user.id)
    ).all()
    subuser_apis = ApiInfo.query.filter(
        ApiInfo.enabled == True,
        ApiInfo.users.any(id=sub_user.id)
    ).all()

    from app.store.telegram_bot_service import user_telegram_chat_active

    return render_template("edit_subuser.html", 
                           sub_user=sub_user, 
                           assigned_emails=assigned_emails, # Lista de correos asignados al sub_user
                           parent_allowed_emails=parent_allowed_emails, # Lista de correos permitidos del padre
                           allowed_emails_text=allowed_emails_text, # Mantener por compatibilidad temporal
                           parent_tools=parent_tools,
                           subuser_tools=subuser_tools,
                           parent_htmls=parent_htmls,
                           subuser_htmls=subuser_htmls,
                           parent_youtube_listings=parent_youtube_listings,
                           subuser_youtube_listings=subuser_youtube_listings,
                           parent_apis=parent_apis,
                           subuser_apis=subuser_apis,
                           parent_has_store_role=(parent_user.user_prices and isinstance(parent_user.user_prices, dict) and parent_user.user_prices.get('tipo_precio') in ['USD', 'COP']),
                           parent_can_manage_subusers=parent_user.can_manage_subusers,
                           parent_has_telegram_id=user_telegram_chat_active(parent_user),
                           )


@subuser_bp.route("/update_subuser_password", methods=["POST"])
def update_subuser_password():
    """
    Actualiza la contraseña de un sub-usuario.
    """
    if not can_access_subusers():
        flash("No autorizado", "danger")
        return redirect(url_for("user_auth_bp.login"))

    sub_id = request.form.get("sub_id")
    new_pass = request.form.get("new_pass","").strip()

    sub_user = User.query.get_or_404(sub_id)

    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")

    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            flash("No existe o no te pertenece", "danger")
            return redirect(url_for("subuser_bp.manage_subusers"))

    if not new_pass:
        flash("Contraseña vacía", "danger")
        return redirect(url_for("subuser_bp.edit_subuser", sub_id=sub_user.id))

    hashed_pass = generate_password_hash(new_pass)
    sub_user.password = hashed_pass
    db.session.commit()

    flash("Contraseña de sub-usuario actualizada correctamente.", "success")
    return redirect(url_for("subuser_bp.edit_subuser", sub_id=sub_user.id))


# ================== Manejo de Correos Sub-usuario ==================
@subuser_bp.route("/search_subuser_emails_ajax", methods=["POST"])
def search_subuser_emails_ajax():
    """
    Busca correos dentro de AllowedEmail de un sub-usuario,
    aceptando múltiples términos de búsqueda separados.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    sub_id = data.get("sub_id")
    search_text = data.get("search_text", "").strip()

    if sub_id is None:
        return jsonify({"status":"error","message":"Falta sub_id."}), 400

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403

    # Procesar texto de búsqueda
    from app.utils.allowed_email import search_terms_ignoring_2fa
    search_terms = search_terms_ignoring_2fa(search_text)

    if not search_terms:
        # Devolver vacío si no hay términos
        email_query = sub_user.allowed_email_entries.filter(db.false()).order_by(AllowedEmail.email.asc()) 
    else:
        # Construir condición OR con ILIKE
        conditions = []
        for term in search_terms:
            conditions.append(AllowedEmail.email.ilike(f"%{term}%"))
        # Aplicar filtro OR
        email_query = sub_user.allowed_email_entries.filter(or_(*conditions)).order_by(AllowedEmail.email.asc())
        
    found_emails = [ae.email for ae in email_query.all()]
    
    return jsonify({"status": "ok", "emails": found_emails})


@subuser_bp.route("/delete_subuser_email_ajax", methods=["POST"])
def delete_subuser_email_ajax():
    """
    Elimina 1 correo específico de AllowedEmail de un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    sub_id = data.get("sub_id")
    email_to_remove = data.get("email", "").strip().lower()

    if not sub_id or not email_to_remove:
        return jsonify({"status":"error","message":"Faltan datos (sub_id o email)."}), 400

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403

    from app.utils.allowed_email import delete_allowed_email_rows
    deleted_count = delete_allowed_email_rows([email_to_remove], user_ids=[sub_user.id])
    
    try:
        db.session.commit()
        if deleted_count > 0:
             return jsonify({"status":"ok"})
        else:
             return jsonify({"status":"error","message":"Correo no encontrado."}) # O status ok?
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar correo '{email_to_remove}' para sub-user {sub_id}: {e}")
        return jsonify({"status":"error","message":"Error al eliminar correo."}), 500


@subuser_bp.route("/delete_many_subuser_emails_ajax", methods=["POST"])
def delete_many_subuser_emails_ajax():
    """
    Elimina varios correos a la vez de AllowedEmail de un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    sub_id = data.get("sub_id")
    emails_array = data.get("emails", [])

    if not sub_id or not emails_array:
        return jsonify({"status":"error","message":"Faltan datos (sub_id o emails)."}), 400

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403

    # Normalizar emails
    normalized_emails = [e.strip().lower() for e in emails_array if isinstance(e, str) and e.strip()]
    if not normalized_emails:
        return jsonify({"status":"ok", "message":"No emails validos para eliminar."})
        
    from app.utils.allowed_email import delete_allowed_email_rows
    deleted_count = delete_allowed_email_rows(normalized_emails, user_ids=[sub_user.id])
    
    try:
        db.session.commit()

        return jsonify({"status":"ok"})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar multiples correos para sub-user {sub_id}: {e}")
        return jsonify({"status":"error","message":"Error al eliminar correos."}), 500


@subuser_bp.route("/save_allowed_emails/<int:sub_id>", methods=["POST"])
def save_allowed_emails(sub_id):
    """
    Guarda los correos permitidos para un sub-usuario en la tabla AllowedEmail.
    (La lógica de herencia/limitación por el padre ya no aplica directamente aquí,
     se asume que los correos proporcionados son los que debe tener el sub-usuario).
    """
    if not can_access_subusers():
        flash("No autorizado", "danger")
        return redirect(url_for("user_auth_bp.login"))

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    parent_user = None
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            flash("No existe o no te pertenece", "danger")
            return redirect(url_for("subuser_bp.manage_subusers"))
        parent_user = User.query.get(parent_id)
    
    raw_text = request.form.get("allowed_emails_text", "").strip() # Asume que el textarea se llama así
    
    # Limpiar correos existentes para este sub-usuario
    AllowedEmail.query.filter_by(user_id=sub_user.id).delete()
    
    lines = [x.strip().lower() for x in re.split(r"[,\n\r\s]+", raw_text) if x.strip()]
    unique_emails = sorted(list(set(lines)))
    
    # --- INICIO: Validar contra correos del padre (si no es admin) ---
    final_emails_to_save = []
    filtered_out_count = 0
    if parent_user: # parent_user se obtiene si current_user != admin_username
        parent_allowed_set = {ae.email for ae in parent_user.allowed_email_entries.all()}
        for email in unique_emails:
            if email in parent_allowed_set:
                final_emails_to_save.append(email)
            else:
                filtered_out_count += 1

    else: # Es el admin, no filtramos
        final_emails_to_save = unique_emails

    # --- FIN: Validar contra correos del padre --- 
            
    new_email_objects = []
    # Usar final_emails_to_save en lugar de unique_emails
    for email in final_emails_to_save:
        if email:
            new_email_objects.append(AllowedEmail(user_id=sub_user.id, email=email))
    
    if new_email_objects:
        db.session.bulk_save_objects(new_email_objects)
        
    try:
        db.session.commit()
        flash_message = f"Correos permitidos para {sub_user.username} actualizados."
        if filtered_out_count > 0:
            flash_message += f" ({filtered_out_count} correos ignorados por no estar permitidos para el padre)."
            flash(flash_message, "warning") # Usar warning si se filtraron
        else:
            flash(flash_message, "success")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al guardar correos para sub-user {sub_id}: {e}")
        flash("Error al guardar correos.", "danger")
        
    return redirect(url_for("subuser_bp.edit_subuser", sub_id=sub_id))


@subuser_bp.route("/subuser_codigos/<int:sub_id>", methods=["GET", "POST"])
def subuser_codigos(sub_id):
    """Regex y filtros del padre que este sub-usuario puede consultar."""
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    sub_user = User.query.get_or_404(sub_id)
    parent, err = _subuser_parent_or_error(sub_user)
    if err:
        return err

    if request.method == "GET":
        from app.services.regex_filter_access import (
            blocked_ids_for_subusers_of,
            ensure_parent_codigos_defaults,
        )

        ensure_parent_codigos_defaults(parent)
        sub_regex_ids = {rx.id for rx in sub_user.regexes_allowed}
        sub_filter_ids = {ft.id for ft in sub_user.filters_allowed}
        default_regex_ids = {rx.id for rx in parent.default_regexes_for_subusers.all()}
        default_filter_ids = {ft.id for ft in parent.default_filters_for_subusers.all()}
        blocked_regex_ids = blocked_ids_for_subusers_of("regex", parent.id)
        blocked_filter_ids = blocked_ids_for_subusers_of("filter", parent.id)
        regexes = []
        for rx in sorted(
            parent.regexes_allowed,
            key=lambda item: (_codigos_item_title(item, "").casefold(), item.id),
        ):
            if rx.id not in default_regex_ids or rx.id in blocked_regex_ids:
                continue
            regexes.append({
                "id": rx.id,
                "title": _codigos_item_title(rx, "Regex " + str(rx.id)),
                "checked": rx.id in sub_regex_ids,
            })
        filters = []
        for ft in sorted(
            parent.filters_allowed,
            key=lambda item: (_codigos_item_title(item, "").casefold(), item.id),
        ):
            if ft.id not in default_filter_ids or ft.id in blocked_filter_ids:
                continue
            filters.append({
                "id": ft.id,
                "title": _codigos_item_title(ft, "Filtro " + str(ft.id)),
                "checked": ft.id in sub_filter_ids,
            })
        return jsonify({
            "status": "ok",
            "subuser_id": sub_user.id,
            "username": sub_user.username,
            "regexes": regexes,
            "filters": filters,
            "consult_2fa": bool(getattr(sub_user, "subuser_consult_2fa", True)),
            "consult_sms": bool(getattr(sub_user, "subuser_consult_sms", True)),
        })

    data = request.get_json(silent=True) or {}
    from app.services.regex_filter_access import (
        blocked_ids_for_subusers_of,
        ensure_parent_codigos_defaults,
    )

    ensure_parent_codigos_defaults(parent)
    default_regex_ids = {rx.id for rx in parent.default_regexes_for_subusers.all()}
    default_filter_ids = {ft.id for ft in parent.default_filters_for_subusers.all()}
    blocked_regex_ids = blocked_ids_for_subusers_of("regex", parent.id)
    blocked_filter_ids = blocked_ids_for_subusers_of("filter", parent.id)
    parent_regex = {
        rx.id: rx for rx in parent.regexes_allowed
        if rx.id in default_regex_ids and rx.id not in blocked_regex_ids
    }
    parent_filter = {
        ft.id: ft for ft in parent.filters_allowed
        if ft.id in default_filter_ids and ft.id not in blocked_filter_ids
    }

    def _chosen(raw_ids, allowed_map):
        picked = []
        seen = set()
        for raw in raw_ids or []:
            try:
                item_id = int(raw)
            except (TypeError, ValueError):
                continue
            if item_id in seen:
                continue
            obj = allowed_map.get(item_id)
            if not obj:
                continue
            seen.add(item_id)
            picked.append(obj)
        return picked

    sub_user.regexes_allowed = _chosen(data.get("regex_ids"), parent_regex)
    sub_user.filters_allowed = _chosen(data.get("filter_ids"), parent_filter)
    if "consult_2fa" in data:
        sub_user.subuser_consult_2fa = bool(data.get("consult_2fa"))
    if "consult_sms" in data:
        sub_user.subuser_consult_sms = bool(data.get("consult_sms"))
    try:
        db.session.commit()
    except Exception as exc:
        db.session.rollback()
        current_app.logger.error("Error guardando códigos de sub-usuario %s: %s", sub_id, exc, exc_info=True)
        return jsonify({"status": "error", "message": "No se pudo guardar."}), 500
    return jsonify({"status": "ok"})


# ========================= Manejo Global de Regex / Filtros sub-usuario =========================
@subuser_bp.route("/list_subusers_regex_global", methods=["GET"])
def list_subusers_regex_global():
    """
    Retorna TODOS los Regex globales, indicando para el modal:
    - locked: si el padre NO tiene permiso para este regex.
    - enabled: si el regex está en la lista default_regexes_for_subusers del padre
      (es decir, si estaba marcado la última vez que se guardó el modal).
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    parent_id = request.args.get("parent_id", type=int)
    if not parent_id:
        return jsonify({"status":"error","message":"Falta parent_id"}),400

    # Usar .get() en lugar de .get_or_404() para manejar el error como JSON
    parent_user = User.query.options(
        db.selectinload(User.regexes_allowed)
    ).get(parent_id)

    # Comprobar si el usuario padre existe
    if parent_user is None:
        return jsonify({"status": "error", "message": f"Usuario padre con ID {parent_id} no encontrado."}), 404

    # Validación de permisos...
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        if parent_user.id != session.get("user_id"):
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),404

    from app.models.filters import RegexModel
    from app.services.regex_filter_access import blocked_ids, subusers_email_lock

    all_regexes = RegexModel.query.order_by(RegexModel.pattern.asc()).all()
    parent_allowed_ids = {rx.id for rx in parent_user.regexes_allowed}
    subuser_default_ids = {rx.id for rx in parent_user.default_regexes_for_subusers.all()}
    template_blocked = blocked_ids("regex", "subusers", parent_user.id)
    users_blocked = blocked_ids("regex", "users", parent_user.id)
    
    # Si el usuario tiene can_create_subusers pero los defaults están vacíos,
    # inicializar automáticamente con todos los regex permitidos
    if parent_user.can_create_subusers and len(subuser_default_ids) == 0 and len(parent_allowed_ids) > 0:
        parent_user.default_regexes_for_subusers = list(parent_user.regexes_allowed)
        db.session.commit()
        # Recargar los defaults después del commit
        subuser_default_ids = {rx.id for rx in parent_user.default_regexes_for_subusers.all()}
    
    items = []
    for rx in all_regexes:
        is_locked, lock_reason, lock_message = subusers_email_lock(
            rx.id, parent_allowed_ids, users_blocked, template_blocked
        )
        items.append({
            "id": rx.id,
            "pattern": rx.pattern,
            "description": rx.description or "",
            "enabled": rx.id in subuser_default_ids,
            "locked": is_locked,
            "lock_reason": lock_reason,
            "lock_message": lock_message,
        })
    return jsonify({"status":"ok","items":items})


@subuser_bp.route("/save_subusers_regex_global", methods=["POST"])
def save_subusers_regex_global():
    """
    Guarda la configuración "global" de Regex POR DEFECTO para los 
    futuros sub-usuarios del parent_id especificado (y para poblar el modal).
    Utiliza la nueva relación parent_user.default_regexes_for_subusers.
    NOTA: NO modifica los permisos activos (regexes_allowed) de los sub-usuarios.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    parent_id = data.get("parent_id")
    modal_selected_ids = data.get("allowed_ids", []) # IDs seleccionados en el modal

    if not parent_id:
         return jsonify({"status":"error","message":"Falta parent_id."}), 400
         
    # Solo necesitamos cargar regexes_allowed del padre para validación
    parent_user = User.query.options(db.selectinload(User.regexes_allowed)).get_or_404(parent_id)
    if not parent_user:
        return jsonify({"status":"error","message":f"Usuario padre {parent_id} no encontrado."}), 404

    # Validación de permisos...
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        if parent_user.id != session.get("user_id"):
            return jsonify({"status":"error","message":"No tienes permiso para modificar la configuración de este usuario."}),403

    from app.models.filters import RegexModel
    
    try:
        modal_selected_ids_int = {int(id_) for id_ in modal_selected_ids}
    except ValueError:
         return jsonify({"status":"error","message":"Formato de ID inválido en los datos enviados."}), 400

    parent_allowed_regex_ids = {rx.id for rx in parent_user.regexes_allowed}
    from app.services.regex_filter_access import drop_blocked_new_ids

    current_default_ids = {rx.id for rx in parent_user.default_regexes_for_subusers.all()}
    # Calcular los IDs que se guardarán como default: Intersección modal + padre
    final_default_ids = drop_blocked_new_ids(
        "regex",
        "subusers",
        parent_user.id,
        modal_selected_ids_int.intersection(parent_allowed_regex_ids),
        current_default_ids,
    )

    # Obtener los objetos RegexModel correspondientes a los IDs finales para default
    final_regex_to_set_as_default = RegexModel.query.filter(RegexModel.id.in_(final_default_ids)).all()

    try:
        # 1. Actualizar SOLAMENTE la lista de DEFAULTS del padre
        parent_user.default_regexes_for_subusers = list(final_regex_to_set_as_default)

        # 2. Los _allowed de los sub-usuarios NO se tocan aquí.

        # 3. Commit único para los cambios en los defaults del padre
        db.session.commit()
        return jsonify({"status":"ok"})

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error guardando config default regex para padre {parent_id}: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error interno al guardar la configuración default."}), 500


@subuser_bp.route("/list_subusers_filters_global", methods=["GET"])
def list_subusers_filters_global():
    """
    Retorna TODOS los Filtros globales, indicando para el modal:
    - locked: si el padre NO tiene permiso para este filtro.
    - enabled: si el filtro está en la lista default_filters_for_subusers del padre 
      (es decir, si estaba marcado la última vez que se guardó el modal).
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    parent_id = request.args.get("parent_id", type=int)
    if not parent_id:
        return jsonify({"status":"error","message":"Falta parent_id"}),400

    # Usar .get() en lugar de .get_or_404() para manejar el error como JSON
    parent_user = User.query.options(
        db.selectinload(User.filters_allowed)
    ).get(parent_id)

    # Comprobar si el usuario padre existe
    if parent_user is None:
        return jsonify({"status": "error", "message": f"Usuario padre con ID {parent_id} no encontrado."}), 404
    
    # Validación de permisos...
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        if parent_user.id != session.get("user_id"):
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),404

    from app.models.filters import FilterModel
    from app.services.regex_filter_access import blocked_ids, subusers_email_lock

    all_filters = FilterModel.query.order_by(FilterModel.id.asc()).all()
    parent_allowed_ids = {f.id for f in parent_user.filters_allowed}
    subuser_default_ids = {f.id for f in parent_user.default_filters_for_subusers.all()}
    template_blocked = blocked_ids("filter", "subusers", parent_user.id)
    users_blocked = blocked_ids("filter", "users", parent_user.id)
    
    # Si el usuario tiene can_create_subusers pero los defaults están vacíos,
    # inicializar automáticamente con todos los filtros permitidos
    if parent_user.can_create_subusers and len(subuser_default_ids) == 0 and len(parent_allowed_ids) > 0:
        parent_user.default_filters_for_subusers = list(parent_user.filters_allowed)
        db.session.commit()
        # Recargar los defaults después del commit
        subuser_default_ids = {f.id for f in parent_user.default_filters_for_subusers.all()}
    
    items = []
    for ft in all_filters:
        is_locked, lock_reason, lock_message = subusers_email_lock(
            ft.id, parent_allowed_ids, users_blocked, template_blocked
        )
        items.append({
            "id": ft.id,
            "sender": ft.sender or "",
            "keyword": ft.keyword or "",
            "enabled": ft.id in subuser_default_ids,
            "locked": is_locked,
            "lock_reason": lock_reason,
            "lock_message": lock_message,
        })
    return jsonify({"status":"ok","items":items})


@subuser_bp.route("/save_subusers_filters_global", methods=["POST"])
def save_subusers_filters_global():
    """
    Guarda la configuración "global" de Filtros POR DEFECTO para los 
    futuros sub-usuarios del parent_id especificado (y para poblar el modal).
    Utiliza la nueva relación parent_user.default_filters_for_subusers.
    NOTA: NO modifica los permisos activos (filters_allowed) de los sub-usuarios.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    parent_id = data.get("parent_id")
    modal_selected_ids = data.get("allowed_ids", []) # IDs seleccionados en el modal

    if not parent_id:
         return jsonify({"status":"error","message":"Falta parent_id."}), 400
         
    # Solo necesitamos cargar filters_allowed del padre para validación
    parent_user = User.query.options(db.selectinload(User.filters_allowed)).get_or_404(parent_id)
    if not parent_user:
        return jsonify({"status":"error","message":f"Usuario padre {parent_id} no encontrado."}), 404

    # Validación de permisos...
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        if parent_user.id != session.get("user_id"):
            return jsonify({"status":"error","message":"No tienes permiso para modificar la configuración de este usuario."}),403

    from app.models.filters import FilterModel
    
    try:
        modal_selected_ids_int = {int(id_) for id_ in modal_selected_ids}
    except ValueError:
         return jsonify({"status":"error","message":"Formato de ID inválido en los datos enviados."}), 400

    parent_allowed_filter_ids = {ft.id for ft in parent_user.filters_allowed}
    from app.services.regex_filter_access import drop_blocked_new_ids

    current_default_ids = {ft.id for ft in parent_user.default_filters_for_subusers.all()}
    # Calcular los IDs que se guardarán como default: Intersección modal + padre
    final_default_ids = drop_blocked_new_ids(
        "filter",
        "subusers",
        parent_user.id,
        modal_selected_ids_int.intersection(parent_allowed_filter_ids),
        current_default_ids,
    )



    # Obtener los objetos FilterModel correspondientes a los IDs finales para default
    final_filters_to_set_as_default = FilterModel.query.filter(FilterModel.id.in_(final_default_ids)).all()

    try:
        # 1. Actualizar SOLAMENTE la lista de DEFAULTS del padre
        parent_user.default_filters_for_subusers = list(final_filters_to_set_as_default)


        # 2. Los _allowed de los sub-usuarios NO se tocan aquí.

        # 3. Commit único para los cambios en los defaults del padre
        db.session.commit()

        return jsonify({"status":"ok"})

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error guardando config default filtros para padre {parent_id}: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error interno al guardar la configuración default."}), 500


@subuser_bp.route("/add_allowed_emails_ajax", methods=["POST"])
def add_allowed_emails_ajax():
    """
    Añade una lista de nuevos correos permitidos para un sub-usuario.
    Verifica permisos y evita duplicados para ESE sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    data = request.get_json()
    sub_id = data.get("sub_id")
    emails_to_add = data.get("emails", [])

    if not sub_id or not emails_to_add:
        return jsonify({"status":"error","message":"Faltan datos (sub_id o emails)."}), 400

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    parent_user = None
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403
        parent_user = User.query.get(parent_id) # Necesario para posible validación cruzada
        
    # Normalizar y obtener únicos de la entrada
    normalized_new_emails = list(set(
        e.strip().lower() 
        for e in emails_to_add if isinstance(e, str) and e.strip()
    ))
    
    if not normalized_new_emails:
        return jsonify({"status":"ok", "added_count": 0, "message":"No emails válidos para añadir."})

    # --- INICIO: Validar contra correos del padre (si no es admin) ---
    if parent_user: # parent_user se obtuvo si no es admin
        parent_allowed_set = {ae.email for ae in parent_user.allowed_email_entries.all()}
        original_count = len(normalized_new_emails)
        normalized_new_emails = [e for e in normalized_new_emails if e in parent_allowed_set]
        filtered_out_count = original_count - len(normalized_new_emails)
        # Si después de filtrar no queda ninguno, devolver el mensaje solicitado
        if not normalized_new_emails:
            # Mensaje de error específico para esta condición
            custom_message = "No tienes permiso para añadir estos correos (no están permitidos en tu cuenta principal)."
            return jsonify({"status":"error", "message": custom_message, "added_count": 0}), 400
    # --- FIN: Validar contra correos del padre --- 

    # Obtener los emails que YA existen para este SUB-USUARIO
    # (Se hace después de filtrar por padre para no consultar emails innecesarios)
    existing_emails = {ae.email for ae in sub_user.allowed_email_entries.filter(AllowedEmail.email.in_(normalized_new_emails)).all()}
    
    new_email_objects = []
    actually_added_count = 0
    for email in normalized_new_emails:
        if email not in existing_emails:
            new_email_objects.append(AllowedEmail(user_id=sub_id, email=email))
            actually_added_count += 1
        else:
            pass
    if not new_email_objects:
        return jsonify({"status":"ok", "added_count": 0, "message":"Todos los correos proporcionados ya existían para este sub-usuario."})

    # Añadir los realmente nuevos
    db.session.bulk_save_objects(new_email_objects)
    
    try:
        db.session.commit()
        # Incluir información sobre filtrados si aplica
        response_data = {"status":"ok", "added_count": actually_added_count}
        if 'filtered_out_count' in locals() and filtered_out_count > 0:
            response_data["message"] = f"{filtered_out_count} correos ignorados (no permitidos por el padre)."
        return jsonify(response_data)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error en bulk insert para añadir correos a sub-user {sub_id}: {e}")
        return jsonify({"status":"error","message":"Error al guardar los nuevos correos."}), 500

@subuser_bp.route("/list_subuser_emails_paginated", methods=["GET"])
def list_subuser_emails_paginated():
    """
    Devuelve una lista paginada de correos permitidos para un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403
        
    sub_id = request.args.get("sub_id", type=int)
    page = request.args.get("page", 1, type=int)
    per_page = request.args.get("per_page", 30, type=int)

    if not sub_id:
        return jsonify({"status":"error","message":"Falta sub_id."}), 400

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403
            
    # Validar per_page, si se pide "Todos", usar un número muy grande
    if per_page == -1: # Usamos -1 para indicar "Todos"
        per_page = sub_user.allowed_email_entries.count() + 1
        if per_page == 1: per_page = 10

    # Consulta paginada
    pagination = sub_user.allowed_email_entries.order_by(AllowedEmail.email.asc()).paginate(
        page=page, per_page=per_page, error_out=False
    )

    emails_data = [ae.email for ae in pagination.items]
    
    return jsonify({
        "status": "ok",
        "emails": emails_data,
        "pagination": {
            "page": pagination.page,
            "per_page": pagination.per_page if per_page > 0 else -1,
            "total_pages": pagination.pages,
            "total_items": pagination.total,
            "has_prev": pagination.has_prev,
            "has_next": pagination.has_next
        }
    })

@subuser_bp.route("/delete_all_allowed_emails_ajax", methods=["POST"])
def delete_all_allowed_emails_ajax():
    """
    Elimina TODOS los correos permitidos para un sub-usuario específico.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403
        
    data = request.get_json()
    sub_id = data.get("sub_id")

    if not sub_id:
        return jsonify({"status":"error","message":"Falta sub_id."}), 400

    sub_user = User.query.get_or_404(sub_id)

    # Validar pertenencia si no es admin
    admin_username = current_app.config.get("ADMIN_USER","admin")
    current_username = session.get("username")
    if current_username != admin_username:
        parent_id = session.get("user_id")
        if sub_user.parent_id != parent_id:
            return jsonify({"status":"error","message":"No existe o no te pertenece"}),403
    
    try:
        deleted_count = AllowedEmail.query.filter_by(user_id=sub_id).delete()
        db.session.commit()

        return jsonify({"status":"ok", "deleted_count": deleted_count})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar TODOS los correos para sub-user {sub_id}: {e}")
        return jsonify({"status":"error","message":"Error interno al eliminar todos los correos."}), 500

@subuser_bp.route("/update_subuser_emails_ajax", methods=["POST"])
def update_subuser_emails_ajax():
    """
    Actualiza los correos permitidos para un sub-usuario específico.
    Recibe el subuser_id y una lista de emails seleccionados.
    Reemplaza completamente los correos asignados anteriores por los nuevos.
    Valida que los correos seleccionados estén permitidos para el padre.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    data = request.get_json()
    subuser_id = data.get("subuser_id")
    selected_emails = data.get("selected_emails", []) # Lista de strings de correos

    if subuser_id is None or not isinstance(selected_emails, list):
        return jsonify({"status": "error", "message": "Datos inválidos (subuser_id o selected_emails)."}), 400

    sub_user = User.query.get(subuser_id) # Usar get en lugar de get_or_404 para mensaje personalizado
    if not sub_user:
         return jsonify({"status": "error", "message": "Sub-usuario no encontrado."}), 404

    # --- Validación de Pertenencia y Padre ---
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    current_username = session.get("username")
    parent_user = None

    if not sub_user.parent_id:
         # Esto no debería ocurrir si el sub-usuario se creó correctamente
         current_app.logger.error(f"Sub-usuario {subuser_id} no tiene parent_id.")
         return jsonify({"status":"error", "message":"Error interno: Sub-usuario sin padre."}), 500

    if current_username != admin_username:
        parent_id_session = session.get("user_id")
        if sub_user.parent_id != parent_id_session:
            return jsonify({"status":"error","message":"No tienes permiso para modificar este sub-usuario."}), 403
        parent_user = User.query.get(parent_id_session)
        if not parent_user:
             # El padre debería existir si la sesión es válida, pero comprobamos
             session.clear()
             return jsonify({"status":"error","message":"Error de sesión, usuario padre no encontrado."}), 500
    else:
        # Si es admin, necesitamos obtener el padre del sub-usuario para validar correos
        parent_user = User.query.get(sub_user.parent_id)
        if not parent_user:
             current_app.logger.error(f"Admin intentando modificar correos de sub-usuario {subuser_id} cuyo padre {sub_user.parent_id} no existe.")
             return jsonify({"status":"error","message":"Error interno: Padre del sub-usuario no encontrado."}), 500
    # --- Fin Validación ---
    
    # --- Validación de Correos contra el Padre ---
    # Obtener los correos permitidos para el padre en un Set para eficiencia
    parent_allowed_emails_set = {ae.email for ae in parent_user.allowed_email_entries.all()}
    
    final_emails_to_save = []
    invalid_emails_found = []
    # Normalizar y validar cada correo seleccionado
    normalized_selected_emails = {email.strip().lower() for email in selected_emails if isinstance(email, str) and email.strip()}

    for email in normalized_selected_emails:
        if email in parent_allowed_emails_set:
            final_emails_to_save.append(email)
        else:
            invalid_emails_found.append(email)
    
    if invalid_emails_found:
        # Podríamos devolver un error aquí, o simplemente ignorarlos y guardar los válidos.
        # Por ahora, los ignoramos.
        pass

    # --- Actualización en Base de Datos ---    
    try:
        # 1. Eliminar TODOS los correos previamente asignados a este sub-usuario
        # Usamos delete() directamente para eficiencia, no necesitamos los objetos
        AllowedEmail.query.filter_by(user_id=subuser_id).delete(synchronize_session=False)
        
        # 2. Crear los nuevos objetos AllowedEmail para los correos válidos
        new_email_objects = []
        if final_emails_to_save:
            for email in sorted(list(set(final_emails_to_save))): # Asegurar unicidad y orden
                 new_email_objects.append(AllowedEmail(user_id=subuser_id, email=email))
            
            # 3. Guardar los nuevos objetos en bloque
            db.session.bulk_save_objects(new_email_objects)

        # 4. Commit de la transacción
        db.session.commit()

        return jsonify({"status": "ok", "message": "Correos actualizados correctamente."}), 200

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar correos para sub-usuario {subuser_id}: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al guardar los correos."}), 500

# ================== Añadir Masivamente Correos a Sub-usuarios ==================
@subuser_bp.route("/search_subusers_for_bulk_add_ajax", methods=["GET"])
def search_subusers_for_bulk_add_ajax():
    """
    Busca sub-usuarios del padre actual para añadir correos masivamente.
    Solo devuelve sub-usuarios que pertenecen al usuario actual.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status": "error", "message": "No hay usuario logueado."}), 401
    
    current_user = User.query.get(user_id)
    if not current_user:
        return jsonify({"status": "error", "message": "Usuario no encontrado."}), 404
    
    # Solo usuarios principales pueden usar esta función
    if current_user.parent_id:
        return jsonify({"status": "error", "message": "Los sub-usuarios no pueden usar esta función."}), 403
    
    # Verificar que el usuario tenga correos agregados
    parent_emails_count = current_user.allowed_email_entries.count()
    if parent_emails_count == 0:
        return jsonify({"status": "error", "message": "Debes tener correos agregados para usar esta función."}), 403
    
    query_str = request.args.get("query", "").strip().lower()
    
    # Obtener solo los sub-usuarios del padre actual
    subusers_query = User.query.filter_by(parent_id=current_user.id)
    
    if query_str:
        subusers_query = subusers_query.filter(
            or_(
                User.username.ilike(f"%{query_str}%"),
                User.full_name.ilike(f"%{query_str}%")
            )
        )
    
    subusers = subusers_query.all()
    
    subusers_data = []
    for subuser in subusers:
        subusers_data.append({
            "id": subuser.id,
            "username": subuser.username,
            "full_name": subuser.full_name
        })
    
    return jsonify({
        "status": "ok",
        "subusers": subusers_data
    })

@subuser_bp.route("/get_parent_emails_for_bulk_add_ajax", methods=["GET"])
def get_parent_emails_for_bulk_add_ajax():
    """
    Obtiene los correos del usuario padre actual.
    Solo usuarios principales pueden usar esta función.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status": "error", "message": "No hay usuario logueado."}), 401
    
    current_user = User.query.get(user_id)
    if not current_user:
        return jsonify({"status": "error", "message": "Usuario no encontrado."}), 404
    
    if current_user.parent_id:
        return jsonify({"status": "error", "message": "Los sub-usuarios no pueden usar esta función."}), 403
    
    # Obtener correos del padre
    parent_emails = [ae.email for ae in current_user.allowed_email_entries.order_by(AllowedEmail.email.asc()).all()]
    
    return jsonify({
        "status": "ok",
        "emails": parent_emails
    })

@subuser_bp.route("/bulk_add_emails_to_subusers_ajax", methods=["POST"])
def bulk_add_emails_to_subusers_ajax():
    """
    Añade correos masivamente a múltiples sub-usuarios seleccionados.
    Solo añade correos que el padre tiene agregados.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status": "error", "message": "No hay usuario logueado."}), 401
    
    current_user = User.query.get(user_id)
    if not current_user:
        return jsonify({"status": "error", "message": "Usuario no encontrado."}), 404
    
    if current_user.parent_id:
        return jsonify({"status": "error", "message": "Los sub-usuarios no pueden usar esta función."}), 403
    
    try:
        data = request.get_json()
        subuser_ids = data.get("subuser_ids", [])
        emails = data.get("emails", [])

        if not subuser_ids or not isinstance(subuser_ids, list):
            return jsonify({"status": "error", "message": "Debes seleccionar al menos un sub-usuario."}), 400

        if not emails or not isinstance(emails, list):
            return jsonify({"status": "error", "message": "Debes proporcionar al menos un correo."}), 400

        # Obtener correos permitidos del padre
        parent_allowed_set = {ae.email for ae in current_user.allowed_email_entries.all()}
        
        # Validar que todos los correos estén en los correos del padre
        valid_emails = []
        invalid_emails = []
        for email in emails:
            email_lower = email.lower().strip()
            if not email_lower or '@' not in email_lower:
                continue
            if email_lower in parent_allowed_set:
                valid_emails.append(email_lower)
            else:
                invalid_emails.append(email_lower)

        if not valid_emails:
            return jsonify({"status": "error", "message": "Ninguno de los correos proporcionados está en tu lista de correos permitidos."}), 400

        added_count = 0
        skipped_count = 0
        errors = []

        for subuser_id in subuser_ids:
            subuser = User.query.get(subuser_id)
            if not subuser:
                errors.append(f"Sub-usuario {subuser_id} no encontrado")
                continue

            # Validar que el sub-usuario pertenezca al padre actual
            if subuser.parent_id != current_user.id:
                errors.append(f"Sub-usuario {subuser_id} no te pertenece")
                continue

            # Obtener correos actuales del sub-usuario
            current_emails = set()
            if subuser.allowed_email_entries:
                current_emails = {e.email.lower() for e in subuser.allowed_email_entries}

            # Añadir nuevos correos válidos
            for email in valid_emails:
                if email not in current_emails:
                    try:
                        new_allowed_email = AllowedEmail(user_id=subuser.id, email=email)
                        db.session.add(new_allowed_email)
                        current_emails.add(email)
                        added_count += 1
                    except IntegrityError:
                        db.session.rollback()
                        skipped_count += 1
                else:
                    skipped_count += 1

        db.session.commit()

        message = f"Correos añadidos correctamente a {len(subuser_ids)} sub-usuario(s)."
        if invalid_emails:
            message += f" {len(invalid_emails)} correo(s) omitido(s) porque no están en tu lista de correos permitidos."

        return jsonify({
            "status": "ok",
            "message": message,
            "added_count": added_count,
            "skipped_count": skipped_count,
            "invalid_emails_count": len(invalid_emails),
            "errors": errors if errors else None
        })

    except IntegrityError as e:
        db.session.rollback()
        current_app.logger.error(f"Error de integridad al añadir correos masivamente a sub-usuarios: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error de integridad al añadir correos (posible duplicado)."}), 409
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error en bulk_add_emails_to_subusers_ajax: {e}", exc_info=True)
        return jsonify({"status": "error", "message": f"Error interno del servidor: {str(e)}"}), 500

# ================== Manejo de Correos del Usuario Principal ==================
@subuser_bp.route("/list_current_user_emails_paginated", methods=["GET"])
def list_current_user_emails_paginated():
    """
    Devuelve una lista paginada de correos permitidos para el usuario actual (principal).
    Solo usuarios principales (no sub-usuarios) pueden usar esta función.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403
    
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    # Verificar que el usuario sea principal (no sub-usuario)
    current_user = User.query.get(user_id)
    if not current_user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if current_user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden gestionar sus propios correos."}), 403
    
    if not _principal_can_manage_saved_emails(current_user):
        return jsonify({"status":"error","message":"No tienes permiso para gestionar tus correos."}), 403
    
    user = current_user
    
    page = request.args.get("page", 1, type=int)
    per_page = request.args.get("per_page", 20, type=int)

    # Validar per_page, si se pide "Todos", usar un número muy grande
    if per_page == -1:
        per_page = user.allowed_email_entries.count() + 1
        if per_page == 1: per_page = 10

    # Consulta paginada
    pagination = user.allowed_email_entries.order_by(AllowedEmail.email.asc()).paginate(
        page=page, per_page=per_page, error_out=False
    )

    emails_data = [ae.email for ae in pagination.items]
    
    return jsonify({
        "status": "ok",
        "emails": emails_data,
        "pagination": {
            "page": pagination.page,
            "per_page": pagination.per_page if per_page > 0 else -1,
            "total_pages": pagination.pages,
            "total_items": pagination.total,
            "has_prev": pagination.has_prev,
            "has_next": pagination.has_next
        }
    })

@subuser_bp.route("/search_current_user_emails_ajax", methods=["POST"])
def search_current_user_emails_ajax():
    """
    Busca correos dentro de AllowedEmail del usuario actual (principal).
    Solo usuarios principales (no sub-usuarios) pueden usar esta función.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    # Verificar que el usuario sea principal (no sub-usuario) y tenga permiso
    user = User.query.get(user_id)
    if not user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden gestionar sus propios correos."}), 403
    
    if not _principal_can_manage_saved_emails(user):
        return jsonify({"status":"error","message":"No tienes permiso para gestionar tus correos."}), 403

    data = request.get_json()
    search_text = data.get("search_text", "").strip()

    # Procesar texto de búsqueda
    from app.utils.allowed_email import search_terms_ignoring_2fa
    search_terms = search_terms_ignoring_2fa(search_text)

    if not search_terms:
        email_query = user.allowed_email_entries.filter(db.false()).order_by(AllowedEmail.email.asc())
    else:
        conditions = []
        for term in search_terms:
            conditions.append(AllowedEmail.email.ilike(f"%{term}%"))
        email_query = user.allowed_email_entries.filter(or_(*conditions)).order_by(AllowedEmail.email.asc())
        
    found_emails = [ae.email for ae in email_query.all()]
    
    return jsonify({"status": "ok", "emails": found_emails})

@subuser_bp.route("/delete_current_user_email_ajax", methods=["POST"])
def delete_current_user_email_ajax():
    """
    Elimina 1 correo específico de AllowedEmail del usuario actual (principal).
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden gestionar sus propios correos."}), 403
    
    if not _principal_can_manage_saved_emails(user):
        return jsonify({"status":"error","message":"No tienes permiso para gestionar tus correos."}), 403

    data = request.get_json()
    email_to_remove = data.get("email", "").strip().lower()

    if not email_to_remove:
        return jsonify({"status":"error","message":"Falta email."}), 400

    deleted_count = AllowedEmail.query.filter_by(user_id=user_id, email=email_to_remove).delete()
    
    try:
        db.session.commit()
        if deleted_count > 0:
            return jsonify({"status":"ok"})
        else:
            return jsonify({"status":"error","message":"Correo no encontrado."})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar correo '{email_to_remove}' para usuario {user_id}: {e}")
        return jsonify({"status":"error","message":"Error al eliminar correo."}), 500

@subuser_bp.route("/delete_many_current_user_emails_ajax", methods=["POST"])
def delete_many_current_user_emails_ajax():
    """
    Elimina varios correos a la vez de AllowedEmail del usuario actual (principal).
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden gestionar sus propios correos."}), 403
    
    if not _principal_can_manage_saved_emails(user):
        return jsonify({"status":"error","message":"No tienes permiso para gestionar tus correos."}), 403

    data = request.get_json()
    emails_array = data.get("emails", [])

    if not emails_array:
        return jsonify({"status":"error","message":"Faltan emails."}), 400

    normalized_emails = [e.strip().lower() for e in emails_array if isinstance(e, str) and e.strip()]
    if not normalized_emails:
        return jsonify({"status":"ok", "message":"No emails validos para eliminar."})
        
    deleted_count = AllowedEmail.query.filter(
        AllowedEmail.user_id == user_id,
        AllowedEmail.email.in_(normalized_emails)
    ).delete(synchronize_session=False)
    
    try:
        db.session.commit()
        return jsonify({"status":"ok", "deleted_count": deleted_count})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar multiples correos para usuario {user_id}: {e}")
        return jsonify({"status":"error","message":"Error al eliminar correos."}), 500

@subuser_bp.route("/delete_all_current_user_emails_ajax", methods=["POST"])
def delete_all_current_user_emails_ajax():
    """
    Elimina TODOS los correos permitidos del usuario actual (principal).
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden gestionar sus propios correos."}), 403
    
    if not _principal_can_manage_saved_emails(user):
        return jsonify({"status":"error","message":"No tienes permiso para gestionar tus correos."}), 403

    deleted_count = AllowedEmail.query.filter_by(user_id=user_id).delete()
    
    try:
        db.session.commit()
        return jsonify({"status":"ok", "deleted_count": deleted_count})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar todos los correos para usuario {user_id}: {e}")
        return jsonify({"status":"error","message":"Error al eliminar todos los correos."}), 500

@subuser_bp.route("/delete_emails_from_all_users_ajax", methods=["POST"])
def delete_emails_from_all_users_ajax():
    """
    Elimina correos masivamente de TODOS los usuarios que los tengan vinculados.
    Similar a la funcionalidad de admin, pero para usuarios principales con permiso.
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden borrar correos masivamente."}), 403
    
    if not user.can_bulk_delete_emails:
        return jsonify({"status":"error","message":"No tienes permiso para borrar correos masivamente."}), 403

    data = request.get_json()
    emails_to_delete = data.get("emails", [])

    if not emails_to_delete:
        return jsonify({"status":"error","message":"Faltan datos (lista de emails)."}), 400

    # Normalizar emails a eliminar
    normalized_emails = [e.strip().lower() for e in emails_to_delete if isinstance(e, str) and e.strip()]
    if not normalized_emails:
        return jsonify({"status":"ok", "message":"No emails validos para eliminar."})

    try:
        from app.utils.allowed_email import delete_emails_from_everyone
        deleted_count = delete_emails_from_everyone(normalized_emails)

        db.session.commit()

        return jsonify({
            "status":"ok",
            "message":f"Se eliminaron {deleted_count} instancia(s) de correo(s) de todos los usuarios.",
            "deleted_count": deleted_count
        })

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar correos masivamente de todos los usuarios: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error al eliminar correos."}), 500

@subuser_bp.route("/add_current_user_emails_ajax", methods=["POST"])
def add_current_user_emails_ajax():
    """
    Añade una lista de nuevos correos permitidos para el usuario actual (principal).
    """
    if not can_access_subusers():
        return jsonify({"status":"error","message":"No autorizado"}),403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"status":"error","message":"No hay usuario logueado."}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({"status":"error","message":"Usuario no encontrado."}), 404
    
    if user.parent_id:
        return jsonify({"status":"error","message":"Los sub-usuarios no pueden gestionar sus propios correos."}), 403
    
    if not _principal_can_manage_saved_emails(user):
        return jsonify({"status":"error","message":"No tienes permiso para gestionar tus correos."}), 403

    data = request.get_json()
    emails_to_add = data.get("emails", [])

    if not emails_to_add:
        return jsonify({"status":"error","message":"Faltan emails."}), 400

    force_2fa = bool(data.get("mark_2fa"))
    from app.utils.allowed_email import canonical_stored_email
    normalized_new_emails = sorted({
        em
        for e in emails_to_add
        if isinstance(e, str)
        for em in [canonical_stored_email(e, force_2fa=force_2fa)]
        if em
    })
    
    if not normalized_new_emails:
        return jsonify({"status":"ok", "added_count": 0, "skipped_count": 0, "message":"No emails válidos para añadir."})

    from app.utils.allowed_email import normalize_allowed_email
    current_rows = list(user.allowed_email_entries.all())
    by_base = {}
    for row in current_rows:
        base = normalize_allowed_email(row.email)
        if base:
            by_base[base] = row
    actually_added_count = 0
    skipped_count = 0
    for email in normalized_new_emails:
        base = normalize_allowed_email(email)
        existing = by_base.get(base) if base else None
        if existing is not None:
            if email.endswith(' (2fa)') and not (existing.email or '').lower().endswith(' (2fa)'):
                existing.email = email
                actually_added_count += 1
            else:
                skipped_count += 1
            continue
        row = AllowedEmail(user_id=user_id, email=email)
        db.session.add(row)
        if base:
            by_base[base] = row
        actually_added_count += 1

    if actually_added_count == 0:
        return jsonify({"status":"ok", "added_count": 0, "skipped_count": skipped_count, "message":"Todos los correos proporcionados ya existían."})
    
    try:
        db.session.commit()
        return jsonify({"status":"ok", "added_count": actually_added_count, "skipped_count": skipped_count})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error en bulk insert para añadir correos a usuario {user_id}: {e}")
        return jsonify({"status":"error","message":"Error al guardar los nuevos correos."}), 500

@subuser_bp.route("/save_tools_permissions/<int:subuser_id>", methods=["POST"])
def save_tools_permissions(subuser_id):
    """
    Guarda los permisos de herramientas públicas, HTMLs y videos de producción para un sub-usuario,
    solo permitiendo asignar recursos que el usuario padre tiene habilitados.
    Si el padre pierde acceso a un recurso, el sub-usuario también lo pierde.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    from app.store.models import ToolInfo, HtmlInfo, YouTubeListing, ApiInfo
    sub_user = User.query.get_or_404(subuser_id)
    parent_user = User.query.get(sub_user.parent_id)
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    if not parent_user or (
        session.get("user_id") != parent_user.id
        and session.get("username") != admin_username
    ):
        return jsonify(
            {"status": "error", "message": "No tienes permiso para modificar este sub-usuario."}
        ), 403

    data = request.get_json()
    tool_ids = data.get("tool_ids", [])
    
    # Separar los IDs por tipo de recurso
    tool_ids_list = []
    html_ids_list = []
    youtube_ids_list = []
    api_ids_list = []
    
    # Obtener los tipos de recursos desde el frontend
    for item in tool_ids:
        if isinstance(item, dict):
            # Si viene como objeto con tipo
            resource_id = item.get('id')
            resource_type = item.get('type')
            if resource_type == 'tool':
                tool_ids_list.append(resource_id)
            elif resource_type == 'html':
                html_ids_list.append(resource_id)
            elif resource_type == 'youtube':
                youtube_ids_list.append(resource_id)
            elif resource_type == 'api':
                api_ids_list.append(resource_id)
        else:
            # Compatibilidad: si solo viene el ID, asumir que es herramienta
            tool_ids_list.append(item)
    
    try:
        # --- Herramientas (ToolInfo) ---
        parent_tools = ToolInfo.query.filter(
            ToolInfo.enabled == True,
            ToolInfo.usuarios_vinculados.any(id=parent_user.id)
        ).all()
        parent_tool_ids = {t.id for t in parent_tools}
        valid_tool_ids = [tid for tid in tool_ids_list if tid in parent_tool_ids]
        sub_user.herramientas_vinculadas = ToolInfo.query.filter(ToolInfo.id.in_(valid_tool_ids)).all()
        
        # --- HTMLs (HtmlInfo) ---
        parent_htmls = HtmlInfo.query.filter(
            HtmlInfo.enabled == True,
            HtmlInfo.users.any(id=parent_user.id)
        ).all()
        parent_html_ids = {h.id for h in parent_htmls}
        valid_html_ids = [hid for hid in html_ids_list if hid in parent_html_ids]
        sub_user.html_info_items = HtmlInfo.query.filter(HtmlInfo.id.in_(valid_html_ids)).all()
        
        # --- Videos de Producción (YouTubeListing) ---
        parent_youtube_listings = YouTubeListing.query.filter(
            YouTubeListing.enabled == True,
            YouTubeListing.users.any(id=parent_user.id)
        ).all()
        parent_youtube_ids = {yt.id for yt in parent_youtube_listings}
        valid_youtube_ids = [ytid for ytid in youtube_ids_list if ytid in parent_youtube_ids]
        sub_user.youtube_listings = YouTubeListing.query.filter(YouTubeListing.id.in_(valid_youtube_ids)).all()
        
        # --- APIs públicas (ApiInfo) ---
        parent_apis = ApiInfo.query.filter(
            ApiInfo.enabled == True,
            ApiInfo.users.any(id=parent_user.id)
        ).all()
        parent_api_ids = {a.id for a in parent_apis}
        valid_api_ids = [apid for apid in api_ids_list if apid in parent_api_ids]
        sub_user.api_info_items = ApiInfo.query.filter(ApiInfo.id.in_(valid_api_ids)).all()
        
        db.session.commit()
        return jsonify({"status": "ok"})
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al guardar permisos para sub-usuario {subuser_id}: {e}")
        return jsonify({"status": "error", "message": "Error interno al guardar permisos"}), 500

@subuser_bp.route("/update_subuser_store_permission", methods=["POST"])
def update_subuser_store_permission():
    """
    Actualiza el permiso de acceso a la tienda para un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    data = request.get_json()
    subuser_id = data.get("subuser_id")
    can_access_store = data.get("can_access_store", False)

    sub_user = User.query.get_or_404(subuser_id)
    parent_user = User.query.get(sub_user.parent_id)
    if not parent_user or (session.get("user_id") != parent_user.id and session.get("username") != current_app.config.get("ADMIN_USER", "admin")):
        return jsonify({"status": "error", "message": "No tienes permiso para modificar este sub-usuario."}), 403

    sub_user.can_access_store = bool(can_access_store)
    if sub_user.can_access_store:
        from app.store.routes import catalog_products_for_store_user
        from app.store.subuser_catalog import seed_subuser_catalog_if_needed

        products, tipo = catalog_products_for_store_user(parent_user)
        seed_subuser_catalog_if_needed(sub_user, parent_user, products, tipo or 'COP')
    db.session.commit()
    return jsonify({"status": "ok", "can_access_store": sub_user.can_access_store})


def _editable_subuser_or_error(subuser_id):
    if not can_access_subusers():
        return None, None, (jsonify({"status": "error", "message": "No autorizado"}), 403)
    sub_user = User.query.get_or_404(subuser_id)
    parent_user = User.query.get(sub_user.parent_id) if sub_user.parent_id else None
    if not parent_user or (
        session.get("user_id") != parent_user.id
        and session.get("username") != current_app.config.get("ADMIN_USER", "admin")
    ):
        return None, None, (
            jsonify({"status": "error", "message": "No tienes permiso para modificar este sub-usuario."}),
            403,
        )
    return sub_user, parent_user, None


def _subuser_telegram_parent_active(parent_user) -> bool:
    from app.store.telegram_bot_service import user_telegram_chat_active

    return user_telegram_chat_active(parent_user)


def _subuser_telegram_parent_required(parent_user):
    if _subuser_telegram_parent_active(parent_user):
        return None
    return (
        jsonify({
            "status": "error",
            "message": "El usuario principal no tiene ID de Telegram activo.",
        }),
        400,
    )


@subuser_bp.route("/subuser_catalog/<int:subuser_id>", methods=["GET", "POST"])
def subuser_catalog(subuser_id):
    """Catálogo de plataformas y precios del sub-usuario (modal en edición)."""
    sub_user, parent_user, err = _editable_subuser_or_error(subuser_id)
    if err:
        return err

    from app.store.routes import catalog_products_for_store_user
    from app.store.subuser_catalog import catalog_editor_payload, save_subuser_catalog

    products, tipo = catalog_products_for_store_user(parent_user)
    tipo = tipo or 'COP'
    if request.method == "GET":
        payload = catalog_editor_payload(sub_user, parent_user, products, tipo)
        return jsonify({"status": "ok", **payload})

    data = request.get_json(silent=True) or {}
    saved, error = save_subuser_catalog(sub_user, parent_user, data, products, tipo)
    if error:
        return jsonify({"status": "error", "message": error}), 400
    db.session.commit()
    payload = catalog_editor_payload(sub_user, parent_user, products, tipo)
    return jsonify({"status": "ok", "message": "Catálogo guardado.", **payload})


@subuser_bp.route("/subuser_catalog_global", methods=["GET", "POST"])
def subuser_catalog_global():
    """Plantilla global de plataformas y precios del padre.
    Al guardar se copia a TODOS sus sub-usuarios (viejos) y los nuevos la heredan."""
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    parent_user = User.query.get(session.get("user_id")) if session.get("user_id") else None
    if not parent_user or parent_user.parent_id:
        return jsonify({
            "status": "error",
            "message": "Solo el usuario principal puede configurar el catálogo global.",
        }), 403

    from app.store.routes import catalog_products_for_store_user
    from app.store.subuser_catalog import (
        global_catalog_editor_payload,
        save_global_subuser_catalog,
    )

    products, tipo = catalog_products_for_store_user(parent_user)
    tipo = tipo or 'COP'
    if request.method == "GET":
        payload = global_catalog_editor_payload(parent_user, products, tipo)
        return jsonify({"status": "ok", **payload})

    data = request.get_json(silent=True) or {}
    saved, error, applied = save_global_subuser_catalog(parent_user, data, products, tipo)
    if error:
        return jsonify({"status": "error", "message": error}), 400
    db.session.commit()
    payload = global_catalog_editor_payload(parent_user, products, tipo)
    plural = "s" if applied != 1 else ""
    return jsonify({
        "status": "ok",
        "message": f"Catálogo global guardado y aplicado a {applied} sub-usuario{plural}.",
        "applied": applied,
        **payload,
    })

@subuser_bp.route("/update_subuser_coupons_permission", methods=["POST"])
def update_subuser_coupons_permission():
    """
    Actualiza el permiso de uso de cupones para un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    data = request.get_json()
    subuser_id = data.get("subuser_id")
    can_use_coupons = data.get("can_use_coupons", False)

    sub_user = User.query.get_or_404(subuser_id)
    parent_user = User.query.get(sub_user.parent_id)
    if not parent_user or (session.get("user_id") != parent_user.id and session.get("username") != current_app.config.get("ADMIN_USER", "admin")):
        return jsonify({"status": "error", "message": "No tienes permiso para modificar este sub-usuario."}), 403

    sub_user.can_use_coupons = bool(can_use_coupons)
    db.session.commit()
    return jsonify({"status": "ok", "can_use_coupons": sub_user.can_use_coupons})


@subuser_bp.route("/update_subuser_announcements_permission", methods=["POST"])
def update_subuser_announcements_permission():
    """
    Actualiza el permiso de ver anuncios de tienda para un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    data = request.get_json()
    subuser_id = data.get("subuser_id")
    can_view_announcements = data.get("can_view_announcements", False)

    sub_user = User.query.get_or_404(subuser_id)
    parent_user = User.query.get(sub_user.parent_id)
    if not parent_user or (session.get("user_id") != parent_user.id and session.get("username") != current_app.config.get("ADMIN_USER", "admin")):
        return jsonify({"status": "error", "message": "No tienes permiso para modificar este sub-usuario."}), 403

    sub_user.can_view_announcements = bool(can_view_announcements)
    db.session.commit()
    return jsonify({"status": "ok", "can_view_announcements": sub_user.can_view_announcements})


@subuser_bp.route("/update_subuser_chat_permission", methods=["POST"])
def update_subuser_chat_permission():
    """
    Actualiza el permiso de chat para un sub-usuario.
    """
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403

    data = request.get_json()
    subuser_id = data.get("subuser_id")
    can_chat = data.get("can_chat", False)

    sub_user = User.query.get_or_404(subuser_id)
    parent_user = User.query.get(sub_user.parent_id)
    if not parent_user or (session.get("user_id") != parent_user.id and session.get("username") != current_app.config.get("ADMIN_USER", "admin")):
        return jsonify({"status": "error", "message": "No tienes permiso para modificar este sub-usuario."}), 403

    sub_user.can_chat = bool(can_chat)
    db.session.commit()
    return jsonify({"status": "ok", "can_chat": sub_user.can_chat})

# --- Función Auxiliar para obtener y formatear sub-usuarios --- 
# --- Función Auxiliar para obtener y formatear sub-usuarios ---
def _ensure_can_use_telegram_bot_column():
    from sqlalchemy import inspect, text

    try:
        insp = inspect(db.engine)
        cols = {column['name'] for column in insp.get_columns('users')}
        dialect = getattr(db.engine.dialect, 'name', '') or ''
        if 'can_use_telegram_bot' not in cols:
            ddl = (
                'ALTER TABLE users ADD COLUMN can_use_telegram_bot BOOLEAN NOT NULL DEFAULT FALSE'
                if dialect == 'postgresql'
                else 'ALTER TABLE users ADD COLUMN can_use_telegram_bot INTEGER NOT NULL DEFAULT 0'
            )
            db.session.execute(text(ddl))
            db.session.commit()
            cols.add('can_use_telegram_bot')
        if 'telegram_bot_menu_buttons' not in cols:
            db.session.execute(text('ALTER TABLE users ADD COLUMN telegram_bot_menu_buttons TEXT'))
            db.session.commit()
    except Exception:
        db.session.rollback()
        current_app.logger.exception('ensure can_use_telegram_bot')


@subuser_bp.route("/update_subuser_telegram_permission", methods=["POST"])
def update_subuser_telegram_permission():
    """Activa o desactiva el bot de Telegram para un sub-usuario."""
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    _ensure_can_use_telegram_bot_column()
    data = request.get_json() or {}
    sub_user, _parent_user, error = _editable_subuser_or_error(data.get("subuser_id"))
    if error:
        return error
    blocked = _subuser_telegram_parent_required(_parent_user)
    if blocked:
        return blocked
    sub_user.can_use_telegram_bot = bool(data.get("can_use_telegram_bot", False))
    db.session.commit()
    return jsonify({"status": "ok", "can_use_telegram_bot": bool(sub_user.can_use_telegram_bot)})


@subuser_bp.route("/update_subuser_telegram_chat_id", methods=["POST"])
def update_subuser_telegram_chat_id():
    """Guarda o borra el ID de Telegram del sub-usuario. Vacío = ya no conecta."""
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    _ensure_can_use_telegram_bot_column()
    data = request.get_json() or {}
    sub_user, _parent_user, error = _editable_subuser_or_error(data.get("subuser_id"))
    if error:
        return error
    blocked = _subuser_telegram_parent_required(_parent_user)
    if blocked:
        return blocked
    from app.store.telegram_bot_service import chat_id_taken_by, parse_chat_id_list, telegram_id_in_use_message

    raw = str(data.get("telegram_chat_id") or "").strip()
    if raw:
        ids, err = parse_chat_id_list(raw)
        if err:
            return jsonify({"status": "error", "message": err}), 400
        for one in ids:
            taken = chat_id_taken_by(one, exclude_user_id=sub_user.id)
            if taken:
                return jsonify({
                    "status": "error",
                    "message": telegram_id_in_use_message(taken, one),
                }), 400
        raw = ",".join(ids)
        sub_user.telegram_chat_id = raw
    else:
        sub_user.telegram_chat_id = None
        raw = ""
    db.session.commit()
    return jsonify({"status": "ok", "telegram_chat_id": raw})


@subuser_bp.route("/subuser_telegram_menu_buttons", methods=["GET"])
def subuser_telegram_menu_buttons():
    """Botones del bot que el padre puede activar para este sub-usuario."""
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    _ensure_can_use_telegram_bot_column()
    subuser_id = request.args.get("subuser_id")
    sub_user, _parent_user, error = _editable_subuser_or_error(subuser_id)
    if error:
        return error
    blocked = _subuser_telegram_parent_required(_parent_user)
    if blocked:
        return blocked
    from app.store.telegram_bot_service import subuser_menu_button_catalog

    try:
        buttons = subuser_menu_button_catalog(sub_user)
    except Exception:
        current_app.logger.exception("subuser telegram menu buttons")
        return jsonify({"status": "error", "message": "No se pudo cargar la lista."}), 500
    return jsonify({"status": "ok", "buttons": buttons})


@subuser_bp.route("/update_subuser_telegram_menu_button", methods=["POST"])
def update_subuser_telegram_menu_button():
    if not can_access_subusers():
        return jsonify({"status": "error", "message": "No autorizado"}), 403
    _ensure_can_use_telegram_bot_column()
    data = request.get_json() or {}
    sub_user, _parent_user, error = _editable_subuser_or_error(data.get("subuser_id"))
    if error:
        return error
    blocked = _subuser_telegram_parent_required(_parent_user)
    if blocked:
        return blocked
    from app.store.telegram_bot_service import update_subuser_menu_button

    try:
        buttons = update_subuser_menu_button(
            sub_user,
            data.get("key"),
            enabled=data.get("enabled"),
        )
    except ValueError:
        return jsonify({"status": "error", "message": "Botón no válido."}), 400
    except Exception:
        current_app.logger.exception("update subuser telegram menu button")
        db.session.rollback()
        return jsonify({"status": "error", "message": "No se pudo guardar."}), 500
    return jsonify({"status": "ok", "buttons": buttons})


def _get_subusers_data(parent_id):
    """Consulta y formatea la lista de sub-usuarios de un padre específico."""
    sub_q = User.query.filter_by(parent_id=parent_id)
    # Aquí podrías añadir un order_by si los sub-usuarios tienen un campo de orden
    # sub_q = sub_q.order_by(User.username.asc()) 
    all_subs = sub_q.all()
    data_resp = []
    for su in all_subs:
        data_resp.append({
            "id": su.id,
            "username": su.username,
            "enabled": su.enabled
            # Añadir más campos si son necesarios en la respuesta JSON
        })
    return data_resp
# --- Fin Función Auxiliar ---

# ============================================================================
# ✅ RUTAS PARA GESTIÓN DE 2FA POR CORREO (PARA USUARIOS PRINCIPALES)
# ============================================================================

@subuser_bp.route('/twofa-configs', methods=['GET'])
def list_twofa_configs_subuser():
    """Lista todas las configuraciones 2FA (para usuarios principales con permiso)"""
    if not can_access_subusers():
        return jsonify({'success': False, 'error': 'No autorizado'}), 403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({'success': False, 'error': 'No hay usuario logueado.'}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({'success': False, 'error': 'Usuario no encontrado.'}), 404
    
    if user.parent_id:
        return jsonify({'success': False, 'error': 'Los sub-usuarios no pueden gestionar 2FA.'}), 403
    
    if not user.can_manage_2fa_emails:
        return jsonify({'success': False, 'error': 'No tienes permiso para gestionar 2FA por correo.'}), 403

    try:
        from app.store.models import TwoFAConfig
        from app.utils.totp_config_serialize import serialize_twofa_config

        configs = TwoFAConfig.query.order_by(TwoFAConfig.created_at.desc()).all()
        configs_data = [serialize_twofa_config(c, include_secret=False) for c in configs]
        return jsonify({'success': True, 'configs': configs_data}), 200
    except Exception as e:
        current_app.logger.error(f"Error al listar configuraciones 2FA: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500

@subuser_bp.route('/twofa-configs/<int:config_id>', methods=['GET'])
def get_twofa_config_subuser(config_id):
    """Detalle de una config 2FA (incluye secreto para editar)."""
    if not can_access_subusers():
        return jsonify({'success': False, 'error': 'No autorizado'}), 403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({'success': False, 'error': 'No hay usuario logueado.'}), 401

    user = User.query.get(user_id)
    if not user:
        return jsonify({'success': False, 'error': 'Usuario no encontrado.'}), 404

    if user.parent_id:
        return jsonify({'success': False, 'error': 'Los sub-usuarios no pueden gestionar 2FA.'}), 403

    if not user.can_manage_2fa_emails:
        return jsonify({'success': False, 'error': 'No tienes permiso para gestionar 2FA por correo.'}), 403

    try:
        from app.store.models import TwoFAConfig
        from app.utils.totp_config_serialize import serialize_twofa_config

        config = TwoFAConfig.query.get_or_404(config_id)
        return jsonify({
            'success': True,
            'config': serialize_twofa_config(config, include_secret=True),
        }), 200
    except Exception as e:
        current_app.logger.error(f"Error al obtener configuración 2FA: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500

@subuser_bp.route('/twofa-configs', methods=['POST'])
def create_twofa_config_subuser():
    """Crea una nueva configuración 2FA (para usuarios principales con permiso)"""
    if not can_access_subusers():
        return jsonify({'success': False, 'error': 'No autorizado'}), 403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({'success': False, 'error': 'No hay usuario logueado.'}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({'success': False, 'error': 'Usuario no encontrado.'}), 404
    
    if user.parent_id:
        return jsonify({'success': False, 'error': 'Los sub-usuarios no pueden gestionar 2FA.'}), 403
    
    if not user.can_manage_2fa_emails:
        return jsonify({'success': False, 'error': 'No tienes permiso para gestionar 2FA por correo.'}), 403

    try:
        from app.store.models import TwoFAConfig
        
        data = request.get_json()
        if not data:
            return jsonify({'success': False, 'error': 'No se recibieron datos'}), 400
        
        secret_key = data.get('secret_key', '').strip().upper().replace(' ', '').replace('-', '')
        emails_input = data.get('emails', '').strip()
        
        if not secret_key:
            return jsonify({'success': False, 'error': 'El secreto TOTP es obligatorio'}), 400
        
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
        
        # Verificar si algún correo ya está asociado a otra configuración
        existing_configs = TwoFAConfig.query.filter_by(is_enabled=True).all()
        for existing_config in existing_configs:
            existing_emails = existing_config.get_emails_list()
            duplicates = set(emails_list) & set(existing_emails)
            if duplicates:
                return jsonify({
                    'success': False, 
                    'error': f'Los correos {", ".join(duplicates)} ya están asociados a otra configuración 2FA'
                }), 400
        
        # Crear nueva configuración
        new_config = TwoFAConfig(
            secret_key=secret_key,
            emails=','.join(emails_list),
            is_enabled=True
        )
        db.session.add(new_config)
        db.session.commit()
        
        return jsonify({
            'success': True,
            'message': 'Configuración 2FA creada correctamente',
            'config': {
                'id': new_config.id,
                'secret_key': new_config.secret_key,
                'emails': new_config.emails,
                'emails_list': new_config.get_emails_list()
            }
        }), 201
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al crear configuración 2FA: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500

@subuser_bp.route('/twofa-configs/<int:config_id>', methods=['PUT'])
def update_twofa_config_subuser(config_id):
    """Actualiza una configuración 2FA (para usuarios principales con permiso)"""
    if not can_access_subusers():
        return jsonify({'success': False, 'error': 'No autorizado'}), 403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({'success': False, 'error': 'No hay usuario logueado.'}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({'success': False, 'error': 'Usuario no encontrado.'}), 404
    
    if user.parent_id:
        return jsonify({'success': False, 'error': 'Los sub-usuarios no pueden gestionar 2FA.'}), 403
    
    if not user.can_manage_2fa_emails:
        return jsonify({'success': False, 'error': 'No tienes permiso para gestionar 2FA por correo.'}), 403

    try:
        from app.store.models import TwoFAConfig
        
        config = TwoFAConfig.query.get_or_404(config_id)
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
                    # Verificar duplicados en otras configuraciones (excluyendo la actual)
                    existing_configs = TwoFAConfig.query.filter(
                        TwoFAConfig.id != config_id,
                        TwoFAConfig.is_enabled == True
                    ).all()
                    for existing_config in existing_configs:
                        existing_emails = existing_config.get_emails_list()
                        duplicates = set(emails_list) & set(existing_emails)
                        if duplicates:
                            return jsonify({
                                'success': False,
                                'error': f'Los correos {", ".join(duplicates)} ya están asociados a otra configuración 2FA'
                            }), 400
                    
                    config.emails = ','.join(emails_list)
        
        # Actualizar estado si se proporciona
        if 'is_enabled' in data:
            config.is_enabled = bool(data.get('is_enabled'))
        
        config.updated_at = datetime.utcnow()
        db.session.commit()
        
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
        current_app.logger.error(f"Error al actualizar configuración 2FA: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500

@subuser_bp.route('/twofa-configs/<int:config_id>', methods=['DELETE'])
def delete_twofa_config_subuser(config_id):
    """Elimina una configuración 2FA (para usuarios principales con permiso)"""
    if not can_access_subusers():
        return jsonify({'success': False, 'error': 'No autorizado'}), 403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({'success': False, 'error': 'No hay usuario logueado.'}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({'success': False, 'error': 'Usuario no encontrado.'}), 404
    
    if user.parent_id:
        return jsonify({'success': False, 'error': 'Los sub-usuarios no pueden gestionar 2FA.'}), 403
    
    if not user.can_manage_2fa_emails:
        return jsonify({'success': False, 'error': 'No tienes permiso para gestionar 2FA por correo.'}), 403

    try:
        from app.store.models import TwoFAConfig
        
        config = TwoFAConfig.query.get_or_404(config_id)
        emails = config.emails
        db.session.delete(config)
        db.session.commit()
        return jsonify({
            'success': True,
            'message': f'Configuración 2FA eliminada correctamente (correos: {emails})'
        }), 200
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar configuración 2FA: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500

@subuser_bp.route('/twofa-configs/read-qr', methods=['POST'])
def read_qr_code_subuser():
    """Lee un código QR y extrae el secreto TOTP (para usuarios principales con permiso)"""
    if not can_access_subusers():
        return jsonify({'success': False, 'error': 'No autorizado'}), 403

    user_id = session.get("user_id")
    if not user_id:
        return jsonify({'success': False, 'error': 'No hay usuario logueado.'}), 401
    
    user = User.query.get(user_id)
    if not user:
        return jsonify({'success': False, 'error': 'Usuario no encontrado.'}), 404
    
    if user.parent_id:
        return jsonify({'success': False, 'error': 'Los sub-usuarios no pueden gestionar 2FA.'}), 403
    
    if not user.can_manage_2fa_emails:
        return jsonify({'success': False, 'error': 'No tienes permiso para gestionar 2FA por correo.'}), 403

    try:
        from PIL import Image
        import io
        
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
                secret_key = secret_match.group(1).upper().replace(' ', '').replace('-', '')
                return jsonify({
                    'success': True,
                    'secret_key': secret_key,
                    'qr_data': qr_data
                }), 200
            else:
                # Si no está en formato otpauth, intentar usar el contenido completo como secreto
                # (algunos QR codes solo contienen el secreto)
                if re.match(r'^[A-Z0-9]{8,}$', qr_data, re.IGNORECASE):
                    return jsonify({
                        'success': True,
                        'secret_key': qr_data.upper()
                    }), 200
                else:
                    return jsonify({
                        'success': False,
                        'error': 'El QR code no contiene un secreto TOTP válido'
                    }), 400
                    
        except ImportError:
            # Si pyzbar no está instalado, intentar con qrcode (solo lectura básica)
            return jsonify({
                'success': False,
                'error': 'Librería pyzbar no instalada. Instala con: pip install pyzbar Pillow'
            }), 500
            
    except Exception as e:
        current_app.logger.error(f"Error al leer QR: {e}", exc_info=True)
        return jsonify({'success': False, 'error': f'Error al leer QR: {str(e)}'}), 500

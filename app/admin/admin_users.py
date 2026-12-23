# app/admin/admin_users.py

from flask import (
    request, jsonify, render_template, redirect,
    url_for, flash, current_app, session
)
import re
from werkzeug.security import generate_password_hash
from app.extensions import db
from app.models import User
from app.models.chat import ChatMessage
from app.models.filters import FilterModel, RegexModel
from app.models.service import ServiceModel
from app.admin.decorators import admin_required
from .admin_bp import admin_bp
from app.models import RememberDevice
from app.helpers import increment_global_session_revocation_count
import logging
import secrets
from werkzeug.exceptions import BadRequest
from app.models.user import AllowedEmail, LinkedProject
from sqlalchemy.exc import IntegrityError # Para capturar errores de unicidad
from sqlalchemy import func, or_ # Importar 'or_'
from collections import defaultdict
from app.utils.allowed_email import normalize_allowed_email


def _claim_unique_allowed_emails(owner_user, emails):
    """
    Si el usuario principal tiene correos únicos, elimina esos correos de
    cualquier otro usuario excepto el dueño y sus sub-usuarios.

    Solo debe usarse en altas/manuales de admin (no en sync de Licencias).
    Devuelve cuántas filas AllowedEmail se eliminaron.
    """
    if not owner_user or owner_user.parent_id is not None:
        return 0
    if not getattr(owner_user, "unique_allowed_emails", False):
        return 0
    email_list = [e.lower() for e in (emails or []) if e]
    if not email_list:
        return 0

    keep_ids = {owner_user.id}
    keep_ids.update(
        uid for (uid,) in User.query.filter_by(parent_id=owner_user.id).with_entities(User.id).all()
    )

    deleted = (
        AllowedEmail.query.filter(
            func.lower(AllowedEmail.email).in_(email_list),
            ~AllowedEmail.user_id.in_(keep_ids),
        ).delete(synchronize_session=False)
    )
    return int(deleted or 0)


def _unique_principal_ids_holding_emails(emails):
    """email en minúsculas -> ids de usuarios principales con correos únicos que ya lo tienen."""
    held = defaultdict(set)
    email_list = [e.lower() for e in (emails or []) if e]
    if not email_list:
        return held

    rows = (
        db.session.query(AllowedEmail.email, AllowedEmail.user_id)
        .filter(func.lower(AllowedEmail.email).in_(email_list))
        .all()
    )
    holder_ids = {uid for _em, uid in rows}
    if not holder_ids:
        return held

    users_by_id = {
        u.id: u for u in User.query.filter(User.id.in_(holder_ids)).all()
    }
    parent_ids = {u.parent_id for u in users_by_id.values() if u.parent_id}
    parents_by_id = {}
    if parent_ids:
        parents_by_id = {
            u.id: u for u in User.query.filter(User.id.in_(parent_ids)).all()
        }

    for raw_email, uid in rows:
        u = users_by_id.get(uid)
        if not u:
            continue
        principal = u if u.parent_id is None else parents_by_id.get(u.parent_id)
        if principal is not None and getattr(principal, "unique_allowed_emails", False):
            held[(raw_email or "").lower()].add(principal.id)
    return held


def _release_unique_holders(emails, keep_principal_ids):
    """
    Quita estos correos de cada usuario principal con «correos únicos»
    (y de sus sub-usuarios), salvo los principales en keep_principal_ids.
    Así, al asignar el correo a otro usuario, no queda duplicado en 1, 2 o más
    clientes que lo tenían en exclusivo.
    """
    email_list = [e.lower() for e in (emails or []) if e]
    if not email_list:
        return 0
    keep = set(keep_principal_ids or [])
    held = _unique_principal_ids_holding_emails(email_list)
    deleted = 0
    for em, principal_ids in held.items():
        drop_ids = [pid for pid in principal_ids if pid not in keep]
        if not drop_ids:
            continue
        user_ids = set(drop_ids)
        user_ids.update(
            uid
            for (uid,) in User.query.filter(User.parent_id.in_(drop_ids))
            .with_entities(User.id)
            .all()
        )
        deleted += (
            AllowedEmail.query.filter(
                func.lower(AllowedEmail.email) == em,
                AllowedEmail.user_id.in_(user_ids),
            ).delete(synchronize_session=False)
            or 0
        )
    return int(deleted)


# --- Función Auxiliar para obtener y formatear usuarios principales ---
def _get_principal_users_data(admin_username):
    """Consulta y formatea la lista de usuarios principales para respuesta JSON."""
    user_q = User.query.filter(User.parent_id.is_(None)).filter(User.username != admin_username)
    user_q = user_q.order_by(User.position.asc())
    all_users = user_q.all()
    data_resp = []
    for usr in all_users:
        data_resp.append({
            "id": usr.id,
            "username": usr.username,
            "enabled": usr.enabled,
            "color": usr.color, # Solo el color original
            "position": usr.position,
            "can_search_any": usr.can_search_any,
            "global_role_id": usr.global_role_id,
            "can_create_subusers": usr.can_create_subusers,
            "can_add_own_emails": usr.can_add_own_emails if usr.can_add_own_emails is not None else False,
            "can_bulk_delete_emails": usr.can_bulk_delete_emails if usr.can_bulk_delete_emails is not None else False,
            "can_manage_2fa_emails": usr.can_manage_2fa_emails if usr.can_manage_2fa_emails is not None else False,
            "email_notify_enabled": bool(getattr(usr, 'email_notify_enabled', True)),
            "parent_id": usr.parent_id if usr.parent_id else None,
            "full_name": usr.full_name or "",
            "phone": usr.phone or "",
            "email": usr.email or ""
        })
    return data_resp
# --- Fin Función Auxiliar ---

@admin_bp.route("/usuarios", methods=["GET"])
@admin_required
def usuarios_page():
    """
    Muestra la plantilla usuarios.html, donde se listan
    únicamente usuarios principales (parent_id IS NULL),
    excluyendo además al usuario admin.
    """
    return render_template("usuarios.html")


@admin_bp.route("/search_users_ajax", methods=["GET"])
@admin_required
def search_users_ajax():
    """
    Devuelve en JSON la lista de usuarios PRINCIPALES (no sub-usuarios),
    excluyendo además al usuario administrador.
    Soporta page/per_page (per_page=all por defecto, sin paginación).
    """
    query = request.args.get("query", "").strip().lower()
    page = request.args.get("page", 1, type=int)
    per_page_param = (request.args.get("per_page", "all") or "all").strip().lower()
    user_q = User.query

    # Excluir sub-usuarios => parent_id IS NULL
    user_q = user_q.filter(User.parent_id.is_(None))

    # Excluir admin
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    user_q = user_q.filter(User.username != admin_username)

    if query:
        like = f"%{query}%"
        user_q = user_q.filter(
            or_(
                User.username.ilike(like),
                User.full_name.ilike(like),
            )
        )

    # Se asume que el modelo User tiene un campo 'position'
    # (Si no existe, eliminar .order_by(User.position.asc()))
    user_q = user_q.order_by(User.position.asc())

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
        all_users = user_q.all()
        pagination_meta["per_page"] = len(all_users)
        pagination_meta["total"] = len(all_users)
    else:
        try:
            per_page = max(1, int(per_page_param))
        except (TypeError, ValueError):
            per_page = 10
        pagination = user_q.paginate(page=page, per_page=per_page, error_out=False)
        all_users = pagination.items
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

    role_labels = {}
    role_ids = {u.global_role_id for u in all_users if getattr(u, "global_role_id", None)}
    if role_ids:
        from app.store.global_roles import GlobalRole, ensure_global_roles_schema, read_role_settings
        ensure_global_roles_schema()
        for role in GlobalRole.query.filter(GlobalRole.id.in_(role_ids)).all():
            settings = read_role_settings(role)
            tipo = str(settings.get("tipo_precio") or "").strip().lower()
            role_labels[role.id] = (role.name, tipo if tipo in ("usd", "cop") else "")

    data = []
    for u in all_users:
        # Los roles ya no se usan, ahora se gestiona directamente con tipo_precio en user_prices
        
        # Obtener tipo_precio desde user_prices
        tipo_precio_rol = None
        if u.user_prices and isinstance(u.user_prices, dict):
            tipo_precio_raw = u.user_prices.get('tipo_precio')
            if tipo_precio_raw and tipo_precio_raw in ['USD', 'COP']:
                tipo_precio_rol = tipo_precio_raw.lower()
        
        data.append({
            "id": u.id,
            "username": u.username,
            "enabled": u.enabled,
            "color": u.color,
            "position": u.position,
            "can_search_any": u.can_search_any,
            "global_role_id": u.global_role_id,
            "global_role_name": role_labels.get(u.global_role_id, ("", ""))[0] if u.global_role_id else "",
            "can_create_subusers": u.can_create_subusers,
            "can_add_own_emails": u.can_add_own_emails if u.can_add_own_emails is not None else False,
            "can_bulk_delete_emails": u.can_bulk_delete_emails if u.can_bulk_delete_emails is not None else False,
            "can_manage_2fa_emails": u.can_manage_2fa_emails if u.can_manage_2fa_emails is not None else False,
            "email_notify_enabled": bool(getattr(u, 'email_notify_enabled', True)),
            "can_chat": u.can_chat if u.can_chat is not None else False,
            "can_manage_subusers": u.can_manage_subusers if u.can_manage_subusers is not None else False,
            "is_support": u.is_support if u.is_support is not None else False,
            "parent_id": u.parent_id if u.parent_id else None,
            "full_name": u.full_name or "",
            "phone": u.phone or "",
            "email": u.email or "",
            "unique_allowed_emails": bool(getattr(u, "unique_allowed_emails", False)),
            "saldo_usd": u.saldo_usd or 0,
            "saldo_cop": u.saldo_cop or 0,
            "saldo": float(getattr(u, "saldo", 0) or 0),
            "tipo_precio_rol": tipo_precio_rol
        })
        
        # Agregar datos de precios si existen
        if hasattr(u, 'user_prices') and u.user_prices:
            precio_data = u.user_prices
            data[-1]["precio_original_cop"] = precio_data.get("precio_original_cop", 0)
            data[-1]["precio_original_usd"] = precio_data.get("precio_original_usd", 0)
            data[-1]["descuento_cop"] = precio_data.get("descuento_cop", 0)
            data[-1]["descuento_usd"] = precio_data.get("descuento_usd", 0)
            data[-1]["tipo_precio"] = precio_data.get("tipo_precio")
            data[-1]["soporte_licencias"] = bool(precio_data.get("soporte_licencias"))
            data[-1]["puede_tener_deuda"] = bool(precio_data.get("puede_tener_deuda"))
            data[-1]["recarga_automatica"] = bool(precio_data.get("recarga_automatica"))
            data[-1]["proveedor"] = bool(precio_data.get("proveedor"))
            data[-1]["reserva_otro_dia"] = bool(precio_data.get("reserva_otro_dia"))
            data[-1]["limite_deuda_usd"] = precio_data.get("limite_deuda_usd")
            data[-1]["limite_deuda_cop"] = precio_data.get("limite_deuda_cop")
        else:
            data[-1]["precio_original_cop"] = 0
            data[-1]["precio_original_usd"] = 0
            data[-1]["descuento_cop"] = 0
            data[-1]["descuento_usd"] = 0
            data[-1]["tipo_precio"] = None
            data[-1]["soporte_licencias"] = False
            data[-1]["puede_tener_deuda"] = False
            data[-1]["recarga_automatica"] = False
            data[-1]["proveedor"] = False
            data[-1]["reserva_otro_dia"] = False
            data[-1]["limite_deuda_usd"] = None
            data[-1]["limite_deuda_cop"] = None

    return jsonify({"status": "ok", "users": data, "pagination": pagination_meta}), 200


@admin_bp.route("/create_user_ajax", methods=["POST"])
@admin_required
def create_user_ajax():
    """
    Crea un usuario principal (no sub-usuario).
    """
    try:

        data = request.get_json()
        username = data.get("username", "").strip()
        password = data.get("password", "").strip()
        color = data.get("color", "#ffffff").strip() or "#ffffff"
        position = data.get("position", 1)
        can_search_any = data.get("can_search_any", False)
        full_name = data.get("full_name", "").strip()
        phone = data.get("phone", "").strip()
        email = data.get("email", "").strip()
        if not email:
            email = None

        # Validar email si se proporciona
        if email:
            if '@' not in email or '.' not in email:
                return jsonify({"status": "error", "message": "El correo electrónico debe contener '@' y '.'"}), 400

        # Validar teléfono si se proporciona
        if phone:
            if not phone.startswith('+'):
                return jsonify({"status": "error", "message": "El teléfono debe comenzar con '+' e incluir el indicativo de país."}), 400

        if not username or not password:
            return jsonify({"status": "error", "message": "Usuario y contraseña son obligatorios."}), 400

        # Evitar que el nuevo usuario sea el admin
        admin_username = current_app.config.get("ADMIN_USER", "admin")
        if username == admin_username:
            return jsonify({"status": "error", "message": "No puedes usar ese usuario."}), 403

        existing_user = User.query.filter_by(username=username).first()
        if existing_user:
            return jsonify({"status": "error", "message": f"El usuario '{username}' ya existe."}), 400

        # Validar si el email ya existe
        if email:
            existing_email = User.query.filter_by(email=email).first()
            if existing_email:
                return jsonify({"status": "error", "message": f"El correo electrónico '{email}' ya está registrado por otro usuario."}), 400

        hashed_pass = generate_password_hash(password)
        try:
            position = int(position)
        except ValueError:
            position = 1


        new_user = User(
            username=username,
            password=hashed_pass,
            color=color,
            position=position,
            enabled=True,
            parent_id=None,
            full_name=full_name,
            phone=phone,
            email=email,
            can_add_own_emails=False,  # Por defecto desactivado
            can_bulk_delete_emails=False,  # Por defecto desactivado
            can_manage_2fa_emails=False  # Por defecto desactivado
        )
        # Asignar can_search_any después de crear el objeto (como lo teníamos)
        new_user.can_search_any = bool(can_search_any)
        raw_role = data.get("global_role_id")
        if raw_role not in (None, "", 0, "0"):
            from app.store.global_roles import GlobalRole, ensure_global_roles_schema
            ensure_global_roles_schema()
            try:
                role_id = int(raw_role)
            except (TypeError, ValueError):
                return jsonify({"status": "error", "message": "El rol no es válido."}), 400
            if GlobalRole.query.get(role_id) is None:
                return jsonify({"status": "error", "message": "Ese rol no existe."}), 400
            new_user.global_role_id = role_id
        
        db.session.add(new_user)

        
        # ¡Importante! Flush para obtener el ID del new_user si fuera necesario
        # para relaciones complejas, aunque aquí append debería funcionar sin él.
        # db.session.flush() 


        # ===== Asignar TODOS los filtros y regex existentes =====

        all_filters = FilterModel.query.all()
        all_regexes = RegexModel.query.all()

        for f in all_filters:
            new_user.filters_allowed.append(f)
        for r in all_regexes:
            new_user.regexes_allowed.append(r)


        # ===== Asignar TODOS los servicios existentes =====

        all_services = ServiceModel.query.all()
        for s in all_services:
            new_user.services_allowed.append(s)


        if new_user.global_role_id:
            from app.store.global_roles import GlobalRole
            db.session.flush()
            created_role = GlobalRole.query.get(new_user.global_role_id)
            if created_role and created_role.tipo_ready and created_role.roles_ready:
                _apply_global_role_settings(created_role, [new_user])

        # Commit único para todas las operaciones (crear usuario, añadir relaciones)
        db.session.commit()

        # Respuesta con lista actualizada de usuarios usando la función auxiliar
        updated_users = _get_principal_users_data(admin_username)
        return jsonify({"status": "ok", "users": updated_users}), 200

    except Exception as e:
        current_app.logger.error(f"Error crítico al crear usuario ajax: {e}", exc_info=True)
        db.session.rollback()
        return jsonify({"status": "error", "message": f"Error interno del servidor: {str(e)}"}), 500


@admin_bp.route("/toggle_user_ajax", methods=["POST"])
@admin_required
def toggle_user_ajax():
    """
    Activa/Desactiva un usuario principal.
    Si se desactiva un usuario principal => TODOS sus sub-usuarios también quedan OFF.
    Si se activa un usuario principal => Los sub-usuarios vuelven a su estado anterior.
    """
    try:
        data = request.get_json()
        user_id = data.get("user_id")
        estado_anterior = data.get("currently_enabled", True)

        user = User.query.get_or_404(user_id)
        admin_username = current_app.config.get("ADMIN_USER", "admin")

        if user.username == admin_username:
            return jsonify({"status":"error","message":"No se puede cambiar el estado del usuario admin."}),403

        if user.parent_id is not None:
            return jsonify({"status":"error","message":"Esta operación solo aplica a usuarios principales."}),403

        # Determinar el nuevo estado
        nuevo_estado = not estado_anterior

        
        # 1. Modificar estado del usuario principal en la sesión
        user.enabled = nuevo_estado
        # db.session.commit() # <--- ELIMINAR COMMIT INTERMEDIO

        # --- Manejo de Sub-usuarios (Modificaciones en sesión) ---
        needs_commit = True # Asumimos que siempre hay que hacer commit (al menos por el padre)

        # Si el usuario principal está siendo ACTIVADO
        if user.enabled and not estado_anterior:

            subusers = User.query.filter_by(parent_id=user.id).all()
            for subuser in subusers:
                if subuser.was_enabled:

                    subuser.enabled = True
                    subuser.was_enabled = None
                elif subuser.was_enabled is False:
                    subuser.was_enabled = None
            # db.session.commit() # <--- ELIMINAR COMMIT INTERMEDIO

        # Si el usuario principal está siendo DESACTIVADO
        elif not user.enabled and estado_anterior:
            from app.auth.session_tokens import revoke_all_user_tokens

            user.user_session_rev_count += 1
            revoke_all_user_tokens(user.id)

            subusers = User.query.filter_by(parent_id=user.id).all()
            for subuser in subusers:
                estado_actual_sub = subuser.enabled

                subuser.was_enabled = estado_actual_sub

                if estado_actual_sub:

                    subuser.enabled = False
                    # Invalida la sesión del sub-usuario y la del principal.
                    subuser.user_session_rev_count += 1
                    revoke_all_user_tokens(subuser.id)
                elif subuser.was_enabled is None:
                    subuser.was_enabled = False
            # db.session.commit() # <--- ELIMINAR COMMIT INTERMEDIO
            
        # 2. Commit único para todos los cambios (padre, hijos, tokens, contadores)
        db.session.commit()
        try:
            from app.store.drive_telegram_send import sync_store_user_telegram_groups
            sync_store_user_telegram_groups(user)
        except Exception:
            current_app.logger.warning('No se pudo actualizar el grupo de Telegram al cambiar el usuario')

        # --- Respuesta con lista actualizada --- 
        # admin_username ya está definido arriba
        updated_users = _get_principal_users_data(admin_username)
        return jsonify({"status":"ok","users":updated_users}), 200

    except Exception as e:
        current_app.logger.error(f"Error en toggle_user_ajax: {e}", exc_info=True)
        db.session.rollback()
        return jsonify({"status":"error","message":f"Error interno del servidor: {str(e)}"}), 500


@admin_bp.route("/delete_user_ajax", methods=["POST"])
@admin_required
def delete_user_ajax():
    """
    Elimina un usuario principal y sus sub-usuarios (si existen).
    Retorna la lista de usuarios actualizada.
    """
    try:
        data = request.get_json()

        if data is None:
            return jsonify({"status":"error","message":"Invalid request format (expected JSON)."}), 400

        user_id = data.get("user_id")

        if user_id is None:
             return jsonify({"status": "error", "message": "Falta el ID del usuario en la solicitud."}), 400

        user = User.query.get_or_404(user_id)
        admin_username = current_app.config.get("ADMIN_USER", "admin")

        if user.username == admin_username:
            return jsonify({"status":"error","message":"No puedes eliminar el usuario admin."}),403

        if user.parent_id is not None:
            return jsonify({"status":"error","message":"No es un usuario principal."}),403

        try:
            from app.store.drive_telegram_send import remove_chat_from_telegram_groups
            remove_chat_from_telegram_groups(getattr(user, 'telegram_chat_id', None))
        except Exception:
            current_app.logger.warning('No se pudo sacar al usuario del grupo de Telegram')

        # 1) Buscamos y eliminamos sub-usuarios primero (se eliminarán en cascada sus RememberDevice, AllowedEmail, etc.)
        # Nota: RememberDevice se elimina automáticamente por CASCADE (ondelete='CASCADE')
        from app.services.user_deletion_cleanup import prepare_users_for_deletion

        subusers = User.query.filter_by(parent_id=user.id).all()
        prepare_users_for_deletion(
            current_app._get_current_object(),
            [user.id] + [s.id for s in subusers],
        )

        from app.auth.session_tokens import revoke_all_user_tokens

        for subuser in subusers:
            revoke_all_user_tokens(subuser.id)
            db.session.delete(subuser)

        revoke_all_user_tokens(user.id)
        
        # 2) Eliminar archivos físicos del chat del usuario principal antes del CASCADE
        ChatMessage.delete_attachment_files_for_user(user.id)
        # 3) Eliminamos al usuario principal
        # CASCADE eliminará automáticamente:
        # - RememberDevice (ondelete='CASCADE')
        # - AllowedEmail (cascade="all, delete-orphan")
        # - Sub-usuarios (ya eliminados arriba, pero CASCADE también lo haría)
        # - Relaciones M2M (user_regex, user_filter, user_service, role_users, etc.)
        # - ChatSession, ChatMessage (ondelete='CASCADE')
        # - TriggerLog (ondelete='CASCADE')
        # - Sale (ondelete='CASCADE')
        # - store_balance_recharges (ondelete='CASCADE'; comprobantes ya borrados arriba)
        # - Y todas las demás relaciones con CASCADE
        db.session.delete(user)
        
        # 4) Commit final para todas las eliminaciones
        db.session.commit()

        # Actualizar la lista final usando la función auxiliar
        updated_users = _get_principal_users_data(admin_username)
        return jsonify({"status":"ok","users":updated_users}),200

    except Exception as e:
        # Verificar si la excepción es de tipo BadRequest (puede venir de get_json)
        if isinstance(e, BadRequest):
             current_app.logger.error(f"Error 400 al procesar JSON en delete_user_ajax: {e}", exc_info=True)
             return jsonify({"status": "error", "message": f"Error al procesar la solicitud JSON: {str(e)}"}), 400
        
        current_app.logger.error(f"Error crítico al eliminar usuario ajax: {e}", exc_info=True)
        db.session.rollback()
        return jsonify({"status": "error", "message": f"Error interno del servidor: {str(e)}"}), 500


def _assign_global_role(user, raw_role):
    """Pone o quita el rol y copia su configuración. El mismo camino en editar y en la tabla."""
    from app.store.global_roles import GlobalRole, ensure_global_roles_schema, read_role_settings

    ensure_global_roles_schema()
    old_id = user.global_role_id
    if raw_role in (None, "", 0, "0", False):
        new_id = None
    else:
        try:
            new_id = int(raw_role)
        except (TypeError, ValueError):
            raise ValueError("El rol no es válido.")
        if GlobalRole.query.get(new_id) is None:
            raise ValueError("Ese rol no existe.")
    if old_id and old_id != new_id:
        old_role = GlobalRole.query.get(old_id)
        if old_role and old_role.tipo_ready and old_role.roles_ready:
            _sync_role_tool_access(read_role_settings(old_role), [], [user])
    user.global_role_id = new_id
    applied = GlobalRole.query.get(new_id) if new_id else None
    if applied and applied.tipo_ready and applied.roles_ready:
        _apply_global_role_settings(applied, [user])
    return applied


@admin_bp.route("/update_user_ajax", methods=["POST"])
@admin_required
def update_user_ajax():
    """
    Actualiza datos de un usuario principal (no sub-usuario).
    Retorna la lista de usuarios actualizada.
    (Renombrada variable 'u' a 'user_to_update')
    """
    try:
        data = request.get_json()
        user_id = data.get("user_id")
        # Solo extraer los campos que realmente se usan, ignorar el resto
        new_username = data.get("username", "").strip() if "username" in data else None
        new_password = data.get("password", "").strip() if "password" in data else None
        new_color = data.get("color", "#ffffff").strip() if "color" in data else "#ffffff"
        new_position = data.get("position", 1) if "position" in data else 1
        can_search_any = data.get("can_search_any", False) if "can_search_any" in data else False
        new_can_create_subusers = data.get("can_create_subusers", False) if "can_create_subusers" in data else False
        new_can_add_own_emails = data.get("can_add_own_emails", False) if "can_add_own_emails" in data else False
        new_can_bulk_delete_emails = data.get("can_bulk_delete_emails", False) if "can_bulk_delete_emails" in data else False
        new_can_manage_2fa_emails = data.get("can_manage_2fa_emails", False) if "can_manage_2fa_emails" in data else False
        new_full_name = data.get("full_name", "").strip() if "full_name" in data else ""
        new_phone = data.get("phone", "").strip() if "phone" in data else ""
        new_email = data.get("email", None)
        if new_email is not None:
            new_email = new_email.strip()
            if new_email == "":
                new_email = None

        # Validar email si se proporciona
        if new_email:
            if '@' not in new_email or '.' not in new_email:
                return jsonify({"status": "error", "message": "El correo electrónico debe contener '@' y '.'"}), 400

        # Validar teléfono si se proporciona
        if new_phone:
            if not new_phone.startswith('+'):
                return jsonify({"status": "error", "message": "El teléfono debe comenzar con '+' e incluir el indicativo de país."}), 400

        user_to_update = User.query.get_or_404(user_id)

        # Evitar cambiar al nombre del admin
        admin_username = current_app.config.get("ADMIN_USER", "admin")
        if new_username and new_username != user_to_update.username and new_username == admin_username:
            return jsonify({"status":"error","message":"No puedes usar el nombre del admin."}),403

        # Evitar si nuevo username ya existe
        if new_username and new_username != user_to_update.username:
            existing = User.query.filter_by(username=new_username).first()
            if existing:
                return jsonify({"status":"error","message":f"El usuario '{new_username}' ya existe."}),400

        # Validar si el nuevo email ya existe (excluyendo el usuario actual)
        if new_email and new_email != user_to_update.email:
            existing_email = User.query.filter_by(email=new_email).first()
            if existing_email:
                return jsonify({"status":"error","message":f"El correo electrónico '{new_email}' ya está registrado por otro usuario."}),400

        # Actualizar datos solo si están presentes
        if new_username is not None:
            user_to_update.username = new_username
        if new_color is not None:
            user_to_update.color = new_color
        try:
            user_to_update.position = int(new_position)
        except (ValueError, TypeError):
            user_to_update.position = 1
        if "can_search_any" in data:
            user_to_update.can_search_any = bool(data.get("can_search_any"))
        if new_full_name is not None:
            user_to_update.full_name = new_full_name
        if new_phone is not None:
            from app.store.whatsapp_user_notify_prefs import _phone_digits, _phone_in_use_message, _phone_taken_by
            phone_digits = _phone_digits(new_phone)
            if phone_digits:
                taken_phone = _phone_taken_by(phone_digits, exclude_user_id=user_to_update.id)
                if taken_phone:
                    return jsonify({
                        "status": "error",
                        "message": _phone_in_use_message(taken_phone, phone_digits),
                    }), 400
            user_to_update.phone = new_phone
        if new_email is not None:
            user_to_update.email = new_email

        if new_password:
            hashed_pass = generate_password_hash(new_password)
            user_to_update.password = hashed_pass

        # Manejo de can_create_subusers
        old_can_sub = user_to_update.can_create_subusers
        if "can_create_subusers" in data:
            new_can_sub = bool(data.get("can_create_subusers"))
            user_to_update.can_create_subusers = new_can_sub
        else:
            new_can_sub = old_can_sub
        
        if "can_add_own_emails" in data:
            user_to_update.can_add_own_emails = bool(data.get("can_add_own_emails"))
        
        if "can_bulk_delete_emails" in data:
            user_to_update.can_bulk_delete_emails = bool(data.get("can_bulk_delete_emails"))
        
        if "can_manage_2fa_emails" in data:
            user_to_update.can_manage_2fa_emails = bool(data.get("can_manage_2fa_emails"))

        if "unique_allowed_emails" in data:
            user_to_update.unique_allowed_emails = bool(data.get("unique_allowed_emails"))

        applied_role = None
        if "global_role_id" in data:
            try:
                applied_role = _assign_global_role(user_to_update, data.get("global_role_id"))
            except ValueError as role_error:
                db.session.rollback()
                return jsonify({"status": "error", "message": str(role_error)}), 400
        elif user_to_update.global_role_id:
            from app.store.global_roles import GlobalRole
            applied_role = GlobalRole.query.get(user_to_update.global_role_id)

        if "email_notify_enabled" in data and hasattr(user_to_update, 'email_notify_enabled'):
            user_to_update.email_notify_enabled = bool(data.get("email_notify_enabled"))

        if any(key in data for key in ("is_support", "can_chat", "can_manage_subusers")):
            if "is_support" in data:
                user_to_update.is_support = bool(data.get("is_support"))
            if "can_chat" in data:
                user_to_update.can_chat = bool(data.get("can_chat"))
            if "can_manage_subusers" in data:
                user_to_update.can_manage_subusers = bool(data.get("can_manage_subusers"))
            if user_to_update.is_support:
                user_to_update.can_chat = False
                user_to_update.can_manage_subusers = False

        from app.store.email_notify_prefs import user_has_valid_notify_email
        if hasattr(user_to_update, 'email_notify_enabled') and not user_has_valid_notify_email(user_to_update):
            user_to_update.email_notify_enabled = False

        role_owns_config = bool(applied_role and applied_role.tipo_ready and applied_role.roles_ready)
        if role_owns_config:
            new_can_sub = old_can_sub

        # --- INICIO: Lógica de Inicialización/Limpieza de Defaults ---
        if not old_can_sub and new_can_sub:
            allowed_regexes = user_to_update.regexes_allowed
            user_to_update.default_regexes_for_subusers = list(allowed_regexes)
            allowed_filters = user_to_update.filters_allowed
            user_to_update.default_filters_for_subusers = list(allowed_filters)
        elif old_can_sub and not new_can_sub:
            user_to_update.default_regexes_for_subusers = []
            user_to_update.default_filters_for_subusers = []
            subusers = User.query.filter_by(parent_id=user_to_update.id).all()
            if subusers:
                from app.services.user_deletion_cleanup import prepare_users_for_deletion

                prepare_users_for_deletion(
                    current_app._get_current_object(),
                    [su.id for su in subusers],
                )
            for su in subusers:
                db.session.delete(su)
        # --- FIN: Lógica de Inicialización/Limpieza --- 
        if role_owns_config and "global_role_id" not in data:
            _apply_global_role_settings(applied_role, [user_to_update])
        db.session.commit()
        updated_users = _get_principal_users_data(admin_username)
        return jsonify({"status":"ok","users":updated_users}), 200

    except Exception as e:
        # Restaurar manejo de excepción con rollback
        db.session.rollback()
        current_app.logger.error(f"Error crítico al actualizar usuario ajax: {e}", exc_info=True)
        return jsonify({"status":"error","message":f"Error interno del servidor: {str(e)}"}),500


@admin_bp.route("/check_email_exists", methods=["GET"])
@admin_required
def check_email_exists():
    """
    Verifica si un email ya existe en la base de datos.
    """
    try:
        email = request.args.get("email", "").strip()
        if not email:
            return jsonify({"exists": False}), 200
        
        existing_user = User.query.filter_by(email=email).first()
        return jsonify({"exists": existing_user is not None}), 200
        
    except Exception as e:
        current_app.logger.error(f"Error al verificar email: {e}", exc_info=True)
        return jsonify({"exists": False, "error": "Error interno del servidor"}), 500


# ================== Emails permitidos (versión principal) ==================
@admin_bp.route("/user_emails/<int:user_id>", methods=["GET", "POST"])
@admin_required
def user_emails_page(user_id):
    """
    Muestra y gestiona los correos permitidos para un usuario principal.
    Utiliza la nueva tabla AllowedEmail.
    """
    user = User.query.get_or_404(user_id)
    if user.parent_id is not None: # No es usuario principal
        flash("Esta opción solo es para usuarios principales.", "warning")
        return redirect(url_for("admin_bp.usuarios_page"))

    if request.method == "POST":
        raw_text = request.form.get("allowed_emails_text", "").strip()
        # Limpiar correos existentes para este usuario
        AllowedEmail.query.filter_by(user_id=user.id).delete()
        
        lines = [x.strip().lower() for x in re.split(r"[,\n\r\s]+", raw_text) if x.strip()]
        unique_emails = sorted(list(set(lines)))
        
        new_email_objects = []
        for email in unique_emails:
            if email: # Asegurarse de no añadir emails vacíos
                new_email_objects.append(AllowedEmail(user_id=user.id, email=email))
        
        if new_email_objects:
            db.session.bulk_save_objects(new_email_objects)

        if getattr(user, "unique_allowed_emails", False) and unique_emails:
            _claim_unique_allowed_emails(user, unique_emails)
            
        try:
            db.session.commit()
            flash(f"Correos permitidos para {user.username} actualizados.", "success")
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(f"Error al guardar correos para user {user.id}: {e}")
            flash("Error al guardar correos.", "danger")
            
        # Redirigir a GET para mostrar los cambios
        return redirect(url_for("admin_bp.user_emails_page", user_id=user.id))

    # --- Método GET ---
    # Obtener correos de la nueva tabla y formatear para el textarea
    try:
        # Obtener la lista de correos permitidos desde la relación
        allowed_emails_list = [entry.email for entry in user.allowed_email_entries.all()]
        # Unirlos en una cadena multilínea
        multiline = "\n".join(allowed_emails_list)
    except AttributeError:
        # Manejo de error por si acaso, aunque el error original era diferente
        current_app.logger.error(f"Error al acceder a allowed_email_entries para el usuario {user_id}", exc_info=True)
        multiline = ""
    
    return render_template("email.html", user=user, allowed_emails_text=multiline)


@admin_bp.route("/search_allowed_emails_ajax", methods=["POST"])
@admin_required
def search_allowed_emails_ajax():
    """
    Busca correos dentro de AllowedEmail de un usuario principal,
    aceptando múltiples términos de búsqueda separados por comas/espacios/newlines.
    """
    data = request.get_json()
    user_id = data.get("user_id")
    # Cambiar 'term' por 'search_text' para recibir el texto crudo
    search_text = data.get("search_text", "").strip()

    user = User.query.get_or_404(user_id)
    if user.parent_id is not None: 
        return jsonify({"status": "error", "message": "Usuario no es principal"}), 403

    # Procesar el texto de búsqueda para obtener una lista de términos no vacíos
    from app.utils.allowed_email import search_terms_ignoring_2fa
    search_terms = search_terms_ignoring_2fa(search_text)

    if not search_terms:
        # Si no hay términos de búsqueda válidos, devolver vacío o todos?
        # Devolver vacío parece más apropiado para una búsqueda.
        email_query = user.allowed_email_entries.filter(db.false()).order_by(AllowedEmail.email.asc()) 
    else:
        # Construir una condición OR con ILIKE para cada término
        conditions = []
        for term in search_terms:
            conditions.append(AllowedEmail.email.ilike(f"%{term}%"))
        # Aplicar el filtro OR a la consulta
        email_query = user.allowed_email_entries.filter(or_(*conditions)).order_by(AllowedEmail.email.asc())
        
    found_emails = [ae.email for ae in email_query.all()]
    
    return jsonify({"status": "ok", "emails": found_emails})


@admin_bp.route("/delete_allowed_email_ajax", methods=["POST"])
@admin_required
def delete_allowed_email_ajax():
    """
    Elimina un correo específico de AllowedEmail de un usuario principal
    Y TAMBIÉN lo elimina de todos sus sub-usuarios.
    """
    data = request.get_json()
    user_id = data.get("user_id")
    email_to_delete = data.get("email", "").strip().lower()

    if not user_id or not email_to_delete:
        return jsonify({"status":"error","message":"Faltan datos (user_id o email)."}), 400

    user = User.query.get_or_404(user_id)
    if user.parent_id is not None:
        return jsonify({"status": "error", "message": "Usuario no es principal"}), 403

    # --- INICIO: Lógica Añadida para Sub-usuarios ---
    # Obtener IDs de los sub-usuarios usando el backref correcto
    subuser_ids = [sub.id for sub in user.subusers] # CORREGIDO: Usar subusers
    # --- FIN: Lógica Añadida ---

    from app.utils.allowed_email import delete_allowed_email_rows
    deleted_count_parent = delete_allowed_email_rows([email_to_delete], user_ids=[user.id])
    deleted_count_subusers = 0
    if subuser_ids:
        deleted_count_subusers = delete_allowed_email_rows([email_to_delete], user_ids=subuser_ids)

    try:
        db.session.commit()
        log_message = ""
        if deleted_count_parent > 0:
             log_message += f"Correo '{email_to_delete}' eliminado para user {user_id} (padre)."
        # Loguear eliminación de subusuarios solo si ocurrió
        if deleted_count_subusers > 0:
             log_message += f" Y de {deleted_count_subusers} sub-usuarios."
        


        # Devolver OK si se eliminó del padre o si se limpió de hijos (incluso si ya no estaba en el padre)
        # El estado final es el deseado: el correo no está asociado.
        if deleted_count_parent > 0 or deleted_count_subusers > 0:
             return jsonify({"status":"ok"})
        else:
             # Si no se encontró en el padre ni en hijos, informar pero devolver OK
             return jsonify({"status":"ok", "message":"Correo no encontrado."}) 

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar correo '{email_to_delete}' para user {user_id} y/o sus sub-usuarios: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error al eliminar correo."}), 500


@admin_bp.route("/delete_many_emails_ajax", methods=["POST"])
@admin_required
def delete_many_emails_ajax():
    """
    Elimina varios correos a la vez de AllowedEmail de un usuario principal
    Y TAMBIÉN los elimina de todos sus sub-usuarios.
    """
    data = request.get_json()
    user_id = data.get("user_id")
    emails_to_delete = data.get("emails", [])

    if not user_id or not emails_to_delete:
        return jsonify({"status":"error","message":"Faltan datos (user_id o lista de emails)."}), 400
        
    user = User.query.get_or_404(user_id)
    if user.parent_id is not None: 
        return jsonify({"status": "error", "message": "Usuario no es principal"}), 403

    # Normalizar emails a eliminar
    normalized_emails = [e.strip().lower() for e in emails_to_delete if isinstance(e, str) and e.strip()]
    if not normalized_emails:
        return jsonify({"status":"ok", "message":"No emails validos para eliminar."})
        
    # --- Obtener IDs de sub-usuarios ---    
    subuser_ids = [sub.id for sub in user.subusers] # CORREGIDO: Usar subusers
    # -----------------------------------

    from app.utils.allowed_email import delete_allowed_email_rows
    deleted_count_parent = delete_allowed_email_rows(normalized_emails, user_ids=[user.id])
    deleted_count_subusers = 0
    if subuser_ids:
        deleted_count_subusers = delete_allowed_email_rows(normalized_emails, user_ids=subuser_ids)

    try:
        db.session.commit()
        log_message = ""
        if deleted_count_parent > 0:
             log_message += f"{deleted_count_parent} correos eliminados para user {user_id} (padre)."
        if deleted_count_subusers > 0:
             log_message += f" Y de {deleted_count_subusers} instancias en sub-usuarios."
             
                # Devolver OK siempre que la operación se complete sin excepción,
        # incluso si no se borró nada (porque ya no existían).
        return jsonify({"status":"ok"})

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar multiples correos para user {user_id} y/o sus sub-usuarios: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error al eliminar correos."}), 500


@admin_bp.route("/delete_emails_from_all_users_ajax", methods=["POST"])
@admin_required
def delete_emails_from_all_users_ajax():
    """
    Elimina correos masivamente de TODOS los usuarios que los tengan vinculados.
    Similar a la funcionalidad de búsqueda y eliminación en la plantilla email,
    pero elimina el correo de todos los usuarios de una vez.
    """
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


@admin_bp.route("/bulk_add_emails_to_users_ajax", methods=["POST"])
@admin_required
def bulk_add_emails_to_users_ajax():
    """
    Añade correos masivamente a múltiples usuarios seleccionados.
    Si el correo ya está en uno o más usuarios con «correos únicos», se les quita
    de inmediato (a ellos y a sus sub-usuarios) y queda en los usuarios elegidos.
    """
    try:
        data = request.get_json()
        user_ids = data.get("user_ids", [])
        emails = data.get("emails", [])

        if not user_ids or not isinstance(user_ids, list):
            return jsonify({"status": "error", "message": "Debes seleccionar al menos un usuario."}), 400

        if not emails or not isinstance(emails, list):
            return jsonify({"status": "error", "message": "Debes proporcionar al menos un correo."}), 400

        force_2fa = bool(data.get("mark_2fa"))
        from app.utils.allowed_email import canonical_stored_email
        normalized_new_emails = sorted(
            {
                em
                for e in emails
                if isinstance(e, str)
                for em in [canonical_stored_email(e, force_2fa=force_2fa)]
                if em
            }
        )
        if not normalized_new_emails:
            return jsonify({"status": "error", "message": "No se encontraron correos válidos."}), 400

        added_count = 0
        skipped_count = 0
        errors = []
        users_unique = []
        users_regular = []

        for raw_id in user_ids:
            try:
                uid = int(raw_id)
            except (TypeError, ValueError):
                errors.append(f"Usuario {raw_id} no válido")
                continue
            user = User.query.get(uid)
            if not user:
                errors.append(f"Usuario {raw_id} no encontrado")
                continue
            if user.parent_id is not None:
                errors.append(f"Usuario {user.username} no es principal")
                continue
            if getattr(user, "unique_allowed_emails", False):
                users_unique.append(user)
            else:
                users_regular.append(user)

        if not users_unique and not users_regular:
            return jsonify({
                "status": "error",
                "message": "Ningún usuario principal válido en la selección.",
                "errors": errors or None,
            }), 400

        selected_ids = {u.id for u in users_unique + users_regular}
        # El correo pasa a los elegidos: se suelta de quienes lo tenían en exclusivo.
        removed_from_unique = _release_unique_holders(
            normalized_new_emails, keep_principal_ids=selected_ids
        )

        def _add_emails_to_user(user, emails_for_user):
            nonlocal added_count, skipped_count
            current_rows = list(user.allowed_email_entries.all()) if user.allowed_email_entries else []
            by_base = {}
            for row in current_rows:
                base = normalize_allowed_email(row.email)
                if base:
                    by_base[base] = row
            for email_lower in emails_for_user:
                base = normalize_allowed_email(email_lower)
                existing = by_base.get(base) if base else None
                if existing is not None:
                    if email_lower.endswith(' (2fa)') and not (existing.email or '').lower().endswith(' (2fa)'):
                        existing.email = email_lower
                        added_count += 1
                    else:
                        skipped_count += 1
                    continue
                row = AllowedEmail(user_id=user.id, email=email_lower)
                db.session.add(row)
                if base:
                    by_base[base] = row
                added_count += 1

        for user in users_unique + users_regular:
            _add_emails_to_user(user, normalized_new_emails)

        removed_elsewhere = removed_from_unique
        for user in users_unique:
            removed_elsewhere += _claim_unique_allowed_emails(user, normalized_new_emails)

        db.session.commit()

        parts = [f"Correos añadidos correctamente a {len(users_unique) + len(users_regular)} usuario(s)."]
        if removed_elsewhere:
            parts.append(
                f"Quitados de usuarios con correos únicos: {removed_elsewhere}."
            )

        return jsonify({
            "status": "ok",
            "message": " ".join(parts),
            "added_count": added_count,
            "skipped_count": skipped_count,
            "skipped_unique": 0,
            "removed_elsewhere": removed_elsewhere,
            "errors": errors if errors else None
        })

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al añadir correos masivamente: {e}", exc_info=True)
        return jsonify({"status": "error", "message": f"Error interno: {str(e)}"}), 500


@admin_bp.route("/add_allowed_emails_ajax", methods=["POST"])
@admin_required
def add_allowed_emails_ajax():
    """
    Añade una lista de nuevos correos permitidos para un usuario principal.
    Evita añadir duplicados si ya existen para ESE usuario.
    """
    data = request.get_json()
    user_id = data.get("user_id")
    emails_to_add = data.get("emails", [])

    if not user_id or not emails_to_add:
        return jsonify({"status":"error","message":"Faltan datos (user_id o lista de emails)."}), 400
        
    user = User.query.get_or_404(user_id)
    if user.parent_id is not None: 
        return jsonify({"status": "error", "message": "Usuario no es principal"}), 403

    force_2fa = bool(data.get("mark_2fa"))
    from app.utils.allowed_email import canonical_stored_email
    normalized_new_emails = sorted(
        {
            em
            for e in emails_to_add
            if isinstance(e, str)
            for em in [canonical_stored_email(e, force_2fa=force_2fa)]
            if em
        }
    )
    
    if not normalized_new_emails:
        return jsonify({"status":"ok", "added_count": 0, "message":"No emails válidos para añadir."})

    # Obtener los emails que YA existen para este usuario para evitar IntegrityError
    current_rows = list(user.allowed_email_entries.all())
    by_base = {}
    for row in current_rows:
        base = normalize_allowed_email(row.email)
        if base:
            by_base[base] = row
    actually_added_count = 0
    for email in normalized_new_emails:
        base = normalize_allowed_email(email)
        existing = by_base.get(base) if base else None
        if existing is not None:
            if email.endswith(' (2fa)') and not (existing.email or '').lower().endswith(' (2fa)'):
                existing.email = email
                actually_added_count += 1
            continue
        row = AllowedEmail(user_id=user_id, email=email)
        db.session.add(row)
        if base:
            by_base[base] = row
        actually_added_count += 1
    if actually_added_count == 0:
        return jsonify({"status":"ok", "added_count": 0, "message":"Todos los correos proporcionados ya existían."})

    # Aunque este usuario no tenga correos únicos, el correo deja de estar
    # en los otros que sí lo tenían marcado (1, 2, 3 o más).
    removed_elsewhere = _release_unique_holders(
        normalized_new_emails, keep_principal_ids={user.id}
    )
    if getattr(user, "unique_allowed_emails", False):
        # Incluye también los que ya tenía: al añadir con exclusividad, reclama todos los enviados
        removed_elsewhere += _claim_unique_allowed_emails(user, normalized_new_emails)
    
    try:
        db.session.commit()

        return jsonify({
            "status": "ok",
            "added_count": actually_added_count,
            "removed_elsewhere": removed_elsewhere,
        })
    except Exception as e: # Capturar otros posibles errores
        db.session.rollback()
        current_app.logger.error(f"Error en bulk insert para añadir correos a user {user_id}: {e}")
        return jsonify({"status":"error","message":"Error al guardar los nuevos correos."}), 500


@admin_bp.route("/toggle_unique_allowed_emails_ajax", methods=["POST"])
@admin_required
def toggle_unique_allowed_emails_ajax():
    """
    Activa/desactiva correos únicos para un usuario principal (guardado inmediato).
    La exclusividad solo se aplica al añadir correos de forma manual; no toca licencias.
    """
    data = request.get_json() or {}
    user_id = data.get("user_id")
    enabled = bool(data.get("enabled"))

    if not user_id:
        return jsonify({"status": "error", "message": "Falta user_id."}), 400

    user = User.query.get_or_404(user_id)
    if user.parent_id is not None:
        return jsonify({"status": "error", "message": "Solo aplica a usuarios principales."}), 403

    user.unique_allowed_emails = enabled

    try:
        db.session.commit()
        msg = (
            "Correos únicos activados. Al añadir correos manualmente se quitarán de otros clientes."
            if enabled
            else "Correos únicos desactivados."
        )
        return jsonify({
            "status": "ok",
            "unique_allowed_emails": bool(user.unique_allowed_emails),
            "removed_elsewhere": 0,
            "message": msg,
        })
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error toggle unique_allowed_emails user {user_id}: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "No se pudo guardar el cambio."}), 500


@admin_bp.route("/delete_all_allowed_emails_ajax", methods=["POST"])
@admin_required
def delete_all_allowed_emails_ajax():
    """
    Elimina TODOS los correos permitidos para un usuario principal
    Y TAMBIÉN elimina TODOS los correos de sus sub-usuarios.
    """
    data = request.get_json()
    user_id = data.get("user_id")

    if not user_id:
        return jsonify({"status":"error","message":"Falta user_id."}), 400
        
    user = User.query.get_or_404(user_id)
    if user.parent_id is not None: 
        return jsonify({"status": "error", "message": "Usuario no es principal"}), 403

    # --- Obtener IDs de sub-usuarios ---    
    subuser_ids = [sub.id for sub in user.subusers] # CORREGIDO: Usar subusers
    # -----------------------------------

    try:
        # Eliminar del padre
        deleted_count_parent = AllowedEmail.query.filter_by(user_id=user_id).delete()
        
        # Eliminar de TODOS los sub-usuarios
        deleted_count_subusers = 0
        if subuser_ids:
            deleted_count_subusers = AllowedEmail.query.filter(
                AllowedEmail.user_id.in_(subuser_ids)
            ).delete(synchronize_session=False)
            
        db.session.commit()

        # Devolver el conteo del padre podría ser útil para el frontend
        return jsonify({"status":"ok", "deleted_count_parent": deleted_count_parent})

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al eliminar TODOS los correos para user {user_id} y/o sus sub-usuarios: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error interno al eliminar todos los correos."}), 500


# ============ Manejo de Regex/Filter que el usuario principal puede usar ============
@admin_bp.route("/list_regex_ajax", methods=["GET"])
@admin_required
def list_regex_ajax():
    """
    Lista los regex globales, marcando cuáles tiene "allowed" un usuario principal.
    """
    try:
        user_id = request.args.get("user_id", type=int)
        if not user_id:
            return jsonify({"status":"error","message":"Falta user_id"}),400

        user = User.query.get_or_404(user_id)
        if user.parent_id is not None:
            return jsonify({"status":"error","message":"No es un usuario principal."}),403

        all_rx = RegexModel.query.all()
        from app.services.regex_filter_access import LOCK_USERS_MSG, blocked_ids

        blocked = blocked_ids("regex", "users", user.id)
        rx_data = []
        for r in all_rx:
            is_allowed = (r in user.regexes_allowed)
            is_locked = r.id in blocked
            rx_data.append({
                "id": r.id,
                "pattern": r.pattern,
                "description": r.description or "",
                "allowed": is_allowed,
                "locked": is_locked,
                "lock_reason": "template" if is_locked else "",
                "lock_message": LOCK_USERS_MSG if is_locked else "",
            })
        return jsonify({"status":"ok","regexes":rx_data}),200
    except Exception as e:
        return jsonify({"status":"error","message":str(e)}),400


@admin_bp.route("/list_filters_ajax", methods=["GET"])
@admin_required
def list_filters_ajax():
    """
    Lista los filtros globales, marcando cuáles tiene "allowed" un usuario principal.
    """
    try:
        user_id = request.args.get("user_id", type=int)
        if not user_id:
            return jsonify({"status":"error","message":"Falta user_id"}),400

        user = User.query.get_or_404(user_id)
        if user.parent_id is not None:
            return jsonify({"status":"error","message":"No es un usuario principal."}),403

        all_ft = FilterModel.query.all()
        from app.services.regex_filter_access import LOCK_USERS_MSG, blocked_ids

        blocked = blocked_ids("filter", "users", user.id)
        ft_data = []
        for f in all_ft:
            is_allowed = (f in user.filters_allowed)
            is_locked = f.id in blocked
            ft_data.append({
                "id": f.id,
                "sender": f.sender or "",
                "keyword": f.keyword or "",
                "description": f.description or "",
                "allowed": is_allowed,
                "locked": is_locked,
                "lock_reason": "template" if is_locked else "",
                "lock_message": LOCK_USERS_MSG if is_locked else "",
            })
        return jsonify({"status":"ok","filters":ft_data}),200
    except Exception as e:
        return jsonify({"status":"error","message":str(e)}),400


@admin_bp.route("/update_user_rfs_ajax", methods=["POST"])
@admin_required
def update_user_rfs_ajax():
    """
    Actualiza los Regex/Filtros permitidos para un usuario principal.
    Y PROPAGA los cambios a sus sub-usuarios (quitando los que ya no permite el padre).
    Usa un solo commit al final.
    """
    data = request.get_json()
    user_id = data.get("user_id")
    rfs_type = data.get("type") # 'regex' o 'filter'
    allowed_ids = data.get("allowed_ids", [])

    if not user_id or rfs_type not in ["regex", "filter"]:
        return jsonify({"status":"error","message":"Faltan datos o tipo inválido."}), 400

    user = User.query.get_or_404(user_id)
    if user.parent_id is not None:
        return jsonify({"status":"error","message":"Solo aplica a usuarios principales."}), 403

    try:

        # Determinar el modelo y la relación a actualizar
        if rfs_type == "regex":
            model_class = RegexModel
            relationship_attr = "regexes_allowed"
        else:
            model_class = FilterModel
            relationship_attr = "filters_allowed"

        # Obtener la relación del usuario padre
        parent_relationship = getattr(user, relationship_attr)

        # 1. Obtener los NUEVOS objetos permitidos para el padre
        from app.services.regex_filter_access import drop_blocked_new_ids

        kind = "regex" if rfs_type == "regex" else "filter"
        current_ids = {entity.id for entity in parent_relationship}
        incoming_ids = set()
        for raw in allowed_ids or []:
            try:
                incoming_ids.add(int(raw))
            except (TypeError, ValueError):
                continue
        allowed_ids = list(drop_blocked_new_ids(kind, "users", user.id, incoming_ids, current_ids))
        if allowed_ids:
            new_allowed_entities = model_class.query.filter(model_class.id.in_(allowed_ids)).all()
        else:
            new_allowed_entities = []
        # Convertir a set de IDs para comparación rápida
        new_allowed_ids_set = {entity.id for entity in new_allowed_entities}

        # 2. Actualizar relación del padre (limpiar y añadir los nuevos)
        # Es más eficiente trabajar directamente con la colección que clear/append
        parent_relationship[:] = new_allowed_entities


        # 3. PROPAGAR CAMBIOS A SUB-USUARIOS (SI ES PADRE)
        if user.subusers: # user.parent_id ya sabemos que es None por chequeo inicial

            for sub_user in user.subusers:
                # Aplicar la misma lista de permitidos del padre al hijo
                sub_relationship = getattr(sub_user, relationship_attr)
                sub_relationship[:] = new_allowed_entities
                
        # --- FIN PROPAGACIÓN --- 

        # 4. Invalidar sesión si es necesario (en sesión)
        admin_username = current_app.config.get("ADMIN_USER", "admin")
        if session.get("username") != admin_username:
            user.user_session_rev_count += 1


        # 5. Commit único para todos los cambios (padre y sub-usuarios)

        db.session.commit()


        return jsonify({"status":"ok"})

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar permisos '{rfs_type}' para user {user_id}: {e}", exc_info=True)
        return jsonify({"status":"error","message":"Error interno al actualizar permisos."}), 500


# ============ FIN Manejo Regex/Filter Usuario Principal ============

@admin_bp.route("/users/<int:user_id>/associated_products_ajax", methods=["GET", "POST"])
@admin_required
def associated_products_ajax(user_id):
    """Ver en tienda por usuario. El precio lo pone Roles, sin descuento adicional."""
    from app.store.models import Product
    from sqlalchemy.orm.attributes import flag_modified

    user = User.query.get(user_id)
    if not user or user.parent_id is not None:
        return jsonify({"status": "error", "message": "Usuario no encontrado."}), 404
    prices = user.user_prices if isinstance(user.user_prices, dict) else {}
    tipo = prices.get("tipo_precio")
    if tipo not in ("USD", "COP"):
        return jsonify({"status": "error", "message": "Activa USD o COP para asociar productos."}), 400
    products = Product.query.filter_by(enabled=True).order_by(Product.name.asc()).all()
    if "productos_permitidos" in prices:
        allowed = set()
        for pid in prices.get("productos_permitidos") or []:
            try:
                allowed.add(int(pid))
            except (TypeError, ValueError):
                continue
    else:
        allowed = {p.id for p in products}
    if request.method == "GET":
        return jsonify({
            "status": "ok",
            "username": user.username,
            "products": [
                {"id": p.id, "name": p.name, "visible": p.id in allowed}
                for p in products
            ],
        })
    if user.global_role_id:
        return jsonify({"status": "error", "message": "Este usuario tiene rol. Los productos los define el rol."}), 400
    data = request.get_json(silent=True) or {}
    raw_ids = data.get("productos_permitidos") or []
    valid_ids = {p.id for p in products}
    chosen = []
    for pid in raw_ids:
        try:
            ipid = int(pid)
        except (TypeError, ValueError):
            continue
        if ipid in valid_ids:
            chosen.append(ipid)
    new_prices = dict(prices)
    new_prices["productos_permitidos"] = chosen
    try:
        prev = int(new_prices.get("catalog_revision") or 0)
    except (TypeError, ValueError):
        prev = 0
    new_prices["catalog_revision"] = prev + 1
    user.user_prices = new_prices
    flag_modified(user, "user_prices")
    db.session.commit()
    return jsonify({"status": "ok", "productos_permitidos": chosen})


@admin_bp.route("/manage_permissions", methods=["GET"])
@admin_required
def manage_permissions_page():
    """La gestión quedó en Usuarios, siempre escondida hasta que se abre."""
    return redirect(url_for("admin_bp.usuarios_page"))


@admin_bp.route("/api/user-global-role", methods=["POST"])
@admin_required
def set_user_global_role():
    from app.store.global_roles import GlobalRole, ensure_global_roles_schema

    ensure_global_roles_schema()
    data = request.get_json(silent=True) or {}
    user = User.query.get(data.get("user_id"))
    if user is None:
        return jsonify({"status": "error", "message": "Usuario no encontrado."}), 404
    raw_role = data.get("global_role_id")
    if raw_role in (None, "", 0, "0"):
        user.global_role_id = None
    else:
        try:
            role_id = int(raw_role)
        except (TypeError, ValueError):
            return jsonify({"status": "error", "message": "El rol no es válido."}), 400
        if GlobalRole.query.get(role_id) is None:
            return jsonify({"status": "error", "message": "Ese rol no existe."}), 400
        user.global_role_id = role_id
    db.session.commit()
    return jsonify({"status": "ok", "global_role_id": user.global_role_id})


@admin_bp.route("/api/global-roles", methods=["GET", "POST"])
@admin_required
def global_roles_api():
    from app.store.global_roles import GlobalRole, ensure_global_roles_schema

    ensure_global_roles_schema()
    if request.method == "GET":
        roles = GlobalRole.query.order_by(GlobalRole.id.asc()).all()
        return jsonify({
            "status": "ok",
            "roles": [{
                "id": role.id,
                "name": role.name,
                "tipo_ready": bool(role.tipo_ready),
                "roles_ready": bool(role.roles_ready),
                "ready": bool(role.tipo_ready) and bool(role.roles_ready),
            } for role in roles],
        })
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    if not name:
        return jsonify({"status": "error", "message": "Escribe el nombre del rol."}), 400
    if len(name) > 80:
        return jsonify({"status": "error", "message": "El nombre es demasiado largo."}), 400
    exists = GlobalRole.query.filter(db.func.lower(GlobalRole.name) == name.lower()).first()
    if exists:
        return jsonify({"status": "error", "message": "Ese rol ya existe."}), 400
    role = GlobalRole(name=name)
    db.session.add(role)
    db.session.commit()
    return jsonify({"status": "ok", "role": {"id": role.id, "name": role.name}})


def _apply_global_role_settings(role, users):
    """Copia la configuración del rol. Si cambia la moneda, liquida la deuda de licencias."""
    import time
    from flask import current_app
    from sqlalchemy.orm.attributes import flag_modified
    from app.store.global_roles import read_role_settings

    settings = read_role_settings(role)
    member_ids = []
    for user in users:
        if user is None or user.parent_id is not None:
            continue
        member_ids.append(user.id)
        prices = dict(user.user_prices) if isinstance(user.user_prices, dict) else {}
        old_tipo = str(prices.get('tipo_precio') or '').strip().upper()
        if old_tipo not in ('USD', 'COP'):
            old_tipo = ''
        tipo = settings.get('tipo_precio')
        if tipo in ('USD', 'COP') and old_tipo and tipo != old_tipo:
            try:
                saldo_lic = float(getattr(user, 'saldo', 0) or 0)
            except (TypeError, ValueError):
                saldo_lic = 0.0
            if abs(saldo_lic) > 1e-9:
                user.saldo = 0
                current_app.logger.info(
                    "rol %s cambia %s→%s usuario %s: saldo licencias %.2f liquidado a 0",
                    getattr(role, 'name', role.id),
                    old_tipo,
                    tipo,
                    user.username,
                    saldo_lic,
                )
            if user.id:
                from app.store.routes import _renewal_release_all_reservations_for_user
                _renewal_release_all_reservations_for_user(user.id)
            prices['tipo_precio_revision'] = int(time.time())
        if tipo in ('USD', 'COP'):
            prices['tipo_precio'] = tipo
        for key in ('soporte_licencias', 'recarga_automatica', 'proveedor', 'reserva_otro_dia'):
            if settings.get(key):
                prices[key] = True
            else:
                prices.pop(key, None)
        if settings.get('productos_permitidos') is not None:
            prices['productos_permitidos'] = list(settings['productos_permitidos'])
        user.user_prices = prices
        flag_modified(user, 'user_prices')
        old_sub = bool(user.can_create_subusers)
        user.can_create_subusers = bool(settings.get('can_create_subusers'))
        if not old_sub and user.can_create_subusers:
            user.default_regexes_for_subusers = list(user.regexes_allowed or [])
            user.default_filters_for_subusers = list(user.filters_allowed or [])
    _sync_role_tool_access(settings, [user for user in users if user and user.id in set(member_ids)])


def _sync_role_tool_access(settings, grant_users, revoke_users=None):
    """Suma o quita usuarios en herramientas. La relación es dinámica: no se reemplaza la lista."""
    if not settings or settings.get('tools') is None:
        return
    from app.store.models import ApiInfo, HtmlInfo, ToolInfo, YouTubeListing

    selected = {(item['type'], int(item['id'])) for item in settings['tools']}
    catalogs = (
        ('tool', ToolInfo, 'usuarios_vinculados'),
        ('html', HtmlInfo, 'users'),
        ('youtube', YouTubeListing, 'users'),
        ('api', ApiInfo, 'users'),
    )
    grant_users = [user for user in grant_users if user is not None]
    revoke_users = [user for user in (revoke_users or []) if user is not None]
    if not grant_users and not revoke_users:
        return
    for kind, model, attr in catalogs:
        for resource in model.query.all():
            rel = getattr(resource, attr)
            linked = {user.id for user in rel.all()}
            want = (kind, int(resource.id)) in selected
            for user in grant_users:
                if want and user.id not in linked:
                    rel.append(user)
                    linked.add(user.id)
                elif not want and user.id in linked:
                    rel.remove(user)
                    linked.discard(user.id)
            if want:
                for user in revoke_users:
                    if user.id in linked:
                        rel.remove(user)
                        linked.discard(user.id)


@admin_bp.route("/api/global-roles/<int:role_id>/settings", methods=["GET", "POST"])
@admin_required
def global_role_settings_api(role_id):
    import json
    from app.store.global_roles import GlobalRole, ensure_global_roles_schema, read_role_settings

    ensure_global_roles_schema()
    role = GlobalRole.query.get(role_id)
    if role is None:
        return jsonify({"status": "error", "message": "Ese rol no existe."}), 404
    if request.method == "GET":
        return jsonify({"status": "ok", "settings": read_role_settings(role), "ready": bool(role.tipo_ready and role.roles_ready)})
    data = request.get_json(silent=True) or {}
    tipo = str(data.get("tipo_precio") or "").strip().upper()
    if tipo not in ("USD", "COP"):
        return jsonify({"status": "error", "message": "Elige USD o COP para guardar el rol."}), 400
    settings = read_role_settings(role)
    settings["tipo_precio"] = tipo
    for key in ("soporte_licencias", "recarga_automatica", "proveedor", "reserva_otro_dia", "can_create_subusers"):
        if key in data:
            settings[key] = bool(data.get(key))
    if data.get("productos_permitidos") is not None:
        chosen = []
        for pid in data.get("productos_permitidos") or []:
            try:
                chosen.append(int(pid))
            except (TypeError, ValueError):
                continue
        settings["productos_permitidos"] = chosen
    if data.get("tools") is not None:
        tools = []
        for item in data.get("tools") or []:
            if not isinstance(item, dict):
                continue
            kind = str(item.get("type") or "").strip()
            try:
                rid = int(item.get("id"))
            except (TypeError, ValueError):
                continue
            if kind:
                tools.append({"id": rid, "type": kind})
        settings["tools"] = tools
    role.settings_json = json.dumps(settings)
    role.tipo_ready = True
    role.roles_ready = True
    members = User.query.filter(User.global_role_id == role.id, User.parent_id.is_(None)).all()
    _apply_global_role_settings(role, members)
    db.session.commit()
    return jsonify({"status": "ok", "settings": settings, "ready": True})


@admin_bp.route("/api/global-roles/<int:role_id>/members", methods=["GET", "POST"])
@admin_required
def global_role_members_api(role_id):
    from app.store.global_roles import GlobalRole, ensure_global_roles_schema

    ensure_global_roles_schema()
    role = GlobalRole.query.get(role_id)
    if role is None:
        return jsonify({"status": "error", "message": "Ese rol no existe."}), 404
    admin_name = current_app.config.get("ADMIN_USER", "admin")
    principals = (
        User.query.filter(User.parent_id.is_(None), User.username != admin_name)
        .order_by(User.username.asc())
        .all()
    )
    if request.method == "GET":
        return jsonify({
            "status": "ok",
            "users": [{
                "id": user.id,
                "username": user.username,
                "checked": user.global_role_id == role.id,
            } for user in principals],
        })
    data = request.get_json(silent=True) or {}
    wanted = set()
    for raw in data.get("user_ids") or []:
        try:
            wanted.add(int(raw))
        except (TypeError, ValueError):
            continue
    allowed = {user.id: user for user in principals}
    removed = [user for user in principals if user.global_role_id == role.id and user.id not in wanted]
    for user in principals:
        if user.id in wanted:
            user.global_role_id = role.id
        elif user.global_role_id == role.id:
            user.global_role_id = None
    chosen = [allowed[uid] for uid in wanted if uid in allowed]
    if role.tipo_ready and role.roles_ready:
        _apply_global_role_settings(role, chosen)
        from app.store.global_roles import read_role_settings
        _sync_role_tool_access(read_role_settings(role), [], removed)
    db.session.commit()
    return jsonify({"status": "ok", "count": len(chosen)})


@admin_bp.route("/api/global-role-products", methods=["GET"])
@admin_required
def global_role_products_api():
    from app.store.global_roles import GlobalRoleProduct, ensure_global_roles_schema, _money
    from app.store.models import Product

    ensure_global_roles_schema()
    overrides = {row.product_id: row for row in GlobalRoleProduct.query.all()}
    products = Product.query.filter_by(enabled=True).order_by(Product.name.asc()).all()
    payload = []
    for product in products:
        override = overrides.get(product.id)
        catalog_cop = _money(product.price_cop) or 0
        catalog_usd = _money(product.price_usd) or 0
        price_cop = _money(override.price_cop) if override and override.price_cop is not None else catalog_cop
        price_usd = _money(override.price_usd) if override and override.price_usd is not None else catalog_usd
        visible = True if override is None else bool(override.visible_in_store)
        payload.append({
            "id": product.id,
            "name": product.name,
            "price_cop": price_cop,
            "price_usd": price_usd,
            "catalog_cop": catalog_cop,
            "catalog_usd": catalog_usd,
            "visible": visible,
        })
    return jsonify({"status": "ok", "products": payload})


@admin_bp.route("/api/global-role-products/<int:product_id>", methods=["POST"])
@admin_required
def global_role_product_save_api(product_id):
    from app.store.global_roles import GlobalRoleProduct, ensure_global_roles_schema, parse_price
    from app.store.models import Product

    ensure_global_roles_schema()
    product = Product.query.get(product_id)
    if not product or not product.enabled:
        return jsonify({"status": "error", "message": "Producto no encontrado."}), 404
    data = request.get_json(silent=True) or {}
    row = GlobalRoleProduct.query.get(product_id)
    if row is None:
        row = GlobalRoleProduct(product_id=product_id, visible_in_store=True)
        db.session.add(row)
    if "visible" in data:
        row.visible_in_store = bool(data.get("visible"))
    if "price_cop" in data or "price_usd" in data:
        price_cop = parse_price(data.get("price_cop"))
        price_usd = parse_price(data.get("price_usd"))
        if price_cop is None or price_usd is None:
            return jsonify({"status": "error", "message": "Escribe un precio válido."}), 400
        row.price_cop = price_cop
        row.price_usd = price_usd
    db.session.commit()
    return jsonify({"status": "ok"})

@admin_bp.route("/update_permissions_bulk_ajax", methods=["POST"])
@admin_required
def update_permissions_bulk_ajax():
    """
    Actualiza permisos de múltiples usuarios de forma masiva.
    Recibe: { "updates": [{"user_id": 1, "permissions": {"can_search_any": true, ...}}, ...] }
    """
    try:
        data = request.get_json()
        if not data or "updates" not in data:
            return jsonify({"status": "error", "message": "Formato de datos inválido"}), 400
        
        updates = data.get("updates", [])
        if not updates:
            return jsonify({"status": "error", "message": "No hay actualizaciones para aplicar"}), 400
        
        # Lista de permisos válidos
        valid_permissions = [
            'can_search_any',
            'can_create_subusers',
            'can_add_own_emails',
            'can_bulk_delete_emails',
            'can_manage_2fa_emails',
            'can_chat',
            'can_manage_subusers',
            'is_support',
            'unique_allowed_emails',
        ]
        
        updated_count = 0
        errors = []
        
        for update_data in updates:
            user_id = update_data.get("user_id")
            permissions = update_data.get("permissions", {})
            
            if not user_id:
                errors.append("user_id faltante en una actualización")
                continue
            
            # Obtener usuario
            user = User.query.get(user_id)
            if not user:
                errors.append(f"Usuario {user_id} no encontrado")
                continue
            
            # Verificar que no sea admin
            admin_username = current_app.config.get("ADMIN_USER", "admin")
            if user.username == admin_username:
                errors.append(f"No se pueden modificar permisos del usuario admin")
                continue
            
            if "global_role_id" in permissions:
                try:
                    _assign_global_role(user, permissions.get("global_role_id"))
                except ValueError as role_error:
                    errors.append(str(role_error))
                    continue

            # Guardar el estado anterior de can_create_subusers antes de actualizar
            old_can_create_subusers = user.can_create_subusers
            
            # Actualizar cada permiso válido
            for perm_key, perm_value in permissions.items():
                if perm_key == "global_role_id":
                    continue
                if perm_key in valid_permissions:
                    if perm_key == 'can_create_subusers' and user.global_role_id:
                        continue
                    # Convertir a boolean
                    bool_value = bool(perm_value) if perm_value is not None else False
                    setattr(user, perm_key, bool_value)
                else:
                    errors.append(f"Permiso inválido: {perm_key}")
            
            # ✅ REGLA: Si is_support es True, forzar can_chat y can_manage_subusers a False
            if user.is_support:
                user.can_chat = False
                user.can_manage_subusers = False
            
            # ✅ INICIALIZAR DEFAULTS: Si se activa can_create_subusers por primera vez,
            # copiar todos los regex y filtros permitidos a los defaults
            if not old_can_create_subusers and user.can_create_subusers:
                # Cargar relaciones necesarias con selectinload
                from sqlalchemy.orm import selectinload
                user_with_relations = User.query.options(
                    selectinload(User.regexes_allowed),
                    selectinload(User.filters_allowed)
                ).get(user_id)
                
                if user_with_relations:
                    # Copiar regex y filtros permitidos a los defaults
                    user_with_relations.default_regexes_for_subusers = list(user_with_relations.regexes_allowed)
                    user_with_relations.default_filters_for_subusers = list(user_with_relations.filters_allowed)
                    # Actualizar la referencia del usuario en el loop
                    user = user_with_relations
            
            updated_count += 1
        
        # Guardar cambios en la base de datos
        try:
            db.session.commit()
            message = f"Se actualizaron {updated_count} usuario(s)"
            if errors:
                message += f". Advertencias: {len(errors)}"
            return jsonify({
                "status": "ok",
                "message": message,
                "updated_count": updated_count,
                "errors": errors if errors else None
            })
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(f"Error al guardar permisos: {e}", exc_info=True)
            return jsonify({
                "status": "error",
                "message": f"Error al guardar en la base de datos: {str(e)}"
            }), 500
        
    except Exception as e:
        current_app.logger.error(f"Error en update_permissions_bulk_ajax: {e}", exc_info=True)
        return jsonify({
            "status": "error",
            "message": f"Error interno: {str(e)}"
        }), 500

@admin_bp.route("/list_allowed_emails_paginated", methods=["GET"])
@admin_required
def list_allowed_emails_paginated():
    """
    Devuelve una lista paginada de correos permitidos para un usuario principal.
    """
    user_id = request.args.get("user_id", type=int)
    page = request.args.get("page", 1, type=int)
    per_page = request.args.get("per_page", 30, type=int) # Default 30

    if not user_id:
        return jsonify({"status":"error","message":"Falta user_id."}), 400

    user = User.query.get_or_404(user_id)
    if user.parent_id is not None: 
        return jsonify({"status": "error", "message": "Usuario no es principal"}), 403

    # Validar per_page, si se pide "Todos", usar un número muy grande
    if per_page == -1: # Usamos -1 para indicar "Todos"
        per_page = user.allowed_email_entries.count() + 1 # +1 por si acaso
        if per_page == 1: per_page = 10 # Evitar per_page=0 o 1 si no hay emails
        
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
            "per_page": pagination.per_page if per_page > 0 else -1, # Devolver -1 si es "Todos"
            "total_pages": pagination.pages,
            "total_items": pagination.total,
            "has_prev": pagination.has_prev,
            "has_next": pagination.has_next
        }
    })

@admin_bp.route("/get_tools_resources_ajax", methods=["GET"])
@admin_required
def get_tools_resources_ajax():
    """
    Recursos de herramientas (título y usuarios vinculados) sin cargar el texto
    completo de cada recurso. Una consulta por tipo, no una por fila.
    """
    try:
        from collections import defaultdict

        from app.store.models import (
            ApiInfo,
            HtmlInfo,
            ToolInfo,
            YouTubeListing,
            apiinfo_users,
            htmlinfo_users,
            toolinfo_users,
            youtube_listing_users,
        )

        def user_ids_by(table, parent_column):
            grouped = defaultdict(list)
            rows = db.session.query(table.c[parent_column], table.c.user_id).all()
            for parent_id, user_id in rows:
                grouped[parent_id].append(user_id)
            return grouped

        tool_users = user_ids_by(toolinfo_users, "toolinfo_id")
        html_users = user_ids_by(htmlinfo_users, "htmlinfo_id")
        youtube_users = user_ids_by(youtube_listing_users, "youtube_listing_id")
        api_users = user_ids_by(apiinfo_users, "apiinfo_id")

        resources = []
        for tool_id, title, enabled in (
            db.session.query(ToolInfo.id, ToolInfo.title, ToolInfo.enabled)
            .order_by(ToolInfo.id.desc())
            .all()
        ):
            resources.append({
                "id": tool_id,
                "type": "tool",
                "title": title,
                "category": "Información añadida",
                "enabled": enabled,
                "user_ids": tool_users.get(tool_id, []),
            })
        for html_id, title, enabled in (
            db.session.query(HtmlInfo.id, HtmlInfo.title, HtmlInfo.enabled)
            .order_by(HtmlInfo.id.desc())
            .all()
        ):
            resources.append({
                "id": html_id,
                "type": "html",
                "title": title,
                "category": "HTML añadidos",
                "enabled": enabled,
                "user_ids": html_users.get(html_id, []),
            })
        for yt_id, title, enabled in (
            db.session.query(YouTubeListing.id, YouTubeListing.title, YouTubeListing.enabled)
            .order_by(YouTubeListing.id.desc())
            .all()
        ):
            resources.append({
                "id": yt_id,
                "type": "youtube",
                "title": title,
                "category": "Listado de YouTube",
                "enabled": enabled,
                "user_ids": youtube_users.get(yt_id, []),
            })

        return jsonify({
            "status": "ok",
            "resources": resources
        })
        
    except Exception as e:
        current_app.logger.error(f"Error en get_tools_resources_ajax: {e}", exc_info=True)
        return jsonify({
            "status": "error",
            "message": f"Error interno: {str(e)}"
        }), 500

@admin_bp.route("/update_tools_resources_permissions_ajax", methods=["POST"])
@admin_required
def update_tools_resources_permissions_ajax():
    """
    Actualiza los permisos de acceso a recursos de herramientas admin.
    Recibe: { "updates": [{"resource_id": 1, "resource_type": "tool", "user_ids": [1, 2, 3]}, ...] }
    """
    try:
        from app.store.models import ToolInfo, HtmlInfo, YouTubeListing, ApiInfo
        
        data = request.get_json()
        if not data or "updates" not in data:
            return jsonify({"status": "error", "message": "Formato de datos inválido"}), 400
        
        updates = data.get("updates", [])
        if not updates:
            return jsonify({"status": "error", "message": "No hay actualizaciones para aplicar"}), 400
        
        updated_count = 0
        errors = []
        
        for update_data in updates:
            resource_id = update_data.get("resource_id")
            resource_type = update_data.get("resource_type")
            user_ids = update_data.get("user_ids", [])
            
            if not resource_id or not resource_type:
                errors.append("resource_id o resource_type faltante en una actualización")
                continue
            
            try:
                # Obtener usuarios
                users = User.query.filter(User.id.in_(user_ids)).all() if user_ids else []
                from app.store.global_roles import freeze_role_user_links
                current_linked = []
                if resource_type == "tool":
                    resource_lookup = ToolInfo.query.get(resource_id)
                    current_linked = resource_lookup.usuarios_vinculados.all() if resource_lookup else []
                elif resource_type == "html":
                    resource_lookup = HtmlInfo.query.get(resource_id)
                    current_linked = list(resource_lookup.users) if resource_lookup else []
                elif resource_type == "youtube":
                    resource_lookup = YouTubeListing.query.get(resource_id)
                    current_linked = list(resource_lookup.users) if resource_lookup else []
                elif resource_type == "api":
                    resource_lookup = ApiInfo.query.get(resource_id)
                    current_linked = list(resource_lookup.users) if resource_lookup else []
                kept_ids = freeze_role_user_links(user_ids, current_linked)
                users = User.query.filter(User.id.in_(kept_ids)).all() if kept_ids else []
                
                # Actualizar según el tipo de recurso
                if resource_type == "tool":
                    resource = ToolInfo.query.get(resource_id)
                    if not resource:
                        errors.append(f"ToolInfo {resource_id} no encontrado")
                        continue
                    resource.usuarios_vinculados = users
                    
                elif resource_type == "html":
                    resource = HtmlInfo.query.get(resource_id)
                    if not resource:
                        errors.append(f"HtmlInfo {resource_id} no encontrado")
                        continue
                    resource.users = users
                    
                elif resource_type == "youtube":
                    resource = YouTubeListing.query.get(resource_id)
                    if not resource:
                        errors.append(f"YouTubeListing {resource_id} no encontrado")
                        continue
                    resource.users = users
                    
                elif resource_type == "api":
                    resource = ApiInfo.query.get(resource_id)
                    if not resource:
                        errors.append(f"ApiInfo {resource_id} no encontrado")
                        continue
                    resource.users = users
                    
                else:
                    errors.append(f"Tipo de recurso inválido: {resource_type}")
                    continue
                
                updated_count += 1
                
            except Exception as e:
                errors.append(f"Error al actualizar recurso {resource_id}: {str(e)}")
                continue
        
        # Guardar cambios en la base de datos
        try:
            db.session.commit()
            message = f"Se actualizaron {updated_count} recurso(s)"
            if errors:
                message += f". Advertencias: {len(errors)}"
            return jsonify({
                "status": "ok",
                "message": message,
                "updated_count": updated_count,
                "errors": errors if errors else None
            })
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(f"Error al guardar permisos de recursos: {e}", exc_info=True)
            return jsonify({
                "status": "error",
                "message": f"Error al guardar en la base de datos: {str(e)}"
            }), 500
        
    except Exception as e:
        current_app.logger.error(f"Error en update_tools_resources_permissions_ajax: {e}", exc_info=True)
        return jsonify({
            "status": "error",
            "message": f"Error interno: {str(e)}"
        }), 500


def _normalize_user_prices_compare_fields(user_prices):
    """Campos comparables de user_prices para detectar cambios reales."""
    up = user_prices or {}
    result = {
        "tipo_precio": str(up.get("tipo_precio") or "").strip().upper() or None,
        "soporte_licencias": bool(up.get("soporte_licencias")),
        "puede_tener_deuda": bool(up.get("puede_tener_deuda")),
        "recarga_automatica": bool(up.get("recarga_automatica")),
        "proveedor": bool(up.get("proveedor")),
        "reserva_otro_dia": bool(up.get("reserva_otro_dia")),
        "limite_deuda_usd": None,
        "limite_deuda_cop": None,
    }
    if result["puede_tener_deuda"]:
        for key in ("limite_deuda_usd", "limite_deuda_cop"):
            value = up.get(key)
            if value is None or value == "":
                result[key] = None
            else:
                try:
                    result[key] = max(0.0, float(value))
                except (TypeError, ValueError):
                    result[key] = None
    return result


@admin_bp.route("/update_user_prices_ajax", methods=["POST"])
@admin_required
def update_user_prices_ajax():
    """
    Actualiza los precios por usuario de forma masiva.
    Recibe: { "updates": [{"user_id": 1, "tipo_precio": "USD", "soporte_licencias": true|false, "puede_tener_deuda": true|false, "recarga_automatica": true|false, "proveedor": true|false }, ...] }
    """
    try:
        # Obtener el user_id del admin actual ANTES de hacer cambios
        current_admin_id = session.get("user_id")
        
        data = request.get_json()
        if not data or "updates" not in data:
            return jsonify({"status": "error", "message": "Formato de datos inválido"}), 400
        
        updates = data.get("updates", [])
        if not updates:
            return jsonify({"status": "error", "message": "No hay actualizaciones para aplicar"}), 400
        
        updated_count = 0
        errors = []
        needs_confirmation = []

        for update_data in updates:
            user_id = update_data.get("user_id")
            if not user_id:
                errors.append("user_id faltante en una actualización")
                continue
            
            # Evitar modificar el usuario actual (admin) para prevenir problemas de sesión
            if user_id == current_admin_id:
                errors.append("No se puede modificar el tipo de precio del administrador actual")
                continue
            
            # Obtener usuario usando merge para evitar problemas de sesión
            user = User.query.get(user_id)
            if not user:
                errors.append(f"Usuario {user_id} no encontrado")
                continue
            if user.global_role_id:
                for locked_key in (
                    'tipo_precio', 'soporte_licencias', 'recarga_automatica',
                    'proveedor', 'reserva_otro_dia', 'productos_permitidos',
                ):
                    update_data.pop(locked_key, None)
            
            # Obtener tipo_precio a actualizar
            nuevo_tipo_precio = update_data.get("tipo_precio")

            old_user_prices = dict(user.user_prices) if user.user_prices else {}
            old_tipo = str(old_user_prices.get("tipo_precio") or "").strip().upper()
            if old_tipo not in ("USD", "COP"):
                old_tipo = ""

            # Preservar los campos existentes en user_prices y solo actualizar tipo_precio
            if not user.user_prices:
                user.user_prices = {}

            # Crear una copia del diccionario existente para evitar problemas con SQLAlchemy
            new_user_prices = dict(user.user_prices) if user.user_prices else {}

            new_tipo = ""
            if nuevo_tipo_precio:
                new_tipo = str(nuevo_tipo_precio).strip().upper()
                if new_tipo not in ("USD", "COP"):
                    errors.append(
                        f"Usuario {user_id}: tipo_precio inválido "
                        f"({nuevo_tipo_precio!r}); solo se acepta USD o COP"
                    )
                    continue

            tipo_precio_changed = False
            if nuevo_tipo_precio is not None:
                if old_tipo and new_tipo and old_tipo != new_tipo:
                    tipo_precio_changed = True
                elif old_tipo and not new_tipo:
                    tipo_precio_changed = True

            if tipo_precio_changed:
                # El saldo/deuda de cuenta Licencias (users.saldo) no tiene
                # moneda: quedó expresado en la moneda anterior y mezclarlo 1:1
                # con la nueva corrompe montos. Exigir confirmación del admin
                # ("este saldo desaparecerá") y liquidarlo a 0 al confirmar.
                try:
                    saldo_licencias = float(getattr(user, "saldo", 0) or 0)
                except (TypeError, ValueError):
                    saldo_licencias = 0.0
                if abs(saldo_licencias) > 1e-9:
                    if not bool(update_data.get("confirm_saldo_licencias_reset")):
                        needs_confirmation.append({
                            "user_id": int(user.id),
                            "username": user.username,
                            "saldo": round(saldo_licencias, 2),
                            "old_tipo": old_tipo,
                            "new_tipo": new_tipo,
                        })
                        continue
                    user.saldo = 0
                    current_app.logger.info(
                        "tipo_precio %s→%s usuario %s: saldo licencias %.2f "
                        "liquidado a 0 con confirmación del admin",
                        old_tipo or "—",
                        new_tipo or "—",
                        user.username,
                        saldo_licencias,
                    )

                import time

                from app.store.routes import _renewal_release_all_reservations_for_user

                _renewal_release_all_reservations_for_user(user_id)
                new_user_prices["tipo_precio_revision"] = int(time.time())

            # Actualizar tipo_precio y opcionalmente soporte_licencias.
            # Persistir siempre el valor normalizado (new_tipo): guardar el
            # crudo ('usd', ' USD ') rompía las comparaciones estrictas y
            # dejaba al usuario como "sin tipo de precio".
            if nuevo_tipo_precio:
                new_user_prices['tipo_precio'] = new_tipo
            elif 'tipo_precio' in new_user_prices:
                # Si se envía None o vacío, eliminar tipo_precio
                del new_user_prices['tipo_precio']

            if 'soporte_licencias' in update_data:
                if update_data['soporte_licencias'] is True:
                    new_user_prices['soporte_licencias'] = True
                else:
                    new_user_prices.pop('soporte_licencias', None)

            if 'puede_tener_deuda' in update_data:
                if update_data['puede_tener_deuda'] is True:
                    new_user_prices['puede_tener_deuda'] = True
                else:
                    new_user_prices.pop('puede_tener_deuda', None)
                    new_user_prices.pop('limite_deuda_usd', None)
                    new_user_prices.pop('limite_deuda_cop', None)

            if 'recarga_automatica' in update_data:
                if update_data['recarga_automatica'] is True:
                    new_user_prices['recarga_automatica'] = True
                else:
                    new_user_prices.pop('recarga_automatica', None)

            if 'proveedor' in update_data:
                if update_data['proveedor'] is True:
                    new_user_prices['proveedor'] = True
                else:
                    from app.store.proveedor_user_data import purge_proveedor_keys_from_prices

                    new_user_prices = purge_proveedor_keys_from_prices(new_user_prices, remove_flag=True)

            if 'reserva_otro_dia' in update_data:
                if update_data['reserva_otro_dia'] is True:
                    new_user_prices['reserva_otro_dia'] = True
                else:
                    new_user_prices.pop('reserva_otro_dia', None)
                    new_user_prices.pop('reserva_otro_dia_services', None)

            if 'limite_deuda_usd' in update_data:
                lim_u = update_data.get('limite_deuda_usd')
                if lim_u is None or lim_u == '':
                    new_user_prices.pop('limite_deuda_usd', None)
                else:
                    try:
                        new_user_prices['limite_deuda_usd'] = max(0.0, float(lim_u))
                    except (TypeError, ValueError):
                        pass

            if 'limite_deuda_cop' in update_data:
                lim_c = update_data.get('limite_deuda_cop')
                if lim_c is None or lim_c == '':
                    new_user_prices.pop('limite_deuda_cop', None)
                else:
                    try:
                        new_user_prices['limite_deuda_cop'] = max(0.0, float(lim_c))
                    except (TypeError, ValueError):
                        pass
            
            if _normalize_user_prices_compare_fields(old_user_prices) == _normalize_user_prices_compare_fields(new_user_prices):
                continue

            # Asignar el nuevo diccionario y marcar como modificado
            user.user_prices = new_user_prices
            from sqlalchemy.orm.attributes import flag_modified
            flag_modified(user, 'user_prices')
            updated_count += 1
        
        try:
            if updated_count == 0 and not errors:
                return jsonify({
                    "status": "ok",
                    "message": "No hay cambios para guardar",
                    "updated_count": 0,
                    "needs_confirmation": needs_confirmation or None,
                })

            db.session.commit()
            return jsonify({
                "status": "ok",
                "message": f"Se actualizaron {updated_count} usuario(s) correctamente",
                "updated_count": updated_count,
                "errors": errors if errors else None,
                "needs_confirmation": needs_confirmation or None,
            })
        except Exception as e:
            db.session.rollback()
            current_app.logger.error(f"Error al guardar precios de usuarios: {e}", exc_info=True)
            return jsonify({
                "status": "error",
                "message": f"Error al guardar en la base de datos: {str(e)}"
            }), 500
        
    except Exception as e:
        current_app.logger.error(f"Error en update_user_prices_ajax: {e}", exc_info=True)
        return jsonify({
            "status": "error",
            "message": f"Error interno: {str(e)}"
        }), 500


def _enabled_store_licenses_for_proveedor_catalog():
    """Licencias tienda habilitadas (servicios que puede vender un proveedor)."""
    from app.store.models import License, Product
    from sqlalchemy.orm import joinedload

    return (
        License.query.options(joinedload(License.product))
        .join(Product, License.product_id == Product.id)
        .filter(License.enabled.is_(True))
        .filter(Product.enabled.is_(True))
        .order_by(License.position.asc(), Product.name.asc())
        .all()
    )


def _normalize_proveedor_services_map(raw):
    """Mapa license_id (str) -> { sales_limit: int|None, warranty_days: int, sales_count: int, renew_customer: bool, renewals_count: int } (None = ilimitado)."""
    if not isinstance(raw, dict):
        return {}
    out = {}
    for key, val in raw.items():
        try:
            lid = int(key)
        except (TypeError, ValueError):
            continue
        if lid <= 0:
            continue
        limit = None
        warranty_days = 0
        sales_count = 0
        renew_customer = False
        renewals_count = 0
        if isinstance(val, dict):
            lim_raw = val.get("sales_limit")
            if lim_raw is None:
                lim_raw = val.get("limit")
            if lim_raw is not None and lim_raw != "":
                try:
                    limit = max(0, int(float(lim_raw)))
                except (TypeError, ValueError):
                    limit = None
            wd_raw = val.get("warranty_days")
            if wd_raw is None:
                wd_raw = val.get("gar")
            if wd_raw is not None and wd_raw != "":
                try:
                    warranty_days = max(0, min(3650, int(float(wd_raw))))
                except (TypeError, ValueError):
                    warranty_days = 0
            sc_raw = val.get("sales_count")
            if sc_raw is not None and sc_raw != "":
                try:
                    sales_count = max(0, int(float(sc_raw)))
                except (TypeError, ValueError):
                    sales_count = 0
            renew_customer = bool(val.get("renew_customer"))
            rc_raw = val.get("renewals_count")
            if rc_raw is not None and rc_raw != "":
                try:
                    renewals_count = max(0, int(float(rc_raw)))
                except (TypeError, ValueError):
                    renewals_count = 0
        out[str(lid)] = {
            "sales_limit": limit,
            "warranty_days": warranty_days,
            "sales_count": sales_count,
            "renew_customer": renew_customer,
            "renewals_count": renewals_count,
        }
    return out


def _proveedor_services_from_user_prices(user_prices):
    up = user_prices or {}
    return _normalize_proveedor_services_map(up.get("proveedor_services"))


def _proveedor_services_payload_for_user(user_obj):
    saved = _proveedor_services_from_user_prices(
        user_obj.user_prices if user_obj and user_obj.user_prices else {}
    )
    services = []
    for lic in _enabled_store_licenses_for_proveedor_catalog():
        prod = getattr(lic, "product", None)
        name = (prod.name if prod else None) or f"Licencia #{lic.id}"
        key = str(lic.id)
        entry = saved.get(key)
        enabled = key in saved
        limit = entry.get("sales_limit") if entry else None
        services.append(
            {
                "license_id": lic.id,
                "product_id": lic.product_id,
                "name": name,
                "enabled": enabled,
                "sales_limit": limit,
                "renew_customer": bool(entry.get("renew_customer")) if entry else False,
            }
        )
    return services


@admin_bp.route("/user_proveedor_services_ajax", methods=["GET"])
@admin_required
def user_proveedor_services_ajax_get():
    """Servicios (licencias tienda) configurables para un proveedor."""
    try:
        user_id = request.args.get("user_id", type=int)
        if not user_id:
            return jsonify({"status": "error", "message": "user_id requerido"}), 400
        user = User.query.get(user_id)
        if not user:
            return jsonify({"status": "error", "message": "Usuario no encontrado"}), 404
        if user.parent_id:
            return jsonify({"status": "error", "message": "Solo usuarios principales"}), 400
        return jsonify(
            {
                "status": "ok",
                "user_id": user.id,
                "username": user.username,
                "proveedor": bool((user.user_prices or {}).get("proveedor")),
                "services": _proveedor_services_payload_for_user(user),
            }
        )
    except Exception as e:
        current_app.logger.error(f"Error en user_proveedor_services_ajax GET: {e}", exc_info=True)
        return jsonify({"status": "error", "message": f"Error interno: {str(e)}"}), 500


@admin_bp.route("/user_proveedor_services_ajax", methods=["POST"])
@admin_required
def user_proveedor_services_ajax_post():
    """Guarda qué servicios puede vender el proveedor y límite de ventas por servicio."""
    try:
        data = request.get_json() or {}
        user_id = data.get("user_id")
        if not user_id:
            return jsonify({"status": "error", "message": "user_id requerido"}), 400
        user = User.query.get(int(user_id))
        if not user:
            return jsonify({"status": "error", "message": "Usuario no encontrado"}), 404
        if user.parent_id:
            return jsonify({"status": "error", "message": "Solo usuarios principales"}), 400

        catalog_ids = {lic.id for lic in _enabled_store_licenses_for_proveedor_catalog()}
        existing_map = _proveedor_services_from_user_prices(user.user_prices)
        incoming = data.get("services")
        if not isinstance(incoming, list):
            return jsonify({"status": "error", "message": "Formato services inválido"}), 400

        new_map = {}
        for item in incoming:
            if not isinstance(item, dict):
                continue
            if not item.get("enabled"):
                continue
            try:
                lid = int(item.get("license_id"))
            except (TypeError, ValueError):
                continue
            if lid not in catalog_ids:
                continue
            limit = None
            lim_raw = item.get("sales_limit")
            if lim_raw is not None and lim_raw != "":
                try:
                    limit = max(0, int(float(lim_raw)))
                except (TypeError, ValueError):
                    limit = None
            prev = existing_map.get(str(lid)) or {}
            prev_wd = prev.get("warranty_days")
            if prev_wd is None:
                prev_wd = prev.get("gar")
            try:
                warranty_days = max(0, min(3650, int(float(prev_wd or 0))))
            except (TypeError, ValueError):
                warranty_days = 0
            prev_sc = prev.get("sales_count")
            try:
                sales_count = max(0, int(float(prev_sc or 0)))
            except (TypeError, ValueError):
                sales_count = 0
            prev_rc = prev.get("renewals_count")
            try:
                renewals_count = max(0, int(float(prev_rc or 0)))
            except (TypeError, ValueError):
                renewals_count = 0
            new_map[str(lid)] = {
                "sales_limit": limit,
                "warranty_days": warranty_days,
                "sales_count": sales_count,
                "renew_customer": bool(item.get("renew_customer")),
                "renewals_count": renewals_count,
            }

        new_user_prices = dict(user.user_prices) if user.user_prices else {}
        if new_map:
            new_user_prices["proveedor_services"] = new_map
        else:
            new_user_prices.pop("proveedor_services", None)

        user.user_prices = new_user_prices
        from sqlalchemy.orm.attributes import flag_modified

        flag_modified(user, "user_prices")
        db.session.commit()

        return jsonify(
            {
                "status": "ok",
                "message": "Configuración de proveedor guardada",
                "services": _proveedor_services_payload_for_user(user),
            }
        )
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error en user_proveedor_services_ajax POST: {e}", exc_info=True)
        return jsonify({"status": "error", "message": f"Error interno: {str(e)}"}), 500


def _reserva_otrodia_services_from_user_prices(user_prices):
    """Mapa guardado {license_id: {'limit': int|None}} de reserva para otro día."""
    up = user_prices or {}
    raw = up.get("reserva_otro_dia_services")
    out = {}
    if not isinstance(raw, dict):
        return out
    for lid, val in raw.items():
        try:
            key = str(int(lid))
        except (TypeError, ValueError):
            continue
        limit = None
        if isinstance(val, dict):
            lim_raw = val.get("limit")
            if lim_raw is not None and lim_raw != "":
                try:
                    limit = max(0, int(float(lim_raw)))
                except (TypeError, ValueError):
                    limit = None
        out[key] = {"limit": limit}
    return out


def _reserva_otrodia_services_payload_for_user(user_obj):
    saved = _reserva_otrodia_services_from_user_prices(
        user_obj.user_prices if user_obj and user_obj.user_prices else {}
    )
    services = []
    for lic in _enabled_store_licenses_for_proveedor_catalog():
        prod = getattr(lic, "product", None)
        name = (prod.name if prod else None) or f"Licencia #{lic.id}"
        key = str(lic.id)
        entry = saved.get(key)
        services.append(
            {
                "license_id": lic.id,
                "product_id": lic.product_id,
                "name": name,
                "enabled": key in saved,
                "limit": entry.get("limit") if entry else None,
            }
        )
    return services


@admin_bp.route("/user_reserva_otrodia_services_ajax", methods=["GET"])
@admin_required
def user_reserva_otrodia_services_ajax_get():
    """Productos permitidos y límite por producto para «Reservar otro día»."""
    try:
        user_id = request.args.get("user_id", type=int)
        if not user_id:
            return jsonify({"status": "error", "message": "user_id requerido"}), 400
        user = User.query.get(user_id)
        if not user:
            return jsonify({"status": "error", "message": "Usuario no encontrado"}), 404
        if user.parent_id:
            return jsonify({"status": "error", "message": "Solo usuarios principales"}), 400
        return jsonify(
            {
                "status": "ok",
                "user_id": user.id,
                "username": user.username,
                "reserva_otro_dia": bool((user.user_prices or {}).get("reserva_otro_dia")),
                "services": _reserva_otrodia_services_payload_for_user(user),
            }
        )
    except Exception as e:
        current_app.logger.error(f"Error en user_reserva_otrodia_services_ajax GET: {e}", exc_info=True)
        return jsonify({"status": "error", "message": f"Error interno: {str(e)}"}), 500


@admin_bp.route("/user_reserva_otrodia_services_ajax", methods=["POST"])
@admin_required
def user_reserva_otrodia_services_ajax_post():
    """Guarda qué productos puede reservar para otro día el usuario y el límite por producto."""
    try:
        data = request.get_json() or {}
        user_id = data.get("user_id")
        if not user_id:
            return jsonify({"status": "error", "message": "user_id requerido"}), 400
        user = User.query.get(int(user_id))
        if not user:
            return jsonify({"status": "error", "message": "Usuario no encontrado"}), 404
        if user.parent_id:
            return jsonify({"status": "error", "message": "Solo usuarios principales"}), 400

        catalog_ids = {lic.id for lic in _enabled_store_licenses_for_proveedor_catalog()}
        incoming = data.get("services")
        if not isinstance(incoming, list):
            return jsonify({"status": "error", "message": "Formato services inválido"}), 400

        new_map = {}
        for item in incoming:
            if not isinstance(item, dict) or not item.get("enabled"):
                continue
            try:
                lid = int(item.get("license_id"))
            except (TypeError, ValueError):
                continue
            if lid not in catalog_ids:
                continue
            limit = None
            lim_raw = item.get("limit")
            if lim_raw is not None and lim_raw != "":
                try:
                    limit = max(0, int(float(lim_raw)))
                except (TypeError, ValueError):
                    limit = None
            new_map[str(lid)] = {"limit": limit}

        new_user_prices = dict(user.user_prices) if user.user_prices else {}
        if new_map:
            new_user_prices["reserva_otro_dia_services"] = new_map
        else:
            new_user_prices.pop("reserva_otro_dia_services", None)

        user.user_prices = new_user_prices
        from sqlalchemy.orm.attributes import flag_modified

        flag_modified(user, "user_prices")
        db.session.commit()

        return jsonify(
            {
                "status": "ok",
                "message": "Configuración de reserva para otro día guardada",
                "services": _reserva_otrodia_services_payload_for_user(user),
            }
        )
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error en user_reserva_otrodia_services_ajax POST: {e}", exc_info=True)
        return jsonify({"status": "error", "message": f"Error interno: {str(e)}"}), 500


@admin_bp.route("/update_user_debt_limit_ajax", methods=["POST"])
@admin_required
def update_user_debt_limit_ajax():
    """
    Guarda el monto máximo de deuda (préstamo) para un usuario con «Puede tener deuda».
    Body: { "user_id": 1, "currency": "USD"|"COP", "limite_deuda": 500000 }
    """
    try:
        data = request.get_json() or {}
        user_id = data.get("user_id")
        currency = str(data.get("currency") or "").strip().upper()
        if currency not in ("USD", "COP"):
            return jsonify({"status": "error", "message": "Moneda inválida (USD o COP)."}), 400
        if not user_id:
            return jsonify({"status": "error", "message": "user_id requerido."}), 400

        user = User.query.get(int(user_id))
        if not user:
            return jsonify({"status": "error", "message": "Usuario no encontrado."}), 404

        if not user.user_prices:
            user.user_prices = {}
        new_user_prices = dict(user.user_prices) if user.user_prices else {}
        raw_lim = data.get("limite_deuda")
        key = "limite_deuda_usd" if currency == "USD" else "limite_deuda_cop"
        if raw_lim is None or raw_lim == "":
            new_user_prices.pop(key, None)
            lim_out = None
        else:
            try:
                lim_out = max(0.0, float(raw_lim))
            except (TypeError, ValueError):
                return jsonify({"status": "error", "message": "Monto inválido."}), 400
            new_user_prices[key] = lim_out

        user.user_prices = new_user_prices
        from sqlalchemy.orm.attributes import flag_modified

        flag_modified(user, "user_prices")
        db.session.commit()
        return jsonify(
            {
                "status": "ok",
                "limite_deuda_usd": new_user_prices.get("limite_deuda_usd"),
                "limite_deuda_cop": new_user_prices.get("limite_deuda_cop"),
            }
        )
    except Exception as e:
        db.session.rollback()
        current_app.logger.error("update_user_debt_limit_ajax: %s", e, exc_info=True)
        return jsonify({"status": "error", "message": str(e)}), 500


@admin_bp.route("/users/<int:user_id>/edit_products", methods=["GET", "POST"])
@admin_required
def edit_user_products(user_id):
    """La página se reemplazó por el modal de Usuarios."""
    return redirect(url_for("admin_bp.usuarios_page"))



# --- NUEVAS RUTAS PARA APIs VINCULADAS (PROYECTOS) ---

@admin_bp.route("/user/<int:user_id>/linked_projects", methods=["GET"])
@admin_required
def get_linked_projects(user_id):
    """Obtiene la lista de APIs vinculadas de un usuario."""
    from app.store.partner_api import partner_ips_for_user

    user = User.query.get_or_404(user_id)
    projects = user.linked_projects.order_by(LinkedProject.created_at.desc()).all()
    user_ips = partner_ips_for_user(user)
    ip_display = user_ips[-1] if user_ips else ""
    return jsonify({
        "status": "ok",
        "projects": [{
            "id": p.id,
            "name": p.name,
            "url": p.url,
            "token": p.token,
            "enabled": p.enabled,
            "ip": ip_display,
        } for p in projects]
    })

@admin_bp.route("/user/<int:user_id>/linked_projects", methods=["POST"])
@admin_required
def add_linked_project(user_id):
    """Agrega una API vinculada: nombre + token + IP. La URL es la de esta API."""
    from app.store.partner_api import upsert_partner_ip_for_user

    user = User.query.get_or_404(user_id)
    data = request.get_json() or {}

    name = (data.get("name") or "").strip()
    token = (data.get("token") or "").strip()
    ip_raw = (data.get("ip") or "").strip()

    if not name or not token or not ip_raw:
        return jsonify({
            "status": "error",
            "message": "Faltan datos obligatorios (nombre, IP o token).",
        }), 400

    bound, err = upsert_partner_ip_for_user(user, ip_raw)
    if err:
        return jsonify({"status": "error", "message": err}), 400

    user.master_token = token

    new_project = LinkedProject(
        user_id=user.id,
        name=name,
        url=_this_project_api_url("/api/external/search"),
        token=token,
    )
    product_err = _apply_linked_product(new_project, data, require=bool((data.get("product_code") or "").strip()))
    if product_err:
        return jsonify({"status": "error", "message": product_err}), 400
    db.session.add(new_project)

    try:
        db.session.commit()
        return jsonify({"status": "ok", "project": {
            "id": new_project.id,
            "name": new_project.name,
            "url": new_project.url,
            "token": new_project.token,
            "enabled": new_project.enabled,
            "ip": bound["ip"] if bound else ip_raw,
        }})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/user/linked_projects/<int:project_id>", methods=["PUT"])
@admin_required
def update_linked_project(project_id):
    """Actualiza una API vinculada (nombre + token; IP opcional; URL = esta API)."""
    from app.store.partner_api import upsert_partner_ip_for_user

    project = LinkedProject.query.get_or_404(project_id)
    data = request.get_json() or {}
    owner = User.query.get(project.user_id)

    project.name = (data.get("name") or project.name or "").strip()
    token = (data.get("token") or project.token or "").strip()
    if not project.name or not token:
        return jsonify({"status": "error", "message": "Faltan datos obligatorios (nombre o token)."}), 400
    project.token = token
    project.url = _this_project_api_url("/api/external/search")
    if (data.get("product_code") or "").strip() or "balance" in data:
        product_err = _apply_linked_product(project, data, require=bool((data.get("product_code") or "").strip()))
        if product_err:
            return jsonify({"status": "error", "message": product_err}), 400
    if owner:
        owner.master_token = token

    ip_raw = (data.get("ip") or "").strip()
    if ip_raw:
        if not owner:
            return jsonify({"status": "error", "message": "Usuario dueño no encontrado."}), 404
        _bound, err = upsert_partner_ip_for_user(owner, ip_raw)
        if err:
            return jsonify({"status": "error", "message": err}), 400

    if "enabled" in data:
        project.enabled = bool(data.get("enabled"))

    try:
        db.session.commit()
        return jsonify({"status": "ok"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/user/linked_projects/<int:project_id>", methods=["DELETE"])
@admin_required
def delete_linked_project(project_id):
    """Elimina una API vinculada."""
    project = LinkedProject.query.get_or_404(project_id)
    db.session.delete(project)
    try:
        db.session.commit()
        return jsonify({"status": "ok"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500


def _test_linked_project_response(project):
    """Ejecuta la prueba de conexión de un LinkedProject y devuelve jsonify."""
    from app.services.search_service import test_linked_project_api

    owner = User.query.get(project.user_id) if project.user_id else None
    origin_user = (owner.username if owner else "") or "admin"
    try:
        origin_domain = request.url_root.rstrip("/")
    except RuntimeError:
        origin_domain = "unknown"
    ok, message = test_linked_project_api(
        project.url,
        project.token,
        origin_user=origin_user,
        origin_domain=origin_domain,
        project_name=project.name,
    )
    return jsonify({"status": "ok" if ok else "error", "message": message}), 200


@admin_bp.route("/user/linked_projects/<int:project_id>/test", methods=["POST"])
@admin_required
def test_linked_project(project_id):
    """Prueba usuario + IP + token (esta API, sin URL)."""
    project = LinkedProject.query.get_or_404(project_id)
    owner = User.query.get(project.user_id) if project.user_id else None
    ok, message = _test_owner_api_binding(owner, project.token, kind="codes")
    return jsonify({"status": "ok" if ok else "error", "message": message}), 200


@admin_bp.route("/user/<int:user_id>/master_token", methods=["GET"])
@admin_required
def get_master_token(user_id):
    """Obtiene el token maestro del usuario, generándolo si no existe."""
    user = User.query.get_or_404(user_id)
    if not user.master_token:
        user.master_token = secrets.token_hex(32)
        db.session.commit()
    
    # Construir la URL base de este proyecto
    base_url = request.url_root.rstrip('/')
    api_url = f"{base_url}/api/external/search"
    
    return jsonify({
        "status": "ok",
        "token": user.master_token,
        "api_url": api_url
    })

@admin_bp.route("/user/<int:user_id>/regen_master_token", methods=["POST"])
@admin_required
def regen_master_token(user_id):
    """Regenera el token maestro del usuario."""
    user = User.query.get_or_404(user_id)
    user.master_token = secrets.token_hex(32)
    try:
        db.session.commit()
        return jsonify({"status": "ok", "token": user.master_token})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500


def _validate_principal_owner_user(owner_user_id):
    """Usuario principal habilitado para vincular APIs/proyectos."""
    try:
        uid = int(owner_user_id)
    except (TypeError, ValueError):
        return None, ("Usuario dueño inválido.", 400)
    owner = User.query.get(uid)
    if not owner:
        return None, ("Usuario dueño no encontrado.", 404)
    if owner.parent_id is not None:
        return None, ("El dueño debe ser un usuario principal, no un sub-usuario.", 400)
    if getattr(owner, "enabled", True) is False:
        return None, ("El usuario dueño está inhabilitado.", 400)
    return owner, None


def _this_project_api_url(path):
    return request.url_root.rstrip("/") + path


def _owner_has_bound_ip(owner):
    from app.store.partner_api import get_partner_settings

    if not owner:
        return False
    try:
        uid = int(owner.id)
    except (TypeError, ValueError):
        return False
    wl = (get_partner_settings() or {}).get("ip_whitelist") or []
    for entry in wl:
        if not isinstance(entry, dict):
            continue
        try:
            if int(entry.get("user_id") or 0) == uid:
                return True
        except (TypeError, ValueError):
            continue
    return False


def _apply_owner_api_token(owner, token):
    """El token pegado es el que usará ese usuario para vincular la API."""
    token = (token or "").strip()
    if owner and token:
        owner.master_token = token
    return token


def _test_owner_api_binding(owner, token, kind="codes", match_user_token=True):
    """Comprueba usuario + IP (arriba) + token, sin llamar a la URL (ya es esta API)."""
    if not owner:
        return False, "Falta usuario dueño."
    token = (token or "").strip()
    if not token:
        return False, "Falta el token."
    from app.store.partner_api import get_partner_settings

    settings = get_partner_settings() or {}
    if not settings.get("enabled", True):
        return False, "La API está apagada. Actívala arriba."
    if getattr(owner, "enabled", True) is False:
        return False, (
            f"«{owner.username}» está apagado. "
            "Su IP no funciona en la API hasta que lo enciendas."
        )
    if not _owner_has_bound_ip(owner):
        return False, (
            f"Vincula una IP a «{owner.username}» arriba para que pueda usar la API."
        )
    if not match_user_token:
        label = "Códigos" if kind == "codes" else "licencias"
        return True, f"IP y token del proyecto listos para {label}."
    stored = (owner.master_token or "").strip()
    if stored and secrets.compare_digest(stored, token):
        label = "Códigos" if kind == "codes" else "licencias"
        return True, f"«{owner.username}»: IP y token listos para {label}."
    if kind == "licenses":
        expected = (_get_or_create_licencias_api_token() or "").strip()
        if expected and secrets.compare_digest(expected, token):
            return True, f"«{owner.username}»: IP y token de Mi API de licencias listos."
    return False, (
        "El token no coincide con el de ese usuario. "
        "Guárdalo primero (Añadir o Guardar) para vincularlo."
    )


def _parse_linked_balance(raw):
    if raw is None or raw == "":
        return 0.0
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    if value != value or value in (float("inf"), float("-inf")):
        return None
    return round(value, 2)


def _apply_linked_product(project, data, *, require=False):
    """Guarda el código interno, la URL del canal (buzón) y el saldo del proyecto."""
    from app.models.user import linked_product_by_code

    code = (data.get("product_code") or getattr(project, "product_code", None) or "").strip()
    if require and not code:
        return "Elige el proyecto."
    if code:
        product = linked_product_by_code(code)
        if not product:
            return "Ese proyecto no está dado de alta."
        project.product_code = product["code"]
        project.url = _this_project_api_url(product["path"])
        if not (data.get("name") or "").strip():
            project.name = product["label"]
    if "balance" in data:
        amount = _parse_linked_balance(data.get("balance"))
        if amount is None:
            return "El saldo no es válido."
        project.balance = amount
    return None


def _linked_project_payload(project):
    from app.models.user import linked_product_by_code
    from app.store.partner_api import partner_ips_for_user

    owner = project.user
    owner_username = owner.username if owner else (project.name or "")
    user_ips = partner_ips_for_user(owner) if owner else []
    product = linked_product_by_code(getattr(project, "product_code", None))
    return {
        "id": project.id,
        "owner_user_id": project.user_id,
        "owner_username": owner_username,
        "name": project.name or owner_username,
        "url": project.url,
        "token": project.token,
        "enabled": project.enabled,
        "ip": (getattr(project, "linked_ip", None) or "").strip() or (user_ips[-1] if user_ips else ""),
        "product_code": (project.product_code or "") if product or project.product_code else "",
        "product_label": product["label"] if product else "",
        "channel": product["channel"] if product else "",
        "balance": float(project.balance or 0),
    }


# --- RUTAS PARA APIs GLOBALES DEL ADMINISTRADOR ---

@admin_bp.route("/global_linked_projects", methods=["GET"])
@admin_required
def get_global_linked_projects():
    """Obtiene la lista de APIs globales del administrador."""
    projects = (
        LinkedProject.query.filter(
            (LinkedProject.product_code.is_(None)) | (LinkedProject.product_code != 'vinculo')
        )
        .order_by(LinkedProject.created_at.desc())
        .all()
    )
    return jsonify({
        "status": "ok",
        "projects": [_linked_project_payload(p) for p in projects]
    })

@admin_bp.route("/global_linked_projects", methods=["POST"])
@admin_required
def add_global_linked_project():
    """Agrega una API vinculada a un usuario dueño (URL = esta API)."""
    data = request.get_json() or {}
    owner = _admin_user_for_global_api()
    if not owner:
        return jsonify({"status": "error", "message": "Admin no encontrado"}), 404
    from app.store.partner_api import upsert_partner_ip_for_user

    token = (data.get("token") or "").strip()
    ip_raw = (data.get("ip") or "").strip()
    from app.store.partner_api import _other_project_url
    project_url, url_err = _other_project_url(data.get("url"))

    if not token:
        return jsonify({"status": "error", "message": "Falta el token"}), 400
    if not ip_raw:
        return jsonify({"status": "error", "message": "Falta la IP o rango CIDR."}), 400
    if url_err:
        return jsonify({"status": "error", "message": url_err}), 400

    _bound, err = upsert_partner_ip_for_user(owner, ip_raw)
    if err:
        return jsonify({"status": "error", "message": err}), 400

    new_project = LinkedProject(
        user_id=owner.id,
        name="",
        url=_this_project_api_url("/api/external/search"),
        token=token,
        linked_ip=ip_raw,
    )
    product_err = _apply_linked_product(new_project, data, require=True)
    if product_err:
        return jsonify({"status": "error", "message": product_err}), 400
    new_project.url = project_url
    db.session.add(new_project)
    try:
        db.session.commit()
        return jsonify({"status": "ok"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/global_linked_projects/<int:project_id>", methods=["PUT", "DELETE"])
@admin_required
def manage_global_linked_project(project_id):
    """Actualiza o elimina una API global."""
    project = LinkedProject.query.get_or_404(project_id)

    if request.method == "DELETE":
        db.session.delete(project)
    else:
        data = request.get_json() or {}
        from app.store.partner_api import upsert_partner_ip_for_user

        owner = User.query.get(project.user_id)
        if not owner:
            owner = _admin_user_for_global_api()
            if owner:
                project.user_id = owner.id
        if not owner:
            return jsonify({"status": "error", "message": "Admin no encontrado"}), 404
        token = (data.get("token") or project.token or "").strip()
        if not token:
            return jsonify({"status": "error", "message": "Falta el token."}), 400
        from app.store.partner_api import _other_project_url
        project_url, url_err = _other_project_url(data.get("url") or project.url)
        if url_err:
            return jsonify({"status": "error", "message": url_err}), 400
        project.token = token
        product_err = _apply_linked_product(project, data, require=True)
        if product_err:
            return jsonify({"status": "error", "message": product_err}), 400
        project.url = project_url
        ip_raw = (data.get("ip") or "").strip()
        if ip_raw:
            project.linked_ip = ip_raw
            _bound, err = upsert_partner_ip_for_user(owner, ip_raw)
            if err:
                return jsonify({"status": "error", "message": err}), 400

    try:
        db.session.commit()
        return jsonify({"status": "ok"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500


@admin_bp.route("/global_linked_projects/<int:project_id>/test", methods=["POST"])
@admin_required
def test_global_linked_project(project_id):
    """Prueba IP + token del proyecto vinculado."""
    project = LinkedProject.query.get_or_404(project_id)
    owner = User.query.get(project.user_id) if project.user_id else None
    ok, message = _test_owner_api_binding(owner, project.token, kind="codes", match_user_token=False)
    return jsonify({"status": "ok" if ok else "error", "message": message}), 200


def _admin_user_for_global_api():
    admin_username = current_app.config.get("ADMIN_USER", "admin")
    return User.query.filter_by(username=admin_username).first()


def _get_or_create_admin_codes_api_token():
    """Token de «Mi API» de Códigos: el master_token del admin de este proyecto."""
    admin = _admin_user_for_global_api()
    if not admin:
        return None, None
    if not (admin.master_token or "").strip():
        admin.master_token = secrets.token_hex(32)
        db.session.commit()
    return admin, admin.master_token


@admin_bp.route("/global_codes_api", methods=["GET"])
@admin_required
def get_global_codes_api():
    """URL + token de «Mi API» para proyectos vinculados (Códigos)."""
    admin, token = _get_or_create_admin_codes_api_token()
    if not admin:
        return jsonify({"status": "error", "message": "Admin no encontrado"}), 404
    base_url = request.url_root.rstrip("/")
    return jsonify(
        {
            "status": "ok",
            "token": token,
            "api_url": f"{base_url}/api/external/search",
        }
    )


@admin_bp.route("/global_codes_api/regen_token", methods=["POST"])
@admin_required
def regen_global_codes_api_token():
    """Regenera el token de Códigos de este proyecto (otros proyectos deberán actualizarlo)."""
    admin = _admin_user_for_global_api()
    if not admin:
        return jsonify({"status": "error", "message": "Admin no encontrado"}), 404
    admin.master_token = secrets.token_hex(32)
    try:
        db.session.commit()
        return jsonify({"status": "ok", "token": admin.master_token})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500


_LICENCIAS_API_TOKEN_KEY = "licencias_api_master_token"


def _get_or_create_licencias_api_token():
    """Token propio de licencias (no usa el master_token de códigos)."""
    from app.admin.site_settings import get_site_setting, set_site_setting

    token = (get_site_setting(_LICENCIAS_API_TOKEN_KEY) or "").strip()
    if not token:
        token = secrets.token_hex(32)
        set_site_setting(_LICENCIAS_API_TOKEN_KEY, token)
    return token


@admin_bp.route("/global_licencias_api", methods=["GET"])
@admin_required
def get_global_licencias_api():
    """URL + token de «Mi API» solo para licencias (independiente de códigos)."""
    admin = _admin_user_for_global_api()
    if not admin:
        return jsonify({"status": "error", "message": "Admin no encontrado"}), 404
    token = _get_or_create_licencias_api_token()
    base_url = request.url_root.rstrip("/")
    return jsonify(
        {
            "status": "ok",
            "token": token,
            "api_url": f"{base_url}/api/external/licenses/search",
        }
    )


@admin_bp.route("/global_licencias_api/regen_token", methods=["POST"])
@admin_required
def regen_global_licencias_api_token():
    """Regenera solo el token de la API de licencias (no afecta códigos)."""
    from app.admin.site_settings import set_site_setting

    admin = _admin_user_for_global_api()
    if not admin:
        return jsonify({"status": "error", "message": "Admin no encontrado"}), 404
    token = secrets.token_hex(32)
    try:
        set_site_setting(_LICENCIAS_API_TOKEN_KEY, token)
        return jsonify({"status": "ok", "token": token})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500


@admin_bp.route("/global_licencias_linked", methods=["POST"])
@admin_required
def bind_global_licencias_owner_token():
    """Vincula el token de licencias al usuario dueño (misma credencial de API)."""
    data = request.get_json(silent=True) or {}
    owner, err = _validate_principal_owner_user(data.get("owner_user_id"))
    if err:
        return jsonify({"status": "error", "message": err[0]}), err[1]
    token = _apply_owner_api_token(owner, data.get("token"))
    if not token:
        return jsonify({"status": "error", "message": "Falta el token"}), 400
    try:
        db.session.commit()
        return jsonify({"status": "ok"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500


@admin_bp.route("/global_licencias_linked/test", methods=["POST"])
@admin_required
def test_global_licencias_linked():
    """
    Prueba usuario + IP + token de licencias (esta API, sin URL).
    Body JSON: { owner_user_id, token }
    """
    data = request.get_json(silent=True) or {}
    token = (data.get("token") or "").strip()
    owner = None
    if data.get("owner_user_id"):
        owner, err = _validate_principal_owner_user(data.get("owner_user_id"))
        if err:
            return jsonify({"status": "error", "message": err[0]}), err[1]
    if not owner or not token:
        return jsonify(
            {"status": "error", "message": "Faltan usuario dueño o token."}
        ), 400

    ok, message = _test_owner_api_binding(owner, token, kind="licenses")
    return jsonify({"status": "ok" if ok else "error", "message": message}), 200

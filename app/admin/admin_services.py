# app/admin/admin_services.py

from flask import (
    request, redirect, url_for, flash, render_template, jsonify, current_app, session
)
from .admin_bp import admin_bp
from app.extensions import db
from app.models import (
    ServiceModel,
    RegexModel,
    FilterModel,
    ServiceAlias,
    ServiceIcon,
    AliasIcon,
    CODIGOS_NORMAL_COLOR1,
    CODIGOS_NORMAL_COLOR2,
    CODIGOS_CLICK_COLOR1,
    CODIGOS_CLICK_COLOR2,
    UI_CLICK_DARK,
    CODIGOS_ALIAS_COLOR1,
    CODIGOS_ALIAS_COLOR2,
)
from app.admin.decorators import admin_required
from app.admin.ui_chrome import safe_hex, save_ui_click_colors, save_ui_static_colors
from app.services.alias_service import (
    create_service_alias,
    update_service_alias,
    delete_service_alias
)
import re
from sqlalchemy.orm import joinedload, selectinload
import os # Necesario para listar archivos

@admin_bp.route("/services", methods=["GET"])
@admin_required
def services_page():
    return redirect(url_for("admin_bp.regex_page"))

@admin_bp.route("/search_services_ajax", methods=["GET"])
@admin_required
def search_services_ajax():
    query = request.args.get("query", "").strip().lower()
    srv_q = ServiceModel.query.options(
        selectinload(ServiceModel.aliases).selectinload(ServiceAlias.alias_icons),
        selectinload(ServiceModel.service_icons),
        selectinload(ServiceModel.regexes),
        selectinload(ServiceModel.filters),
    )
    if query:
        srv_q = srv_q.filter(ServiceModel.name.ilike(f"%{query}%"))

    all_srv = srv_q.order_by(ServiceModel.id.desc()).all()
    data = []
    for s in all_srv:
        alias_list = []
        for al in s.aliases:
            alias_icons_data = []
            for ali_icon in al.alias_icons:
                alias_icons_data.append({
                    "id": ali_icon.id,
                    "icon_name": ali_icon.icon_name
                })
            alias_list.append({
                "id": al.id,
                "alias_name": al.alias_name,
                "alias_color": al.border_color,  # Color 1 del degradado
                "alias_color2": al.gradient_color,  # Color 2 del degradado
                "alias_icons": alias_icons_data
            })

        service_icons_data = []
        for si in s.service_icons:
            service_icons_data.append({
                "id": si.id,
                "icon_name": si.icon_name
            })

        data.append({
            "id": s.id,
            "name": s.name,
            "color": s.color,
            "border_color": s.border_color,
            "position": s.position,
            "protected": s.protected,
            "visibility_mode": s.visibility_mode,
            "service_icons": service_icons_data,
            "aliases": alias_list,
            "regex_ids": [r.id for r in s.regexes],
            "filter_ids": [f.id for f in s.filters],
        })

    return jsonify({"status": "ok", "services": data}), 200

@admin_bp.route("/create_service_ajax", methods=["POST"])
@admin_required
def create_service_ajax():
    try:
        data = request.get_json()
        name = data.get("name", "").strip()
        border_color = data.get("border_color", "#764ba2")
        gradient_color = data.get("gradient_color", "#667eea")
        click_color1 = data.get("click_color1", "#031faa")
        click_color2 = data.get("click_color2", "#031faa")

        if not name:
            return jsonify({"status": "error", "message": "Falta el nombre del servicio."}), 400

        existing = ServiceModel.query.filter_by(name=name).first()
        if existing:
            return jsonify({"status": "error", "message": f"El servicio '{name}' ya existe."}), 400

        new_srv = ServiceModel(
            name=name,
            color="black",
            border_color=border_color,
            gradient_color=gradient_color,
            click_color1=click_color1,
            click_color2=click_color2,
            position=0,
            protected=False,
            visibility_mode="off"
        )
        db.session.add(new_srv)
        db.session.commit()

        return jsonify({"status": "ok", "message": f"Servicio '{name}' creado."}), 200
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/toggle_service_visibility_ajax", methods=["POST"])
@admin_required
def toggle_service_visibility_ajax():
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        new_state = data.get("new_state")

        srv = ServiceModel.query.get_or_404(service_id)
        srv.visibility_mode = new_state
        if new_state != "on-usuarios":
            srv.hide_on_page = False
        ServiceModel.sync_hide_on_page_for_logged_buttons()
        db.session.commit()

        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/delete_service_ajax", methods=["POST"])
@admin_required
def delete_service_ajax():
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        srv = ServiceModel.query.get_or_404(service_id)
        if srv.protected:
            return jsonify({"status": "error", "message": "Servicio protegido, no se puede eliminar."}), 400

        from app.models.alias import ServiceAlias
        from app.models.alias_icon import AliasIcon
        from app.models.service import service_filter, service_regex
        from app.models.service_icon import ServiceIcon
        from app.models.user import user_service

        alias_ids = [
            row[0]
            for row in db.session.query(ServiceAlias.id).filter_by(service_id=srv.id).all()
        ]
        if alias_ids:
            AliasIcon.query.filter(AliasIcon.alias_id.in_(alias_ids)).delete(synchronize_session=False)
            ServiceAlias.query.filter(ServiceAlias.id.in_(alias_ids)).delete(synchronize_session=False)
        ServiceIcon.query.filter_by(service_id=srv.id).delete(synchronize_session=False)
        db.session.execute(user_service.delete().where(user_service.c.service_id == srv.id))
        db.session.execute(service_regex.delete().where(service_regex.c.service_id == srv.id))
        db.session.execute(service_filter.delete().where(service_filter.c.service_id == srv.id))
        db.session.delete(srv)
        db.session.commit()
        return _refresh_services()
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 400

def _refresh_services():
    all_srv = ServiceModel.query.options(
        selectinload(ServiceModel.aliases).selectinload(ServiceAlias.alias_icons),
        selectinload(ServiceModel.service_icons),
        selectinload(ServiceModel.regexes),
        selectinload(ServiceModel.filters),
    ).order_by(ServiceModel.id.desc()).all()
    output = []
    for s in all_srv:
        alias_list = []
        for al in s.aliases:
            alias_icons_data = []
            for ali_icon in al.alias_icons:
                alias_icons_data.append({
                    "id": ali_icon.id,
                    "icon_name": ali_icon.icon_name
                })
            alias_list.append({
                "id": al.id,
                "alias_name": al.alias_name,
                "alias_color": al.border_color,  # Color 1 del degradado
                "alias_color2": al.gradient_color,  # Color 2 del degradado
                "alias_icons": alias_icons_data
            })

        service_icons_data = []
        for si in s.service_icons:
            service_icons_data.append({
                "id": si.id,
                "icon_name": si.icon_name
            })

        output.append({
            "id": s.id,
            "name": s.name,
            "color": s.color,
            "border_color": s.border_color,
            "position": s.position,
            "protected": s.protected,
            "visibility_mode": s.visibility_mode,
            "service_icons": service_icons_data,
            "aliases": alias_list,
            "regex_ids": [r.id for r in s.regexes],
            "filter_ids": [f.id for f in s.filters],
        })
    return jsonify({"status": "ok", "services": output})

# =========== Vincular Regex / Filtros ===========

@admin_bp.route("/list_regex_names", methods=["GET"])
@admin_required
def list_regex_names():
    all_rx = RegexModel.query.all()
    data = []
    for rx in all_rx:
        data.append({
            "id": rx.id,
            "pattern": rx.pattern,
            "description": rx.description or ""
        })
    return jsonify({"status": "ok", "regex": data})

@admin_bp.route("/list_filter_names", methods=["GET"])
@admin_required
def list_filter_names():
    all_ft = FilterModel.query.all()
    data = []
    for f in all_ft:
        description = f.description if f.description else ""
        data.append({
            "id": f.id,
            "keyword": f.keyword or "",
            "sender": f.sender or "",
            "description": description
        })
    return jsonify({"status": "ok", "filters": data})

@admin_bp.route("/link_service_ajax", methods=["POST"])
@admin_required
def link_service_ajax():
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        regex_id = data.get("regex_id")
        filter_id = data.get("filter_id")

        srv = ServiceModel.query.get_or_404(service_id)

        regex_ids = data.get("regex_ids")
        filter_ids = data.get("filter_ids")
        if regex_ids is None and regex_id:
            regex_ids = [regex_id]
        if filter_ids is None and filter_id:
            filter_ids = [filter_id]

        if regex_ids is not None:
            linked = 0
            for raw_id in regex_ids:
                try:
                    rid = int(raw_id)
                except (TypeError, ValueError):
                    continue
                rx = RegexModel.query.get(rid)
                if rx and rx not in srv.regexes:
                    srv.regexes.append(rx)
                    linked += 1
            db.session.commit()
            return jsonify({"status": "ok", "message": f"{linked} regex vinculado(s)", "linked": linked}), 200

        if filter_ids is not None:
            linked = 0
            for raw_id in filter_ids:
                try:
                    fid = int(raw_id)
                except (TypeError, ValueError):
                    continue
                ft = FilterModel.query.get(fid)
                if ft and ft not in srv.filters:
                    srv.filters.append(ft)
                    linked += 1
            db.session.commit()
            return jsonify({"status": "ok", "message": f"{linked} filtro(s) vinculado(s)", "linked": linked}), 200

        return jsonify({"status": "error", "message": "No se indicó regex_id(s) o filter_id(s)."}), 400
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/unlink_service_ajax", methods=["POST"])
@admin_required
def unlink_service_ajax():
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        filter_id = data.get("filter_id")
        regex_id = data.get("regex_id")

        srv = ServiceModel.query.get_or_404(service_id)

        if filter_id:
            f = FilterModel.query.get_or_404(filter_id)
            if f in srv.filters:
                srv.filters.remove(f)
                db.session.commit()
            return _refresh_services()

        if regex_id:
            r = RegexModel.query.get_or_404(regex_id)
            if r in srv.regexes:
                srv.regexes.remove(r)
                db.session.commit()
            return _refresh_services()

        return jsonify({"status": "error", "message": "No se indicó filter_id ni regex_id."}), 400
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

# =========== Editar Servicio (solo alias) ===========
@admin_bp.route("/edit_service/<int:service_id>", methods=["GET","POST"])
@admin_required
def edit_service(service_id):
    srv = ServiceModel.query.get_or_404(service_id)
    if request.method == "POST":
        new_name = request.form.get("service_name", srv.name).strip()
        new_position_str = request.form.get("position", "0").strip()
        new_vis_mode = request.form.get("visibility_mode", "off").strip()

        if new_name != srv.name:
            existing_conflict = ServiceModel.query.filter_by(name=new_name).first()
            if existing_conflict and existing_conflict.id != srv.id:
                flash("Ya existe un servicio con ese nombre.", "danger")
                return redirect(url_for("admin_bp.edit_service", service_id=srv.id))
            srv.name = new_name

        if "match_key" in request.form:
            mk_raw = request.form.get("match_key", "").strip()
            if mk_raw:
                if len(mk_raw) > 64:
                    flash("La clave entre proyectos (match_key) admite máximo 64 caracteres.", "danger")
                    return redirect(url_for("admin_bp.edit_service", service_id=srv.id))
                conflict_mk = ServiceModel.query.filter(
                    ServiceModel.match_key == mk_raw,
                    ServiceModel.id != srv.id,
                ).first()
                if conflict_mk:
                    flash(f"Esa clave ya la usa el servicio «{conflict_mk.name}».", "danger")
                    return redirect(url_for("admin_bp.edit_service", service_id=srv.id))
                srv.match_key = mk_raw
            else:
                srv.match_key = None

        try:
            new_position = int(new_position_str)
        except ValueError:
            flash("La posición debe ser un número entero.", "danger")
            return redirect(url_for("admin_bp.edit_service", service_id=srv.id))

        conflict_srv = ServiceModel.query.filter_by(position=new_position).first()
        if conflict_srv and conflict_srv.id != srv.id:
            flash(f"La posición {new_position} ya está ocupada por '{conflict_srv.name}'.", "danger")
            return redirect(url_for("admin_bp.edit_service", service_id=srv.id))

        # Validar unicidad para on-no-usuarios-no-visible
        if new_vis_mode == "on-no-usuarios-no-visible":
            existing_no_visible = ServiceModel.query.filter(
                ServiceModel.visibility_mode == "on-no-usuarios-no-visible",
                ServiceModel.id != srv.id
            ).first()
            
            if existing_no_visible:
                flash(f"❌ Error: Solo puede haber un servicio con modo 'on-no-usuarios-no-visible'. El servicio '{existing_no_visible.name}' ya tiene este modo activo. Cambia primero ese servicio a otro modo.", "danger")
                return redirect(url_for("admin_bp.edit_service", service_id=srv.id))
        
        # Validar unicidad para sms
        if new_vis_mode == "sms":
            existing_sms = ServiceModel.query.filter(
                ServiceModel.visibility_mode == "sms",
                ServiceModel.id != srv.id
            ).first()
            
            if existing_sms:
                flash(f"❌ Error: Solo puede haber un servicio con modo 'sms'. El servicio '{existing_sms.name}' ya tiene este modo activo. Cambia primero ese servicio a otro modo.", "danger")
                return redirect(url_for("admin_bp.edit_service", service_id=srv.id))
        
        # Validar conflictos entre on-no-usuarios y on-no-usuarios-no-visible
        if new_vis_mode == "on-no-usuarios-no-visible":
            conflicting_usuarios = ServiceModel.query.filter(
                ServiceModel.visibility_mode == "on-no-usuarios",
                ServiceModel.id != srv.id
            ).all()
            
            if conflicting_usuarios:
                service_names = [s.name for s in conflicting_usuarios]
                flash(f"❌ Error: No puedes activar 'on-no-usuarios-no-visible' porque hay servicios con 'on-no-usuarios' activos: {', '.join(service_names)}. Cambia primero esos servicios a 'off'.", "danger")
                return redirect(url_for("admin_bp.edit_service", service_id=srv.id))
                
        elif new_vis_mode == "on-no-usuarios":
            conflicting_no_visible = ServiceModel.query.filter(
                ServiceModel.visibility_mode == "on-no-usuarios-no-visible",
                ServiceModel.id != srv.id
            ).all()
            
            if conflicting_no_visible:
                service_names = [s.name for s in conflicting_no_visible]
                flash(f"❌ Error: No puedes activar 'on-no-usuarios' porque hay servicios con 'on-no-usuarios-no-visible' activos: {', '.join(service_names)}. Cambia primero esos servicios a 'off'.", "danger")
                return redirect(url_for("admin_bp.edit_service", service_id=srv.id))

        srv.position = new_position
        srv.visibility_mode = new_vis_mode
        srv.consult_sms_2fa = request.form.get("consult_sms_2fa") == "1"
        others_logged = ServiceModel.count_logged_in_buttons(exclude_id=srv.id)
        if new_vis_mode != "on-usuarios" or others_logged > 0:
            srv.hide_on_page = False
        else:
            srv.hide_on_page = request.form.get("hide_on_page") == "1"
        cleared_hide = ServiceModel.sync_hide_on_page_for_logged_buttons()

        try:
            db.session.commit()
            flash("Servicio actualizado.", "success")
            if cleared_hide:
                flash(
                    "Se desactivó «Ocultar botón de la página» porque ahora hay más de un botón "
                    "de usuarios logueados. Con dos o más, la página no sabría a cuál hacer clic "
                    "y el botón oculto quedaría aislado.",
                    "warning",
                )
        except Exception as e:
            db.session.rollback()
            flash(f"Error al actualizar: {e}", "danger")

        return redirect(url_for("admin_bp.services_page"))

    on_usuarios_others = ServiceModel.count_logged_in_buttons(exclude_id=srv.id)
    return render_template(
        "edit_service.html",
        srv=srv,
        on_usuarios_others=on_usuarios_others,
    )


@admin_bp.route("/edit_service/<int:service_id>/consult_sms_2fa", methods=["POST"])
@admin_required
def set_consult_sms_2fa(service_id):
    """Guarda si este botón puede consultar 2FA y SMS."""
    srv = ServiceModel.query.get_or_404(service_id)
    data = request.get_json(silent=True) or {}
    field = data.get("field") or "consult_sms_2fa"
    allowed = {
        "consult_sms_2fa": "consult_sms_2fa",
        "consult_all_2fa": "consult_all_2fa",
        "consult_all_sms": "consult_all_sms",
        "hide_on_page": "hide_on_page",
    }
    attr = allowed.get(field)
    if not attr:
        return jsonify({"status": "error", "message": "No se pudo guardar."}), 400
    enabled = bool(data.get("enabled"))
    if attr == "hide_on_page":
        if enabled:
            if srv.visibility_mode != "on-usuarios":
                return jsonify({
                    "status": "error",
                    "message": "Solo se puede ocultar un botón de usuarios logueados.",
                }), 400
            others = ServiceModel.count_logged_in_buttons(exclude_id=srv.id)
            if others > 0:
                return jsonify({
                    "status": "error",
                    "message": (
                        "No se puede ocultar: ya hay otro botón de usuarios logueados. "
                        "Si hubiera más de uno oculto (o uno oculto y otro visible), "
                        "la página no sabría a cuál hacer clic y el botón quedaría aislado."
                    ),
                }), 400
    setattr(srv, attr, enabled)
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        return jsonify({"status": "error", "message": "No se pudo guardar."}), 500
    return jsonify({"status": "ok", "enabled": enabled, "field": attr})


def _clean_mail(value):
    text_value = (value or "").strip().lower()
    if "@" not in text_value or " " in text_value:
        return ""
    return text_value[:255]


@admin_bp.route("/edit_service/<int:service_id>/link_emails", methods=["GET", "POST"])
@admin_required
def service_link_emails(service_id):
    """Lista y guarda los correos 2FA o SMS vinculados a este botón."""
    from app.models.service import ServiceLinked2faEmail, ServiceLinkedSmsEmail
    from app.store.models import AllowedSMSNumber, SMSConfig, TwoFAConfig

    srv = ServiceModel.query.get_or_404(service_id)
    if request.method == "GET":
        kind = (request.args.get("kind") or "").strip()
        if kind == "2fa":
            seen = []
            known = set()
            for cfg in TwoFAConfig.query.filter_by(is_enabled=True).all():
                for mail in cfg.get_emails_list():
                    clean = _clean_mail(mail)
                    if clean and clean not in known:
                        known.add(clean)
                        seen.append(clean)
            selected = {
                row.email
                for row in ServiceLinked2faEmail.query.filter_by(service_id=srv.id).all()
            }
            return jsonify({
                "status": "ok",
                "kind": "2fa",
                "emails": seen,
                "selected": sorted(selected),
            })
        if kind == "sms":
            phones = [
                {
                    "id": cfg.id,
                    "label": (cfg.phone_number or "") + (" (" + cfg.name + ")" if cfg.name else ""),
                }
                for cfg in SMSConfig.query.order_by(SMSConfig.phone_number.asc()).all()
            ]
            raw_id = request.args.get("sms_config_id")
            try:
                sms_config_id = int(raw_id) if raw_id else (phones[0]["id"] if phones else 0)
            except (TypeError, ValueError):
                sms_config_id = phones[0]["id"] if phones else 0
            emails = []
            selected = []
            if sms_config_id:
                known = set()
                for row in AllowedSMSNumber.query.filter_by(sms_config_id=sms_config_id).all():
                    clean = _clean_mail(row.phone_number)
                    if clean and clean not in known:
                        known.add(clean)
                        emails.append(clean)
                selected = [
                    row.email
                    for row in ServiceLinkedSmsEmail.query.filter_by(
                        service_id=srv.id, sms_config_id=sms_config_id
                    ).all()
                ]
            return jsonify({
                "status": "ok",
                "kind": "sms",
                "phones": phones,
                "sms_config_id": sms_config_id,
                "emails": emails,
                "selected": selected,
            })
        return jsonify({"status": "error", "message": "No se pudo cargar."}), 400

    data = request.get_json(silent=True) or {}
    kind = (data.get("kind") or "").strip()
    emails = []
    seen = set()
    for item in data.get("emails") or []:
        clean = _clean_mail(item)
        if clean and clean not in seen:
            seen.add(clean)
            emails.append(clean)
    try:
        if kind == "2fa":
            ServiceLinked2faEmail.query.filter_by(service_id=srv.id).delete(synchronize_session=False)
            for mail in emails:
                db.session.add(ServiceLinked2faEmail(service_id=srv.id, email=mail))
        elif kind == "sms":
            try:
                sms_config_id = int(data.get("sms_config_id") or 0)
            except (TypeError, ValueError):
                sms_config_id = 0
            if not SMSConfig.query.get(sms_config_id):
                return jsonify({"status": "error", "message": "Elige un teléfono."}), 400
            ServiceLinkedSmsEmail.query.filter_by(
                service_id=srv.id, sms_config_id=sms_config_id
            ).delete(synchronize_session=False)
            for mail in emails:
                db.session.add(ServiceLinkedSmsEmail(
                    service_id=srv.id, sms_config_id=sms_config_id, email=mail
                ))
        else:
            return jsonify({"status": "error", "message": "No se pudo guardar."}), 400
        db.session.commit()
    except Exception:
        db.session.rollback()
        return jsonify({"status": "error", "message": "No se pudo guardar."}), 500
    return jsonify({"status": "ok"})

# =========== ALIAS y ALIAS ICONS ===========
@admin_bp.route("/create_alias_ajax", methods=["POST"])
@admin_required
def create_alias_ajax():
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        alias_name = data.get("alias_name", "").strip()
        alias_color = data.get("alias_color", "#000000")

        if not alias_name:
            return jsonify({"status": "error", "message": "El alias está vacío."}), 400

        from app.services.alias_service import create_service_alias
        
        # Obtener colores globales actuales para alias
        alias_with_color = ServiceAlias.query.filter(
            ServiceAlias.border_color.isnot(None)
        ).order_by(ServiceAlias.id.desc()).first()
        
        default_color1 = alias_with_color.border_color if alias_with_color else "#000000"
        default_color2 = alias_with_color.gradient_color if alias_with_color else "#000000"
        
        new_alias = create_service_alias(service_id, alias_name, default_color1, default_color2)
        db.session.refresh(new_alias)
        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/update_alias_ajax", methods=["POST"])
@admin_required
def update_alias_ajax():
    try:
        data = request.get_json()
        alias_id = data.get("alias_id")
        new_name = data.get("alias_name", "").strip()

        from app.services.alias_service import update_service_alias_name_only
        alias_obj = update_service_alias_name_only(alias_id, new_name)
        db.session.refresh(alias_obj)
        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@admin_bp.route("/delete_alias_ajax", methods=["POST"])
@admin_required
def delete_alias_ajax():
    try:
        data = request.get_json()
        alias_id = data.get("alias_id")
        from app.services.alias_service import delete_service_alias
        delete_service_alias(alias_id)
        return _refresh_services()
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 400

# =========== SERVICE ICONS ===========
@admin_bp.route("/create_service_icon_ajax", methods=["POST"])
@admin_required
def create_service_icon_ajax():
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        icon_name = data.get("icon_name", "").strip()
        if not icon_name:
            return jsonify({"status": "error", "message": "No se indicó icon_name"}), 400
        if not service_id:
            return jsonify({"status": "error", "message": "ID de servicio requerido."}), 400

        service = ServiceModel.query.get(service_id)
        if not service:
            return jsonify({"status": "error", "message": "Servicio no encontrado."}), 404
        if ServiceIcon.query.filter_by(service_id=service_id).count() >= 1:
            return jsonify({
                "status": "error",
                "message": "Cada botón principal solo puede tener un icono. Quítalo para cambiarlo.",
            }), 400

        new_icon = ServiceIcon(service_id=service_id, icon_name=icon_name)
        db.session.add(new_icon)
        db.session.commit()
        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/delete_service_icon_ajax", methods=["POST"])
@admin_required
def delete_service_icon_ajax():
    try:
        data = request.get_json()
        icon_id = data.get("icon_id")
        si = ServiceIcon.query.get_or_404(icon_id)
        db.session.delete(si)
        db.session.commit()
        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/create_alias_icon_ajax", methods=["POST"])
@admin_required
def create_alias_icon_ajax():
    try:
        data = request.get_json()
        alias_id = data.get("alias_id")
        icon_name = data.get("icon_name", "").strip()
        if not icon_name:
            return jsonify({"status": "error", "message": "No se indicó icon_name"}), 400

        new_icon = AliasIcon(alias_id=alias_id, icon_name=icon_name)
        db.session.add(new_icon)
        db.session.commit()
        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

@admin_bp.route("/delete_alias_icon_ajax", methods=["POST"])
@admin_required
def delete_alias_icon_ajax():
    try:
        data = request.get_json()
        icon_id = data.get("icon_id")
        ai = AliasIcon.query.get_or_404(icon_id)
        db.session.delete(ai)
        db.session.commit()
        return _refresh_services()
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400

# --- NUEVA RUTA PARA ACTUALIZAR COLOR VIA AJAX ---
@admin_bp.route('/update_service_color_ajax', methods=['POST'])
@admin_required
def update_service_color_ajax():
    data = request.get_json()
    if not data:
        return jsonify(status='error', message='No se recibieron datos JSON.'), 400

    service_id = data.get('service_id')
    new_color = data.get('border_color')

    if not service_id or new_color is None:
        return jsonify(status='error', message='Faltan datos (ID de servicio o color).'), 400

    try:
        service_id = int(service_id)
    except ValueError:
        return jsonify(status='error', message='ID de servicio inválido.'), 400

    service = ServiceModel.query.get(service_id)
    if not service:
        return jsonify(status='error', message='Servicio no encontrado.'), 404

    if not isinstance(new_color, str) or not re.match(r'^#[0-9a-fA-F]{6}$', new_color):
        return jsonify(status='error', message=f'Formato de color inválido: {new_color}'), 400

    try:
        service.border_color = new_color
        db.session.commit()

        return jsonify(status='ok', message='Color actualizado.')
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error al actualizar color del servicio {service_id}: {e}")
        return jsonify(status='error', message='Error interno al guardar el color.'), 500
# --- FIN NUEVA RUTA ---

# =========== NUEVA RUTA PARA LISTAR ICONOS ===========
@admin_bp.route("/list_icons_ajax", methods=["GET"])
@admin_required
def list_icons_ajax():
    """
    Lista los nombres de archivo de imágenes (.png, .jpg, .svg, etc.)
    encontrados en la carpeta 'static/images/'.
    """
    try:
        # Construir la ruta absoluta a la carpeta de imágenes estáticas
        image_folder_path = os.path.join(current_app.static_folder, 'images')

        if not os.path.isdir(image_folder_path):
            current_app.logger.error(f"La carpeta de imágenes no existe: {image_folder_path}")
            return jsonify({"status": "error", "message": "Carpeta de imágenes no encontrada."}), 404

        allowed_extensions = ('.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico')
        icon_files = []
        for filename in os.listdir(image_folder_path):
            if os.path.isfile(os.path.join(image_folder_path, filename)) and \
               filename.lower().endswith(allowed_extensions):
                icon_files.append(filename)

        icon_files.sort()

        return jsonify({"status": "ok", "icons": icon_files})

    except Exception as e:
        current_app.logger.error(f"Error al listar iconos: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al listar iconos."}), 500

@admin_bp.route("/update_service_gradient_ajax", methods=["POST"])
@admin_required
def update_service_gradient_ajax():
    """
    Actualiza el degradado de colores de un servicio (border_color y gradient_color)
    """
    try:
        data = request.get_json()
        service_id = data.get("service_id")
        border_color = data.get("border_color", CODIGOS_NORMAL_COLOR1)
        gradient_color = data.get("gradient_color", CODIGOS_NORMAL_COLOR2)

        if not service_id:
            return jsonify({"status": "error", "message": "ID de servicio requerido."}), 400

        service = ServiceModel.query.get_or_404(service_id)
        service.border_color = border_color
        service.gradient_color = gradient_color
        db.session.commit()

        return jsonify({"status": "ok", "message": f"Degradado del servicio '{service.name}' actualizado."}), 200

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error actualizando degradado del servicio: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al actualizar el degradado."}), 500

@admin_bp.route("/save_global_alias_colors_ajax", methods=["POST"])
@admin_required
def save_global_alias_colors_ajax():
    """Guarda los colores globales para alias"""
    try:
        data = request.get_json()
        color1 = data.get("color1", "#000000")
        color2 = data.get("color2", "#000000")
        
        # Actualizar todos los alias existentes con los nuevos colores
        from app.models.alias import ServiceAlias
        aliases = ServiceAlias.query.all()
        for alias in aliases:
            alias.border_color = color1      # Color 1 del degradado
            alias.gradient_color = color2    # Color 2 del degradado
        
        db.session.commit()
        
        return jsonify({
            "status": "ok",
            "message": "Colores de alias guardados correctamente"
        })
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error guardando colores globales de alias: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al guardar colores de alias."}), 500

@admin_bp.route("/save_global_click_colors_ajax", methods=["POST"])
def save_global_click_colors_ajax():
    """Guarda los colores globales para cuando se da clic"""
    try:
        data = request.get_json()
        color1 = safe_hex(data.get("color1"), CODIGOS_CLICK_COLOR1)
        color2 = safe_hex(data.get("color2"), CODIGOS_CLICK_COLOR2)
        color_dark = safe_hex(data.get("color_dark"), UI_CLICK_DARK)
        
        # Actualizar todos los servicios con los nuevos colores de clic
        services = ServiceModel.query.all()
        for service in services:
            service.click_color1 = color1
            service.click_color2 = color2
        
        db.session.commit()
        save_ui_click_colors(color1, color2, color_dark)
        
        return jsonify({
            "status": "ok",
            "message": "Colores de clic guardados correctamente"
        })
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error guardando colores globales de clic: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al guardar colores de clic."}), 500

@admin_bp.route("/save_global_normal_colors_ajax", methods=["POST"])
def save_global_normal_colors_ajax():
    """Guarda los colores globales para sin darle clic (normales)"""
    try:
        data = request.get_json()
        color1 = safe_hex(data.get("color1"), CODIGOS_NORMAL_COLOR1)
        color2 = safe_hex(data.get("color2"), CODIGOS_NORMAL_COLOR2)
        
        # Actualizar todos los servicios con los nuevos colores normales
        services = ServiceModel.query.all()
        for service in services:
            service.border_color = color1
            service.gradient_color = color2
        
        db.session.commit()
        save_ui_static_colors(color1, color2)
        
        return jsonify({
            "status": "ok",
            "message": "Colores normales guardados correctamente"
        })
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error guardando colores globales normales: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al guardar colores normales."}), 500

@admin_bp.route("/get_global_colors_ajax", methods=["GET"])
@admin_required
def get_global_colors_ajax():
    """Obtiene los colores globales actuales"""
    try:
        # Obtener colores más recientes de servicios (excluyendo NULL)
        from app.models.alias import ServiceAlias
        
        # Para colores normales, buscar el servicio más reciente con colores definidos
        service_with_normal = ServiceModel.query.filter(
            ServiceModel.border_color.isnot(None),
            ServiceModel.gradient_color.isnot(None)
        ).order_by(ServiceModel.id.desc()).first()
        
        # Para colores de clic, buscar el servicio más reciente con colores de clic definidos
        service_with_click = ServiceModel.query.filter(
            ServiceModel.click_color1.isnot(None),
            ServiceModel.click_color2.isnot(None)
        ).order_by(ServiceModel.id.desc()).first()
        
        # Para colores de alias, buscar el alias más reciente con color definido
        alias_with_color = ServiceAlias.query.filter(
            ServiceAlias.border_color.isnot(None)
        ).order_by(ServiceAlias.id.desc()).first()
        
        # Valores por defecto
        normal_colors = {
            "color1": service_with_normal.border_color if service_with_normal else CODIGOS_NORMAL_COLOR1,
            "color2": service_with_normal.gradient_color if service_with_normal else CODIGOS_NORMAL_COLOR2
        }

        click_colors = {
            "color1": service_with_click.click_color1 if service_with_click else CODIGOS_CLICK_COLOR1,
            "color2": service_with_click.click_color2 if service_with_click else CODIGOS_CLICK_COLOR2,
            "color_dark": UI_CLICK_DARK,
        }
        try:
            from app.admin.ui_chrome import get_ui_chrome_colors
            chrome = get_ui_chrome_colors()
            click_colors["color_dark"] = chrome["click_dark"]
        except Exception:
            pass

        alias_colors = {
            "color1": alias_with_color.border_color if alias_with_color else CODIGOS_ALIAS_COLOR1,
            "color2": alias_with_color.gradient_color if alias_with_color else CODIGOS_ALIAS_COLOR2
        }
        
        return jsonify({
            "status": "ok",
            "normal_colors": normal_colors,
            "click_colors": click_colors,
            "alias_colors": alias_colors
        })
        
    except Exception as e:
        current_app.logger.error(f"Error obteniendo colores globales: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al obtener colores."}), 500

@admin_bp.route("/check_visibility_conflict_ajax", methods=["POST"])
@admin_required
def check_visibility_conflict_ajax():
    """Verifica conflictos entre modos de visibilidad on-no-usuarios y on-no-usuarios-no-visible"""
    try:
        data = request.get_json()
        conflict_mode = data.get("conflict_mode")
        current_service_id = data.get("current_service_id")
        
        # Buscar servicios con el modo conflictivo (excluyendo el servicio actual)
        conflicting_services = ServiceModel.query.filter(
            ServiceModel.visibility_mode == conflict_mode,
            ServiceModel.id != current_service_id
        ).all()
        
        if conflicting_services:
            service_names = [srv.name for srv in conflicting_services]
            return jsonify({
                "status": "conflict",
                "conflicting_services": service_names,
                "message": f"Hay servicios con modo '{conflict_mode}' activos"
            })
        else:
            return jsonify({
                "status": "ok",
                "message": "No hay conflictos de visibilidad"
            })
            
    except Exception as e:
        current_app.logger.error(f"Error verificando conflicto de visibilidad: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al verificar conflictos."}), 500

@admin_bp.route("/check_visibility_uniqueness_ajax", methods=["POST"])
@admin_required
def check_visibility_uniqueness_ajax():
    """Verifica que solo haya un servicio con modo on-no-usuarios-no-visible"""
    try:
        data = request.get_json()
        mode = data.get("mode")
        current_service_id = data.get("current_service_id")
        
        # Solo verificar unicidad para on-no-usuarios-no-visible y sms
        if mode not in ["on-no-usuarios-no-visible", "sms"]:
            return jsonify({"status": "ok", "message": "Modo no requiere unicidad"})
        
        # Buscar otros servicios con el mismo modo (excluyendo el servicio actual)
        existing_service = ServiceModel.query.filter(
            ServiceModel.visibility_mode == mode,
            ServiceModel.id != current_service_id
        ).first()
        
        if existing_service:
            return jsonify({
                "status": "duplicate",
                "existing_service": existing_service.name,
                "message": f"Ya existe un servicio con modo '{mode}'"
            })
        else:
            return jsonify({
                "status": "ok",
                "message": "No hay duplicados"
            })
            
    except Exception as e:
        current_app.logger.error(f"Error verificando unicidad de visibilidad: {e}", exc_info=True)
        return jsonify({"status": "error", "message": "Error interno al verificar unicidad."}), 500

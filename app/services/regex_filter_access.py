# -*- coding: utf-8 -*-
"""Bloqueo masivo de regex/filtro por usuario o por sub-usuarios del padre."""

from flask import current_app
from sqlalchemy import delete, select

from app.extensions import db
from app.models.filters import (
    FilterModel,
    RegexModel,
    filter_blocked_principals,
    filter_blocked_subusers,
    regex_blocked_principals,
    regex_blocked_subusers,
)
from app.models.user import User

LOCK_USERS_MSG = (
    "Debe estar activo en el botón de Usuarios de la plantilla Regex y filtro."
)
LOCK_SUBUSERS_MSG = (
    "Debe estar activo en el botón de Sub-usuarios de la plantilla Regex y filtro."
)

_TABLES = {
    ("regex", "users"): regex_blocked_principals,
    ("regex", "subusers"): regex_blocked_subusers,
    ("filter", "users"): filter_blocked_principals,
    ("filter", "subusers"): filter_blocked_subusers,
}
_ITEM_COL = {"regex": "regex_id", "filter": "filter_id"}
_USER_COL = {"users": "user_id", "subusers": "parent_user_id"}
_MODELS = {"regex": RegexModel, "filter": FilterModel}


def _table(kind, scope):
    table = _TABLES.get((kind, scope))
    if table is None:
        raise ValueError("tipo o alcance inválido")
    return table


def principal_users_for_access():
    """Usuarios principales (no admin del sitio) para el modal."""
    admin_name = (current_app.config.get("ADMIN_USER") or "admin").strip()
    query = User.query.filter(User.parent_id.is_(None))
    if admin_name:
        query = query.filter(User.username != admin_name)
    return query.order_by(User.username.asc(), User.id.asc()).all()


def blocked_ids(kind, scope, user_id):
    """IDs de regex/filtro bloqueados para ese usuario o padre."""
    if not user_id:
        return set()
    table = _table(kind, scope)
    item_col = getattr(table.c, _ITEM_COL[kind])
    user_col = getattr(table.c, _USER_COL[scope])
    rows = db.session.execute(select(item_col).where(user_col == int(user_id))).all()
    return {int(row[0]) for row in rows}


def blocked_user_ids(kind, scope, item_id):
    table = _table(kind, scope)
    item_col = getattr(table.c, _ITEM_COL[kind])
    user_col = getattr(table.c, _USER_COL[scope])
    rows = db.session.execute(select(user_col).where(item_col == int(item_id))).all()
    return {int(row[0]) for row in rows}


def blocked_ids_for_subusers_of(kind, parent_id):
    """Bloqueo del padre en Usuarios + bloqueo masivo de Sub-usuarios."""
    if not parent_id:
        return set()
    return blocked_ids(kind, "users", parent_id) | blocked_ids(kind, "subusers", parent_id)


def subusers_email_lock(item_id, parent_allowed_ids, users_blocked, template_blocked):
    """Misma fila gris y mensaje que el padre, si Usuarios lo tiene desactivado."""
    users_locked = item_id in users_blocked
    template_locked = item_id in template_blocked
    parent_locked = item_id not in parent_allowed_ids
    locked = bool(users_locked or template_locked or parent_locked)
    if users_locked:
        return locked, "template", LOCK_USERS_MSG
    if template_locked:
        return locked, "template", LOCK_SUBUSERS_MSG
    if parent_locked:
        return locked, "parent", ""
    return False, "", ""


def blocked_item_ids_for_user(kind, user):
    if not user:
        return set()
    parent_id = getattr(user, "parent_id", None)
    if parent_id:
        return blocked_ids_for_subusers_of(kind, parent_id)
    return blocked_ids(kind, "users", user.id)


def subtract_template_blocks(user, regex_ids, filter_ids):
    """Quita regex/filtros bloqueados en la plantilla, sin tocar el resto de permisos."""
    regex_ids = set(regex_ids or [])
    filter_ids = set(filter_ids or [])
    if not user:
        return regex_ids, filter_ids
    regex_ids -= blocked_item_ids_for_user("regex", user)
    filter_ids -= blocked_item_ids_for_user("filter", user)
    return regex_ids, filter_ids


def filter_search_regexes_filters(user, regexes, filters):
    """Misma regla de Usuarios/Sub-usuarios en web, API y Telegram."""
    regexes = list(regexes or [])
    filters = list(filters or [])
    if not user:
        return regexes, filters
    blocked_regex = blocked_item_ids_for_user("regex", user)
    blocked_filter = blocked_item_ids_for_user("filter", user)
    if not blocked_regex and not blocked_filter:
        return regexes, filters
    return (
        [item for item in regexes if getattr(item, "id", None) not in blocked_regex],
        [item for item in filters if getattr(item, "id", None) not in blocked_filter],
    )


def replace_blocks(kind, scope, item_id, blocked_user_ids_set):
    table = _table(kind, scope)
    item_col = getattr(table.c, _ITEM_COL[kind])
    user_col = getattr(table.c, _USER_COL[scope])
    item_id = int(item_id)
    db.session.execute(delete(table).where(item_col == item_id))
    seen = set()
    rows = []
    for raw in blocked_user_ids_set or []:
        try:
            uid = int(raw)
        except (TypeError, ValueError):
            continue
        if uid in seen:
            continue
        seen.add(uid)
        rows.append({_ITEM_COL[kind]: item_id, _USER_COL[scope]: uid})
    if rows:
        db.session.execute(table.insert(), rows)


def list_access_users(kind, scope, item_id):
    model = _MODELS.get(kind)
    if model is None or scope not in ("users", "subusers"):
        raise ValueError("tipo o alcance inválido")
    item = model.query.get(int(item_id))
    if item is None:
        return None, [], ""
    blocked = blocked_user_ids(kind, scope, item.id)
    users = []
    for user in principal_users_for_access():
        users.append({
            "id": user.id,
            "username": user.username or "",
            "checked": user.id not in blocked,
        })
    title = (getattr(item, "description", None) or "").strip()
    return item, users, title


def save_access_users(kind, scope, item_id, checked_ids):
    model = _MODELS.get(kind)
    if model is None or scope not in ("users", "subusers"):
        raise ValueError("tipo o alcance inválido")
    item = model.query.get(int(item_id))
    if item is None:
        return False
    allowed_ids = {user.id for user in principal_users_for_access()}
    checked = set()
    for raw in checked_ids or []:
        try:
            uid = int(raw)
        except (TypeError, ValueError):
            continue
        if uid in allowed_ids:
            checked.add(uid)
    replace_blocks(kind, scope, item.id, allowed_ids - checked)
    db.session.commit()
    return True


def drop_blocked_new_ids(kind, scope, owner_id, incoming_ids, current_ids):
    """No deja activar un id bloqueado; los que ya estaban se quedan."""
    incoming = set(incoming_ids or [])
    current = set(current_ids or [])
    if scope == "subusers":
        blocked = blocked_ids_for_subusers_of(kind, owner_id)
    else:
        blocked = blocked_ids(kind, "users", owner_id)
    return (incoming - blocked) | (current & blocked)


def ensure_parent_codigos_defaults(parent):
    """Si el padre nunca guardó defaults, copia sus regex/filtros permitidos."""
    if not parent or not getattr(parent, "can_create_subusers", False):
        return False
    touched = False
    if parent.default_regexes_for_subusers.count() == 0 and parent.regexes_allowed:
        parent.default_regexes_for_subusers = list(parent.regexes_allowed)
        touched = True
    if parent.default_filters_for_subusers.count() == 0 and parent.filters_allowed:
        parent.default_filters_for_subusers = list(parent.filters_allowed)
        touched = True
    if touched:
        db.session.commit()
    return touched

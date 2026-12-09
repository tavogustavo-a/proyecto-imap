# -*- coding: utf-8 -*-
"""Roles con nombre y precios globales que esos roles usarán en la tienda."""
from __future__ import annotations

from decimal import Decimal, InvalidOperation

from sqlalchemy import inspect, text

from app.extensions import db


class GlobalRole(db.Model):
    __tablename__ = 'global_roles'
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False, unique=True)
    settings_json = db.Column(db.Text, nullable=True)
    tipo_ready = db.Column(db.Boolean, nullable=False, default=False, server_default='0')
    roles_ready = db.Column(db.Boolean, nullable=False, default=False, server_default='0')


class GlobalRoleProduct(db.Model):
    __tablename__ = 'global_role_products'
    product_id = db.Column(db.Integer, primary_key=True)
    price_cop = db.Column(db.Numeric(12, 2), nullable=True)
    price_usd = db.Column(db.Numeric(12, 2), nullable=True)
    visible_in_store = db.Column(db.Boolean, nullable=False, default=True, server_default='1')


def ensure_global_roles_schema() -> None:
    insp = inspect(db.engine)
    dialect = getattr(db.engine.dialect, 'name', '') or ''
    if not insp.has_table('global_roles'):
        if dialect == 'postgresql':
            ddl = (
                'CREATE TABLE global_roles ('
                'id SERIAL PRIMARY KEY, '
                'name VARCHAR(80) NOT NULL UNIQUE)'
            )
        else:
            ddl = (
                'CREATE TABLE global_roles ('
                'id INTEGER PRIMARY KEY AUTOINCREMENT, '
                'name VARCHAR(80) NOT NULL UNIQUE)'
            )
        db.session.execute(text(ddl))
        db.session.commit()
    if not insp.has_table('global_role_products'):
        if dialect == 'postgresql':
            ddl = (
                'CREATE TABLE global_role_products ('
                'product_id INTEGER PRIMARY KEY, '
                'price_cop NUMERIC(12, 2), '
                'price_usd NUMERIC(12, 2), '
                'visible_in_store BOOLEAN NOT NULL DEFAULT TRUE)'
            )
        else:
            ddl = (
                'CREATE TABLE global_role_products ('
                'product_id INTEGER PRIMARY KEY, '
                'price_cop NUMERIC(12, 2), '
                'price_usd NUMERIC(12, 2), '
                'visible_in_store INTEGER NOT NULL DEFAULT 1)'
            )
        db.session.execute(text(ddl))
        db.session.commit()
    user_cols = {col['name'] for col in insp.get_columns('users')}
    if 'global_role_id' not in user_cols:
        db.session.execute(text('ALTER TABLE users ADD COLUMN global_role_id INTEGER'))
        db.session.commit()
    role_cols = {col['name'] for col in inspect(db.engine).get_columns('global_roles')}
    if 'settings_json' not in role_cols:
        db.session.execute(text('ALTER TABLE global_roles ADD COLUMN settings_json TEXT'))
    if 'tipo_ready' not in role_cols:
        db.session.execute(text('ALTER TABLE global_roles ADD COLUMN tipo_ready INTEGER NOT NULL DEFAULT 0'))
    if 'roles_ready' not in role_cols:
        db.session.execute(text('ALTER TABLE global_roles ADD COLUMN roles_ready INTEGER NOT NULL DEFAULT 0'))
    db.session.commit()


def _money(value) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def store_hidden_product_ids() -> set:
    """Productos con Ver en tienda apagado en Productos globales. Sin fila, sigue visible."""
    ensure_global_roles_schema()
    hidden = set()
    for row in GlobalRoleProduct.query.all():
        if row.visible_in_store:
            continue
        try:
            hidden.add(int(row.product_id))
        except (TypeError, ValueError):
            continue
    return hidden


def role_price_overrides() -> dict:
    ensure_global_roles_schema()
    out = {}
    for row in GlobalRoleProduct.query.all():
        out[int(row.product_id)] = row
    return out


def apply_role_prices(products) -> None:
    """El precio de tienda es el de Roles. No se resta descuento adicional."""
    if not products:
        return
    overrides = role_price_overrides()
    for product in products:
        try:
            pid = int(product.id)
        except (TypeError, ValueError, AttributeError):
            continue
        row = overrides.get(pid)
        if row is not None and row.price_cop is not None:
            product.price_cop = row.price_cop
        if row is not None and row.price_usd is not None:
            product.price_usd = row.price_usd
        product.discount_cop_extra = 0
        product.discount_usd_extra = 0


def role_unit_price(product, tipo: str):
    """Precio del rol para una moneda, o None si ese producto no tiene precio de rol."""
    if not product:
        return None
    try:
        pid = int(product.id)
    except (TypeError, ValueError, AttributeError):
        return None
    row = role_price_overrides().get(pid)
    if row is None:
        return None
    kind = (tipo or '').strip().upper()
    raw = row.price_usd if kind == 'USD' else row.price_cop
    if raw is None:
        return None
    try:
        return max(0.0, float(raw))
    except (TypeError, ValueError):
        return None


def parse_price(raw) -> Decimal | None:
    if raw is None or raw == '':
        return None
    try:
        number = Decimal(str(raw).replace(',', '.'))
    except (InvalidOperation, ValueError):
        return None
    if number < 0:
        return None
    return number.quantize(Decimal('0.01'))


def empty_role_settings() -> dict:
    return {
        'tipo_precio': None,
        'soporte_licencias': False,
        'recarga_automatica': False,
        'proveedor': False,
        'reserva_otro_dia': False,
        'can_create_subusers': False,
        'productos_permitidos': None,
        'tools': None,
    }


def read_role_settings(role) -> dict:
    import json
    base = empty_role_settings()
    raw = getattr(role, 'settings_json', None)
    if not raw:
        return base
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return base
    if not isinstance(data, dict):
        return base
    tipo = str(data.get('tipo_precio') or '').strip().upper()
    base['tipo_precio'] = tipo if tipo in ('USD', 'COP') else None
    for key in ('soporte_licencias', 'recarga_automatica', 'proveedor', 'reserva_otro_dia', 'can_create_subusers'):
        base[key] = bool(data.get(key))
    if 'productos_permitidos' in data and data.get('productos_permitidos') is not None:
        chosen = []
        for pid in data.get('productos_permitidos') or []:
            try:
                chosen.append(int(pid))
            except (TypeError, ValueError):
                continue
        base['productos_permitidos'] = chosen
    if 'tools' in data and data.get('tools') is not None:
        tools = []
        for item in data.get('tools') or []:
            if not isinstance(item, dict):
                continue
            kind = str(item.get('type') or '').strip()
            try:
                rid = int(item.get('id'))
            except (TypeError, ValueError):
                continue
            if kind:
                tools.append({'id': rid, 'type': kind})
        base['tools'] = tools
    return base


def role_is_ready(role) -> bool:
    return bool(getattr(role, 'tipo_ready', False)) and bool(getattr(role, 'roles_ready', False))


def freeze_role_user_links(requested_ids, current_users):
    """Un usuario con rol conserva su vínculo. El resto sigue lo que manda el formulario."""
    from app.models.user import User

    current_ids = {int(user.id) for user in current_users if user is not None}
    requested = set()
    for raw in requested_ids or []:
        try:
            requested.add(int(raw))
        except (TypeError, ValueError):
            continue
    pool = requested | current_ids
    if not pool:
        return set()
    locked = {
        row[0]
        for row in User.query.filter(
            User.id.in_(pool),
            User.global_role_id.isnot(None),
        ).with_entities(User.id).all()
    }
    return (requested - locked) | (current_ids & locked)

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


def _money(value) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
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

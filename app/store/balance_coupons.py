# -*- coding: utf-8 -*-
"""Cupón de saldo general. Reserva el saldo de la tienda y lo replica en el bloc."""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime

from sqlalchemy import inspect, text

from app.extensions import db

_schema_ready = False
_BLOC_ENV = os.environ.get(
    "BLOC_PROJECT_ENV",
    r"D:\proyectos\14. proyecto alarma bloc de notas\.env",
)


def ensure_balance_coupon_schema():
    global _schema_ready
    if _schema_ready:
        return True
    try:
        insp = inspect(db.engine)
        names = set(insp.get_table_names())
        dialect = getattr(db.engine.dialect, "name", "") or ""
        if "store_balance_coupons" not in names:
            if dialect == "postgresql":
                ddl = """
                    CREATE TABLE IF NOT EXISTS store_balance_coupons (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        username VARCHAR(120) NOT NULL,
                        audience VARCHAR(20),
                        target_name VARCHAR(120),
                        amount DOUBLE PRECISION NOT NULL DEFAULT 0,
                        currency VARCHAR(3) NOT NULL DEFAULT 'COP',
                        product_code VARCHAR(40) NOT NULL DEFAULT 'bloc_notas',
                        code VARCHAR(16) NOT NULL DEFAULT '',
                        status VARCHAR(20) NOT NULL DEFAULT 'pending',
                        uses INTEGER NOT NULL DEFAULT 1,
                        days INTEGER NOT NULL DEFAULT 0,
                        created_at TIMESTAMP
                    )
                """
            else:
                ddl = """
                    CREATE TABLE IF NOT EXISTS store_balance_coupons (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        user_id INTEGER NOT NULL,
                        username VARCHAR(120) NOT NULL,
                        audience VARCHAR(20),
                        target_name VARCHAR(120),
                        amount REAL NOT NULL DEFAULT 0,
                        currency VARCHAR(3) NOT NULL DEFAULT 'COP',
                        product_code VARCHAR(40) NOT NULL DEFAULT 'bloc_notas',
                        code VARCHAR(16) NOT NULL DEFAULT '',
                        status VARCHAR(20) NOT NULL DEFAULT 'pending',
                        uses INTEGER NOT NULL DEFAULT 1,
                        days INTEGER NOT NULL DEFAULT 0,
                        created_at TIMESTAMP
                    )
                """
            db.session.execute(text(ddl))
            db.session.commit()
        else:
            cols = {c["name"].lower() for c in insp.get_columns("store_balance_coupons")}
            alters = []
            if "code" not in cols:
                alters.append("ALTER TABLE store_balance_coupons ADD COLUMN code VARCHAR(16) DEFAULT ''")
            if "status" not in cols:
                alters.append("ALTER TABLE store_balance_coupons ADD COLUMN status VARCHAR(20) DEFAULT 'pending'")
            if "uses" not in cols:
                alters.append("ALTER TABLE store_balance_coupons ADD COLUMN uses INTEGER DEFAULT 1")
            if "days" not in cols:
                alters.append("ALTER TABLE store_balance_coupons ADD COLUMN days INTEGER DEFAULT 0")
            for statement in alters:
                db.session.execute(text(statement))
            if alters:
                db.session.commit()
        _schema_ready = True
        return True
    except Exception:
        db.session.rollback()
        return False


def wallet_currency(user):
    prices = user.user_prices if isinstance(getattr(user, "user_prices", None), dict) else {}
    if str(prices.get("tipo_precio") or "COP").strip().upper() == "USD":
        return "USD", "saldo_usd"
    return "COP", "saldo_cop"


def partner_key():
    key = os.environ.get("BLOC_PARTNER_KEY", "").strip()
    if key:
        return key
    try:
        with open(_BLOC_ENV, encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("BLOC_PARTNER_KEY="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        return ""
    return ""


def notepad_health():
    url = os.environ.get("BLOC_HEALTH_URL", "http://127.0.0.1:8754/api/partner/health")
    try:
        with urllib.request.urlopen(url, timeout=1.5) as response:
            body = json.loads(response.read().decode("utf-8"))
        return bool(isinstance(body, dict) and body.get("ok"))
    except Exception:
        return False


def project_linked():
    from app.models.user import LinkedProject
    from app.store.partner_api import partner_ips_for_user

    rows = (
        LinkedProject.query.filter_by(enabled=True)
        .order_by(LinkedProject.id.desc())
        .all()
    )
    for project in rows:
        code = (project.product_code or "").strip()
        if code and code != "bloc_notas":
            continue
        if not project.user or not partner_ips_for_user(project.user):
            continue
        if not code:
            project.product_code = "bloc_notas"
            if not (project.name or "").strip() or (project.name or "").strip() == "Bloc de notas":
                project.name = "Notas Tupremiumm"
            db.session.commit()
        return True
    return False


def linked_notepad_url():
    """Dirección pública del proyecto de notas vinculado."""
    from app.models.user import LinkedProject
    from app.store.partner_api import partner_ips_for_user

    fallback = "https://notas.tupremiumm.com/"
    rows = (
        LinkedProject.query.filter_by(enabled=True)
        .order_by(LinkedProject.id.desc())
        .all()
    )
    for project in rows:
        code = (project.product_code or "").strip()
        if code and code != "bloc_notas":
            continue
        if not project.user or not partner_ips_for_user(project.user):
            continue
        raw = (project.url or "").strip()
        if raw.startswith("http") and "/api/" not in raw:
            return raw if raw.endswith("/") else raw + "/"
        return fallback
    return fallback


def notas_configured():
    """El proyecto está en la API. No consulta al otro servidor."""
    return bool(project_linked() and partner_key())


def saldo_cupon_ready():
    return notas_configured()


def _bloc_post(path, payload):
    url = os.environ.get("BLOC_API_URL", "http://127.0.0.1:8754/api/partner/coupons")
    if path != "/api/partner/coupons":
        url = url.rstrip("/")
        if url.endswith("/api/partner/coupons"):
            url = url[: -len("/api/partner/coupons")] + path
        else:
            url = "http://127.0.0.1:8754" + path
    key = partner_key()
    body = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "X-Bloc-Key": key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise RuntimeError(detail or "El bloc no respondió.") from error


def normalize_code(raw):
    return re.sub(r"[^A-Za-z0-9]", "", str(raw or "")).upper()[:16]


def create_balance_coupon(admin, amount, code, uses, days):
    from app.store.models import BalanceCoupon

    currency, field = wallet_currency(admin)
    total = round(float(amount) * max(int(uses), 1), 2)
    current = round(float(getattr(admin, field, 0) or 0), 2)
    if current + 1e-9 < total:
        raise ValueError("No alcanza el saldo de la tienda para ese cupón.")
    setattr(admin, field, round(current - total, 2))
    row = BalanceCoupon(
        user_id=admin.id,
        username=admin.username,
        audience="",
        target_name="",
        amount=round(float(amount), 2),
        currency=currency,
        product_code="bloc_notas",
        code=code,
        status="pending",
        uses=int(uses),
        days=int(days or 0),
        created_at=datetime.utcnow(),
    )
    db.session.add(row)
    db.session.commit()
    try:
        _bloc_post("/api/partner/coupons", {
            "amount": row.amount,
            "code": code,
            "uses": uses,
            "days": days,
            "currency": currency,
            "actor": admin.username,
            "project": "imap",
            "note": "Saldo cupón",
        })
    except Exception:
        setattr(admin, field, current)
        row.status = "cancelled"
        db.session.commit()
        raise
    return row, round(float(getattr(admin, field, 0) or 0), 2), currency


def cancel_balance_coupon(row):
    from app.models.user import User

    if (row.status or "") != "pending":
        raise ValueError("Ese cupón ya no se puede cancelar.")
    try:
        _bloc_post("/api/partner/coupons/cancel", {"code": row.code})
    except RuntimeError as exc:
        text_error = str(exc)
        if "ya se usó" in text_error.lower() or "409" in text_error:
            row.status = "used"
            db.session.commit()
            raise ValueError("Ese cupón ya se usó en el bloc.") from exc
        raise
    admin = User.query.get(row.user_id)
    if admin:
        _currency, field = wallet_currency(admin)
        total = round(float(row.amount or 0) * max(int(row.uses or 1), 1), 2)
        setattr(admin, field, round(float(getattr(admin, field, 0) or 0) + total, 2))
    row.status = "cancelled"
    db.session.commit()
    return row


def mark_coupon_used(code, username, role):
    from app.store.models import BalanceCoupon

    row = (
        BalanceCoupon.query.filter_by(code=code, status="pending")
        .order_by(BalanceCoupon.id.desc())
        .first()
    )
    if not row:
        return None
    row.status = "used"
    row.target_name = (username or "")[:120]
    row.audience = (role or "registro")[:20]
    db.session.commit()
    return row

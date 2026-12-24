# -*- coding: utf-8 -*-
"""Normalización compartida de correos permitidos (manual + Licencias → AllowedEmail)."""

from __future__ import annotations

import re

# Misma forma que app.api.validate_email_format / EMAIL_REGEX
ALLOWED_EMAIL_REGEX = re.compile(
    r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$'
)

# Extrae el primer correo válido dentro de una credencial (p. ej. "user@x.com:pass" o "user@x.com (1) clave")
ALLOWED_EMAIL_EXTRACT_RE = re.compile(
    r'[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}'
)


_2FA_TAIL = re.compile(r'(?:\s*\(\s*2fa\s*\)|\s+2fa)\s*$', re.IGNORECASE)


def canonical_stored_email(raw, force_2fa: bool = False) -> str | None:
    """Guarda el correo en minúsculas. Si lleva 2fa o el botón es 2FA, queda «correo (2fa)»."""
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    marked = force_2fa or bool(_2FA_TAIL.search(text))
    base_text = _2FA_TAIL.sub('', text).strip()
    email = normalize_allowed_email(base_text if base_text else text)
    if not email:
        return None
    return f'{email} (2fa)' if marked else email


def search_terms_ignoring_2fa(search_text: str) -> list[str]:
    """Al buscar, 2fa y (2fa) no cuentan: solo es una referencia visual."""
    terms = []
    for token in re.split(r'[,\n\r\s]+', search_text or ''):
        term = token.strip().lower()
        if not term or term in ('2fa', '(2fa)'):
            continue
        term = _2FA_TAIL.sub('', term).strip()
        if term and term not in ('2fa', '(2fa)'):
            terms.append(term)
    return terms


def delete_allowed_email_rows(raw_emails, user_ids=None) -> int:
    """Quita el correo de las listas indicadas, en cualquier forma guardada, también «correo (2fa)».

    user_ids=None recorre todos los usuarios y sub-usuarios.
    No toca SMS, la configuración 2FA ni los correos vinculados a un botón.
    """
    from app.models.user import AllowedEmail

    bases = set()
    for raw in raw_emails or []:
        base = normalize_allowed_email(raw)
        if base:
            bases.add(base)
    if not bases:
        return 0
    query = AllowedEmail.query
    if user_ids is not None:
        ids = [int(uid) for uid in user_ids]
        if not ids:
            return 0
        query = query.filter(AllowedEmail.user_id.in_(ids))
    rows = query.with_entities(AllowedEmail.id, AllowedEmail.email).all()
    matched = [row_id for row_id, stored in rows if normalize_allowed_email(stored) in bases]
    deleted = 0
    for start in range(0, len(matched), 400):
        chunk = matched[start:start + 400]
        deleted += AllowedEmail.query.filter(AllowedEmail.id.in_(chunk)).delete(synchronize_session=False)
    return int(deleted or 0)


def delete_emails_from_everyone(raw_emails) -> int:
    """Quita el correo de todos los usuarios y sub-usuarios. No toca SMS ni botones."""
    return delete_allowed_email_rows(raw_emails, user_ids=None)


def gmail_alias_bases(email: str) -> list[str]:
    """Gmail trata user+tag@gmail.com como el mismo buzón que user@gmail.com."""
    en = (email or "").strip().lower()
    if "@" not in en or "+" not in en.split("@", 1)[0]:
        return []
    loc, dom = en.rsplit("@", 1)
    if dom not in ("gmail.com", "googlemail.com"):
        return []
    local = loc.split("+", 1)[0].strip()
    if not local:
        return []
    out = [f"{local}@{dom}"]
    other = "googlemail.com" if dom == "gmail.com" else "gmail.com"
    alt = f"{local}@{other}"
    if alt not in out:
        out.append(alt)
    return out


def normalize_allowed_email(raw) -> str | None:
    """
    Devuelve email en minúsculas listo para AllowedEmail, o None si no es válido.
    Acepta tokens con basura alrededor (extrae el primer match).
    """
    if raw is None:
        return None
    s = str(raw).strip().lower()
    if not s or len(s) > 254:
        return None
    if ALLOWED_EMAIL_REGEX.match(s):
        return s
    m = ALLOWED_EMAIL_EXTRACT_RE.search(s)
    if not m:
        return None
    email = m.group(0).strip().lower()
    if not ALLOWED_EMAIL_REGEX.match(email):
        return None
    return email

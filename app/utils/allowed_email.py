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


def delete_emails_from_everyone(raw_emails) -> int:
    """Quita el correo de todas las listas, también si está guardado como «correo (2fa)», y de las configuraciones 2FA."""
    from sqlalchemy import func

    from app import db
    from app.models.user import AllowedEmail
    from app.store.models import TwoFAConfig

    bases = []
    seen = set()
    for raw in raw_emails or []:
        base = normalize_allowed_email(raw)
        if not base or base in seen:
            continue
        seen.add(base)
        bases.append(base)
    if not bases:
        return 0
    variants = []
    for base in bases:
        variants.append(base)
        variants.append(f"{base} (2fa)")
    deleted = AllowedEmail.query.filter(
        func.lower(func.trim(AllowedEmail.email)).in_(variants)
    ).delete(synchronize_session=False)
    removed_2fa = 0
    for cfg in TwoFAConfig.query.all():
        current = cfg.get_emails_list()
        kept = [email for email in current if normalize_allowed_email(email) not in seen]
        if len(kept) == len(current):
            continue
        removed_2fa += len(current) - len(kept)
        if kept:
            cfg.emails = ", ".join(kept)
        else:
            db.session.delete(cfg)
    return int(deleted or 0) + removed_2fa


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

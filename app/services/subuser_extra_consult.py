# -*- coding: utf-8 -*-
"""Permiso extra de 2FA y SMS del sub-usuario (el correo se asigna en Editar)."""


def _subuser_flag(user, attr, default=True):
    if not user or not getattr(user, "parent_id", None):
        return True
    val = getattr(user, attr, default)
    if val is None:
        return default
    return bool(val)


def may_consult_twofa(user):
    return _subuser_flag(user, "subuser_consult_2fa", True)


def may_consult_sms(user):
    return _subuser_flag(user, "subuser_consult_sms", True)


def may_consult_twofa_config(user, config_id):
    return may_consult_twofa(user)


def may_consult_twofa_email(user, email_normalized):
    return may_consult_twofa(user)


def filter_sms_config_ids(user, config_ids):
    if not may_consult_sms(user):
        return []
    out = []
    seen = set()
    for item in config_ids or []:
        try:
            num = int(item)
        except (TypeError, ValueError):
            continue
        if num in seen:
            continue
        seen.add(num)
        out.append(num)
    return out

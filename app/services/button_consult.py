# -*- coding: utf-8 -*-
"""Reglas del 2FA y SMS ligados a un botón. No aplica al botón «sms usuarios logueados»."""

PUBLIC_FREE_MODES = frozenset({"on-no-usuarios", "on-no-usuarios-no-visible"})
LOGGED_MODE = "on-usuarios"


def decide_button_extra(
    *,
    consult_sms_2fa,
    visibility_mode,
    consult_all_2fa,
    consult_all_sms,
    linked_2fa,
    linked_sms,
    email,
    consulta_libre,
    logged_in,
    user_has_2fa_mark,
    user_has_email,
    email_marked_somewhere,
    sms_config_ids_for_email,
    can_search_any=False,
    for_api=False,
):
    """Decide si este botón puede devolver 2FA y/o SMS para el correo.

    linked_sms: {sms_config_id: set(emails)} elegidos en el botón.
    """
    empty = {"allow_2fa": False, "allow_sms": False, "sms_config_ids": []}
    mode = (visibility_mode or "off").strip()
    if not consult_sms_2fa or mode == "sms" or mode == "off":
        return empty
    public = mode in PUBLIC_FREE_MODES and not logged_in
    logged_button = mode == LOGGED_MODE
    if not public and not logged_button:
        return empty
    if for_api and public:
        return empty
    if logged_button and not logged_in and not consulta_libre:
        return empty

    mail = (email or "").strip().lower()
    linked_2fa = {str(item).strip().lower() for item in (linked_2fa or set())}
    on_numbers = [int(item) for item in (sms_config_ids_for_email or [])]

    def _person_ok_2fa():
        if consulta_libre or public or can_search_any:
            return True
        return bool(user_has_2fa_mark)

    def _person_ok_sms():
        if consulta_libre or public or can_search_any:
            return True
        return bool(user_has_email)

    allow_2fa = False
    # Admin, o los dos permisos juntos, y Consultar sin restricciones: el 2FA
    # no depende de tener el correo en su lista ni vinculado al botón.
    # El correo único de otro cliente ya quedó bloqueado antes, salvo admin
    # o Soporte licencias junto con Consultar sin restricciones.
    if consulta_libre or (can_search_any and not for_api):
        allow_2fa = True
    elif consult_all_2fa and (public or user_has_2fa_mark):
        allow_2fa = True
    elif logged_button and user_has_2fa_mark:
        allow_2fa = True
    elif mail and mail in linked_2fa and _person_ok_2fa():
        allow_2fa = True

    sms_ids = []
    # En un botón de usuarios logueados, admin, soporte, consultar sin
    # restricciones o quien tiene el correo (también marcado 2fa) ven el SMS
    # de los números donde ese correo está. No abre números ajenos.
    logged_sms = logged_button and _person_ok_sms() and (
        consult_all_sms
        or consulta_libre
        or can_search_any
        or user_has_email
        or user_has_2fa_mark
    )
    if logged_sms or (consult_all_sms and _person_ok_sms()):
        sms_ids = list(on_numbers)
    elif _person_ok_sms():
        chosen = []
        for config_id, emails in (linked_sms or {}).items():
            normalized = {str(item).strip().lower() for item in (emails or set())}
            if mail and mail in normalized and int(config_id) in on_numbers:
                chosen.append(int(config_id))
        sms_ids = chosen

    return {
        "allow_2fa": bool(allow_2fa),
        "allow_sms": bool(sms_ids),
        "sms_config_ids": sms_ids,
    }

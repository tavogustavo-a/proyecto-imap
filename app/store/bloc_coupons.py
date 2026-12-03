"""Pide a Bloc que cree un cupón de saldo.

La pantalla donde se usa se conecta después. Desde el programa de IMAP
se llama create_coupon(monto) y Bloc guarda el cupón.
"""
import json
import os
import urllib.error
import urllib.request


def queue_coupon_request(amount, code="", currency="COP", actor="", project=""):
    """Deja el cupón en cola para que Bloc lo vincule desde Historial."""
    base = os.environ.get("BLOC_API_URL", "http://127.0.0.1:8754/api/partner/coupons")
    url = base.replace("/api/partner/coupons", "/api/partner/v1/bloc/coupons/request/")
    if "/api/partner/v1" not in url:
        host = os.environ.get("BLOC_PARTNER_API_URL", "https://tupremiumm.com/api/partner/v1").rstrip("/")
        url = f"{host}/bloc/coupons/request/"
    token = os.environ.get("BLOC_PARTNER_TOKEN", "").strip()
    if not token:
        raise RuntimeError("Falta BLOC_PARTNER_TOKEN para la cola de cupones.")
    body = json.dumps({
        "amount": amount,
        "code": code,
        "currency": currency,
        "actor": actor,
        "project": project,
    }).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise RuntimeError(detail or "No se encoló el cupón.") from error


def create_coupon(amount, code="", note="", actor="", project="", currency="COP"):
    url = os.environ.get("BLOC_API_URL", "http://127.0.0.1:8754/api/partner/coupons")
    key = os.environ.get("BLOC_PARTNER_KEY", "").strip()
    if not key:
        raise RuntimeError("Falta BLOC_PARTNER_KEY.")
    body = json.dumps({
        "amount": amount,
        "code": code,
        "note": note or "imap",
        "actor": actor,
        "project": project,
        "currency": currency,
    }).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "X-Bloc-Key": key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise RuntimeError(detail or "Bloc no creó el cupón.") from error

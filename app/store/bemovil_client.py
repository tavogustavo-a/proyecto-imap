"""Cliente de la API de Bemovil (apiv2) para el distribuidor."""
import threading
import uuid

import requests
from flask import current_app

_lock = threading.Lock()
_cached_token = None


class BemovilError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def configured():
    token = (current_app.config.get("BEMOVIL_TOKEN") or "").strip()
    phone = (current_app.config.get("BEMOVIL_CELLPHONE") or "").strip()
    password = (current_app.config.get("BEMOVIL_PASSWORD") or "").strip()
    return bool(token or (phone and password))


def _base():
    return (current_app.config.get("BEMOVIL_API_BASE") or "https://apiv2.bemovil.net").rstrip("/")


def _login():
    phone = (current_app.config.get("BEMOVIL_CELLPHONE") or "").strip()
    password = (current_app.config.get("BEMOVIL_PASSWORD") or "").strip()
    country = (current_app.config.get("BEMOVIL_COUNTRY") or "CO").strip() or "CO"
    if not phone or not password:
        raise BemovilError("Faltan el celular y la clave de Bemovil en el servidor.", 503)
    response = requests.post(
        _base() + "/api/v1/auth/getAccessToken",
        json={"data": {"cellphone": phone, "country": country, "password": password}},
        timeout=25,
    )
    payload = response.json() if response.content else {}
    data = payload.get("data") if isinstance(payload, dict) else {}
    user = {}
    if isinstance(data, dict):
        user = data.get("User") or data.get("user") or {}
    token = ""
    if isinstance(user, dict):
        token = user.get("token") or ""
    if not token and isinstance(data, dict):
        token = data.get("jwtToken") or data.get("token") or ""
    if response.status_code >= 400 or not token:
        message = ""
        if isinstance(payload, dict):
            message = payload.get("message") or payload.get("errorMessage") or ""
        raise BemovilError(message or "Bemovil no entregó un token.", 502)
    return token


def _token(force=False):
    global _cached_token
    fixed = (current_app.config.get("BEMOVIL_TOKEN") or "").strip()
    if fixed:
        return fixed
    with _lock:
        if _cached_token and not force:
            return _cached_token
        _cached_token = _login()
        return _cached_token


def _clear_token():
    global _cached_token
    with _lock:
        _cached_token = None


def post(path, data, extra=None):
    if not configured():
        raise BemovilError(
            "Bemovil no está configurado. Define BEMOVIL_TOKEN o BEMOVIL_CELLPHONE y BEMOVIL_PASSWORD.",
            503,
        )
    url = _base() + path
    last_error = None
    for attempt in (1, 2):
        token = _token(force=attempt == 2)
        body = {"data": data if isinstance(data, dict) else {}}
        if isinstance(extra, dict):
            body.update(extra)
        response = requests.post(
            url,
            json=body,
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
            timeout=30,
        )
        payload = {}
        if response.content:
            try:
                payload = response.json()
            except ValueError:
                payload = {"message": response.text[:300]}
        if response.status_code == 401 and attempt == 1 and not (current_app.config.get("BEMOVIL_TOKEN") or "").strip():
            _clear_token()
            continue
        if response.status_code >= 400:
            message = ""
            if isinstance(payload, dict):
                message = payload.get("message") or payload.get("errorMessage") or ""
            raise BemovilError(message or "Bemovil rechazó la petición.", response.status_code)
        return payload if isinstance(payload, dict) else {"data": payload}
    raise BemovilError(last_error or "No se pudo autenticar con Bemovil.", 502)


def business_summary():
    payload = post("/api/v1/commerces/getBusiness?status=available", {})
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    business = data.get("Business") or data.get("business") or data
    if not isinstance(business, dict):
        business = {}
    return {
        "name": business.get("name") or business.get("businessName") or "",
        "balance": business.get("balance"),
        "balanceTopup": business.get("balanceTopup"),
        "balanceDebt": business.get("balanceDebt"),
    }


def product_rows(payload):
    data = payload.get("data") if isinstance(payload, dict) else {}
    if not isinstance(data, dict):
        data = {}
    categories = data.get("Categories") or data.get("categories") or []
    rows = []
    if isinstance(categories, list):
        for category in categories:
            if not isinstance(category, dict):
                continue
            category_name = category.get("name") or ""
            products = category.get("Products") or category.get("products") or []
            if not isinstance(products, list):
                continue
            for product in products:
                if not isinstance(product, dict) or product.get("id") is None:
                    continue
                rows.append({
                    "id": product.get("id"),
                    "name": product.get("name") or product.get("title") or str(product.get("id")),
                    "category": category_name,
                })
    return rows


def clean_sale_data(raw):
    if not isinstance(raw, dict):
        raise BemovilError("Faltan los datos de la transacción.")
    try:
        product_id = int(raw.get("productId") or 0)
    except (TypeError, ValueError):
        product_id = 0
    if product_id <= 0:
        raise BemovilError("Elige un producto.")
    clean = {"productId": product_id}
    for key, value in raw.items():
        if key == "productId" or not isinstance(key, str) or len(key) > 40:
            continue
        if isinstance(value, bool) or isinstance(value, (int, float)) or value is None:
            clean[key] = value
        elif isinstance(value, str) and len(value) <= 80:
            clean[key] = value.strip()
    return clean


def new_sale_id():
    return uuid.uuid4().hex

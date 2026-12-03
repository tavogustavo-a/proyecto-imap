# -*- coding: utf-8 -*-
"""Lee fotos y videos nuevos de grupos de WhatsApp Web y los publica como Telegram."""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import shutil
import tempfile

logger = logging.getLogger(__name__)

_MAX_PER_CHAT = 15
_FETCH_LIMIT = 40
_MAX_BYTES = 25 * 1024 * 1024
_SKIP_EXT = ('.psd', '.psb', '.ai', '.zip', '.rar', '.7z', '.pdf')
_PHOTO_MIMES = {'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'}


def parse_whatsapp_groups(raw: str | None) -> list[str]:
    """Nombres separados por coma, punto y coma o salto de línea."""
    found = []
    seen = set()
    for piece in re.split(r'[,;\n]+', raw or ''):
        name = ' '.join(piece.split())
        if not name:
            continue
        key = name.casefold()
        if key in seen:
            continue
        seen.add(key)
        found.append(name)
    return found[:20]


def _norm_name(value: str | None) -> str:
    return ' '.join(str(value or '').split()).casefold()


def match_groups(wanted: list[str], groups: list[dict]) -> tuple[list[dict], list[str]]:
    by_name = {}
    for group in groups or []:
        if not isinstance(group, dict):
            continue
        jid = str(group.get('id') or group.get('jid') or group.get('remoteJid') or '').strip()
        subject = group.get('subject') or group.get('name') or group.get('pushName') or ''
        key = _norm_name(subject)
        if not jid or not key or not jid.endswith('@g.us'):
            continue
        by_name.setdefault(key, {'name': ' '.join(str(subject).split()), 'jid': jid})
    matched = []
    missing = []
    for name in wanted:
        hit = by_name.get(_norm_name(name))
        if hit is None:
            missing.append(name)
        else:
            matched.append({'name': name, 'jid': hit['jid']})
    return matched, missing


def _unwrap_message(record: dict) -> dict:
    msg = record.get('message') if isinstance(record.get('message'), dict) else {}
    for key in ('ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage'):
        inner = msg.get(key)
        if isinstance(inner, dict) and isinstance(inner.get('message'), dict):
            msg = inner['message']
    return msg


def media_kind(record: dict) -> tuple[str, str, str] | None:
    """Foto o video. Otros archivos se ignoran. Devuelve mime, sufijo y texto."""
    if not isinstance(record, dict):
        return None
    msg = _unwrap_message(record)
    image = msg.get('imageMessage') if isinstance(msg.get('imageMessage'), dict) else None
    video = msg.get('videoMessage') if isinstance(msg.get('videoMessage'), dict) else None
    document = msg.get('documentMessage') if isinstance(msg.get('documentMessage'), dict) else None
    if image is not None:
        return 'image/jpeg', '.jpg', str(image.get('caption') or '')
    if video is not None:
        return 'video/mp4', '.mp4', str(video.get('caption') or '')
    if document is None:
        return None
    name = str(document.get('fileName') or '').lower()
    mime = str(document.get('mimetype') or '').lower().split(';', 1)[0].strip()
    if name.endswith(_SKIP_EXT) or 'photoshop' in mime:
        return None
    caption = str(document.get('caption') or '')
    if mime.startswith('video/'):
        return 'video/mp4', '.mp4', caption
    if mime in _PHOTO_MIMES or mime.startswith('image/'):
        return 'image/jpeg', '.jpg', caption
    return None


def message_timestamp(record: dict) -> int:
    raw = record.get('messageTimestamp')
    if raw is None:
        raw = record.get('message_timestamp') or 0
    if isinstance(raw, dict):
        raw = raw.get('low') or raw.get('high') or 0
    try:
        return int(raw)
    except (TypeError, ValueError):
        return 0


def message_id(record: dict) -> str:
    key = record.get('key') if isinstance(record.get('key'), dict) else {}
    return str(key.get('id') or '').strip()


def select_group_media(records, seen_ids, *, catchup: bool, limit: int = _MAX_PER_CHAT) -> tuple[list[dict], list[str]]:
    """Elige fotos y videos. La primera vez, las últimas. Después, solo las que no se vieron."""
    seen = {str(item) for item in (seen_ids or []) if str(item).strip()}
    items = []
    for record in records or []:
        if not isinstance(record, dict):
            continue
        msg_id = message_id(record)
        kind = media_kind(record)
        if not msg_id or kind is None:
            continue
        caption = kind[2]
        if 'gestor streaming' in caption.casefold():
            continue
        items.append({
            'id': msg_id,
            'ts': message_timestamp(record),
            'mime': kind[0],
            'suffix': kind[1],
            'caption_raw': caption,
            'record': record,
        })
    items.sort(key=lambda item: (item['ts'], item['id']))
    if catchup:
        chosen = items[-limit:]
        chosen_ids = {item['id'] for item in chosen}
        skipped = [item['id'] for item in items if item['id'] not in chosen_ids]
        return chosen, skipped
    fresh = [item for item in items if item['id'] not in seen]
    return fresh[:limit], []


def _load_state(raw: str | None) -> dict:
    try:
        parsed = json.loads(raw or '{}')
    except Exception:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _group_state(state: dict, jid: str) -> dict:
    bucket = state.get('by_jid')
    if not isinstance(bucket, dict):
        bucket = {}
        state['by_jid'] = bucket
    row = bucket.get(jid)
    if not isinstance(row, dict):
        row = {'seen': [], 'loaded': 0}
        bucket[jid] = row
    if not isinstance(row.get('seen'), list):
        row['seen'] = []
    return row


def _remember(row: dict, msg_id: str) -> None:
    seen = [str(item) for item in row.get('seen') or [] if str(item).strip()]
    if msg_id not in seen:
        seen.append(msg_id)
    row['seen'] = seen[-400:]


def _records_from_payload(payload) -> list:
    if isinstance(payload, list):
        return payload
    if not isinstance(payload, dict):
        return []
    messages = payload.get('messages')
    if isinstance(messages, list):
        return messages
    if isinstance(messages, dict):
        records = messages.get('records')
        if isinstance(records, list):
            return records
    records = payload.get('records')
    if isinstance(records, list):
        return records
    return []


def _groups_from_payload(payload) -> list[dict]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if not isinstance(payload, dict):
        return []
    for key in ('groups', 'data', 'records'):
        value = payload.get(key)
        if isinstance(value, list):
            return [item for item in value if isinstance(item, dict)]
    return []


def _decode_media(payload) -> tuple[bytes, str]:
    data = payload
    if isinstance(payload, dict) and isinstance(payload.get('data'), dict):
        data = payload['data']
    if not isinstance(data, dict):
        return b'', ''
    raw = str(data.get('base64') or data.get('base64Media') or '').strip()
    mime = str(data.get('mimetype') or data.get('mimeType') or '').split(';', 1)[0].strip().lower()
    if raw.startswith('data:') and ',' in raw:
        header, raw = raw.split(',', 1)
        if not mime and ';base64' in header:
            mime = header[5:].split(';', 1)[0]
    if not raw:
        return b'', mime
    if len(raw) > int(_MAX_BYTES * 1.4):
        raise ValueError('demasiado grande')
    try:
        blob = base64.b64decode(raw, validate=False)
    except Exception as exc:
        raise ValueError('archivo ilegible') from exc
    if len(blob) > _MAX_BYTES:
        raise ValueError('demasiado grande')
    return blob, mime


def _fetch_groups(base_url: str, api_key: str, instance: str) -> tuple[list[dict], str]:
    from urllib.parse import quote

    from app.store.whatsapp_web_service import _request

    path = 'group/fetchAllGroups/' + quote(instance, safe='') + '?getParticipants=false'
    status, payload = _request('GET', base_url, path, api_key)
    groups = _groups_from_payload(payload)
    if groups:
        return groups, ''
    status, payload = _request('POST', base_url, 'group/fetchAllGroups/' + quote(instance, safe=''), api_key, json_body={'getParticipants': False})
    groups = _groups_from_payload(payload)
    if groups:
        return groups, ''
    if status is None:
        detail = ''
        if isinstance(payload, dict):
            detail = str(payload.get('error') or '')
        return [], detail or 'No hubo conexión con WhatsApp Web.'
    return [], 'WhatsApp Web no devolvió los grupos. Revisa que la cuenta siga vinculada.'


def _fetch_messages(base_url: str, api_key: str, instance: str, jid: str) -> tuple[list, str]:
    from urllib.parse import quote

    from app.store.whatsapp_web_service import _request

    path = 'chat/findMessages/' + quote(instance, safe='')
    bodies = (
        {'where': {'key': {'remoteJid': jid}}, 'page': 1, 'offset': _FETCH_LIMIT},
        {'remoteJid': jid, 'limit': _FETCH_LIMIT},
    )
    last_error = ''
    for body in bodies:
        status, payload = _request('POST', base_url, path, api_key, json_body=body)
        records = _records_from_payload(payload)
        if records:
            return records, ''
        if status is None:
            last_error = str((payload or {}).get('error') or '') if isinstance(payload, dict) else ''
            break
        if status and status >= 400:
            last_error = 'WhatsApp Web no dejó leer ese grupo.'
    return [], last_error


def _download_media(base_url: str, api_key: str, instance: str, record: dict) -> tuple[bytes, str]:
    from urllib.parse import quote

    import requests

    from app.store.whatsapp_web_service import _headers

    url = base_url.rstrip('/') + '/chat/getBase64FromMediaMessage/' + quote(instance, safe='')
    response = requests.post(
        url,
        headers=_headers(api_key),
        json={'message': record, 'convertToMp4': False},
        timeout=60,
    )
    try:
        payload = response.json()
    except Exception as exc:
        raise ValueError('respuesta ilegible') from exc
    if response.status_code >= 400:
        raise ValueError('no se pudo bajar')
    return _decode_media(payload)


def import_whatsapp_ads(transfer, drive_service, sender) -> list[dict]:
    """Copia fotos y videos nuevos. Sin grupos configurados no hace nada."""
    names = parse_whatsapp_groups(getattr(transfer, 'source_whatsapp_groups', None))
    if not names:
        return []

    from app.store.telegram_user_ads import _caption_key, _drive_upload_problem, _saved_captions
    from app.store.whatsapp_web_service import (
        config_evolution_instance,
        get_whatsapp_singleton_config,
        resolve_config_api_key,
        resolve_config_base_url,
    )

    problems = []
    config = get_whatsapp_singleton_config()
    if config is None:
        return [{'file': '', 'destino': '', 'problema': 'WhatsApp Web no está configurado.'}]
    base_url = resolve_config_base_url(config)
    try:
        api_key = resolve_config_api_key(config)
    except Exception:
        api_key = ''
    instance = config_evolution_instance(config)
    if not base_url or not api_key or not instance:
        return [{'file': '', 'destino': '', 'problema': 'WhatsApp Web no está configurado.'}]

    groups, groups_error = _fetch_groups(base_url, api_key, instance)
    if not groups:
        return [{'file': '', 'destino': '', 'problema': groups_error or 'No se pudieron leer los grupos de WhatsApp.'}]
    matched, missing = match_groups(names, groups)
    for name in missing:
        problems.append({'file': name, 'destino': '', 'problema': 'No se encontró ese grupo de WhatsApp. Revisa el nombre.'})
    if not matched:
        return problems

    state = _load_state(getattr(transfer, 'source_whatsapp_state', None))
    processed_id = (getattr(transfer, 'drive_processed_id', None) or '').strip()
    known = set(_saved_captions(state))
    tmp = tempfile.mkdtemp(prefix='wa-ad-')
    ads = []
    try:
        for group in matched:
            row = _group_state(state, group['jid'])
            records, read_error = _fetch_messages(base_url, api_key, instance, group['jid'])
            if read_error and not records:
                problems.append({'file': group['name'], 'destino': '', 'problema': read_error})
                continue
            catchup = not row.get('loaded')
            chosen, skipped = select_group_media(records, row.get('seen'), catchup=catchup)
            for msg_id in skipped:
                _remember(row, msg_id)
            for item in chosen:
                try:
                    blob, mime = _download_media(base_url, api_key, instance, item['record'])
                except ValueError as exc:
                    text = str(exc)
                    if text == 'demasiado grande':
                        problems.append({'file': group['name'], 'destino': '', 'problema': 'El video pesa demasiado para subirlo.'})
                        _remember(row, item['id'])
                        continue
                    problems.append({'file': group['name'], 'destino': '', 'problema': 'No se pudo bajar la publicidad de WhatsApp.'})
                    continue
                if not blob:
                    problems.append({'file': group['name'], 'destino': '', 'problema': 'No se pudo bajar la publicidad de WhatsApp.'})
                    continue
                suffix = '.mp4' if (mime.startswith('video/') or item['mime'].startswith('video/')) else item['suffix']
                use_mime = 'video/mp4' if suffix == '.mp4' else 'image/jpeg'
                path = os.path.join(tmp, 'wa_' + re.sub(r'[^A-Za-z0-9_-]', '', item['id'])[:40] + suffix)
                with open(path, 'wb') as handle:
                    handle.write(blob)
                caption, caption_key = _caption_key(item['caption_raw'])
                ads.append({
                    'path': path,
                    'mime': use_mime,
                    'caption': caption,
                    'caption_key': caption_key,
                    'msg_id': item['id'],
                    'jid': group['jid'],
                    'file_name': os.path.basename(path),
                })
            row['loaded'] = 1

        if ads and not processed_id and (sender is None or not sender.active):
            problems.append({'file': '', 'destino': '', 'problema': 'Hay publicidad nueva de WhatsApp, pero no hay Drive procesado ni grupo de Telegram para guardarla.'})
            transfer.source_whatsapp_state = json.dumps(state, ensure_ascii=False)
            return problems

        from app.store.telegram_bot_service import wait_for_host_room

        for ad in ads:
            caption_key = ad.get('caption_key') or ''
            row = _group_state(state, ad['jid'])
            if caption_key and caption_key in known:
                _remember(row, ad['msg_id'])
                continue
            wait_for_host_room()
            saved = ad['path']
            caption = ad['caption']
            label = caption[:80] if caption else ad['file_name']
            file_id = ''
            drive_ok = True
            if processed_id and drive_service is not None:
                try:
                    file_id = drive_service.upload_to_folder(
                        processed_id, saved, ad['file_name'], ad['mime'], caption,
                    )
                    drive_ok = bool(file_id)
                except Exception as exc:
                    drive_ok = False
                    logger.exception('No se pudo subir la publicidad de WhatsApp al Drive procesado')
                    problems.append({'file': ad['file_name'], 'destino': 'drive', 'problema': _drive_upload_problem(exc)})
            telegram_ok = True
            if sender is not None and sender.active and not sender.skipped:
                item = {'name': label, 'caption': caption, 'mimeType': ad['mime'], 'local_path': saved}
                if file_id:
                    item = {'id': file_id, 'name': label, 'caption': caption, 'mimeType': ad['mime']}
                try:
                    before = sender.sent
                    sender.send_one(item)
                    telegram_ok = sender.sent > before and not sender.skipped
                except Exception:
                    telegram_ok = False
                    problems.append({'file': label, 'destino': 'telegram', 'problema': 'No se pudo enviar la publicidad al grupo.'})
            if not drive_ok or not telegram_ok:
                break
            if caption_key:
                known.add(caption_key)
            _remember(row, ad['msg_id'])
        state['_captions'] = list(known)[-300:]
        transfer.source_whatsapp_state = json.dumps(state, ensure_ascii=False)
    except Exception:
        logger.exception('No se pudo leer la publicidad de WhatsApp')
        problems.append({'file': '', 'destino': '', 'problema': 'No se pudo leer los grupos de WhatsApp.'})
        transfer.source_whatsapp_state = json.dumps(state, ensure_ascii=False)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return problems

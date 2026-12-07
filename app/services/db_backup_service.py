# -*- coding: utf-8 -*-
"""
Copias de seguridad de la base SQLite (diaria + panel admin).
Mantiene hasta N archivos auto_*.db (FIFO: al superar el máximo se borran los más antiguos).
"""
import logging
import os
import re
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from flask import current_app
from werkzeug.utils import secure_filename

log = logging.getLogger(__name__)

_AUTO_RE = re.compile(r'^auto_\d{8}_\d{6}\.db$', re.IGNORECASE)


def _is_sqlite_uri(uri: str) -> bool:
    if not uri:
        return False
    u = uri.split('?')[0].lower()
    return u.startswith('sqlite:') and '://' in u


def _sqlite_main_file_via_pragma(app) -> str | None:
    """Archivo físico actual de la BD 'main' según SQLite (coincide con SQLAlchemy)."""
    try:
        from sqlalchemy import text

        from app.extensions import db

        rows = db.session.execute(text('PRAGMA database_list')).fetchall()
        for row in rows:
            if len(row) < 3:
                continue
            name = row[1]
            filepath = row[2]
            if name == 'main' and filepath:
                return os.path.abspath(str(filepath))
    except Exception as ex:
        log.debug('PRAGMA database_list no disponible: %s', ex)
    return None


def get_sqlite_database_path(app=None) -> str | None:
    """Solo configuración/aproximación; para backup/restaurar usar get_resolved_sqlite_database_path."""
    app = app or current_app
    p = app.config.get('DATABASE_PATH')
    if p:
        p = os.path.abspath(os.path.normpath(p))
        if os.path.isfile(p):
            return p
        # Puede no existir todavía el fichero; devolvemos destino previsto
        return p
    uri = app.config.get('SQLALCHEMY_DATABASE_URI') or ''
    if not _is_sqlite_uri(uri):
        return None
    raw = uri.replace('sqlite:///', '', 1).split('?')[0]
    if not raw:
        return None
    raw = os.path.normpath(raw)
    if os.path.isabs(raw):
        return raw
    root = os.path.abspath(os.path.dirname(app.root_path))
    return os.path.abspath(os.path.join(root, raw))


def get_resolved_sqlite_database_path(app=None) -> str | None:
    """
    Ruta absoluta del .db que realmente usa la app (PRAGMA database_list sobre la conexión activa).
    Evita hacer backup/restauración de otro archivo distinto al de Flask-SQLAlchemy.
    Si aún no hubo ninguna consulta que abra SQLite, usa get_sqlite_database_path().
    """
    app = app or current_app
    uri = app.config.get('SQLALCHEMY_DATABASE_URI') or ''
    if not _is_sqlite_uri(uri):
        return None

    from flask import has_app_context

    resolved: str | None = None
    if has_app_context():
        resolved = _sqlite_main_file_via_pragma(app)
    else:
        with app.app_context():
            resolved = _sqlite_main_file_via_pragma(app)
    if resolved:
        return resolved
    return get_sqlite_database_path(app)


def _remove_sqlite_wal_shm(main_db_path: str) -> None:
    """Tras reemplazar el .db hay que borrar -wal/-shm viejos o SQLite podría mezclar estados."""
    if not main_db_path.endswith('.db'):
        return
    for suffix in ('-wal', '-shm'):
        aux = main_db_path + suffix
        try:
            if os.path.isfile(aux):
                os.unlink(aux)
        except OSError as e:
            log.warning('No se pudo eliminar auxiliar SQLite %s: %s', aux, e)


def backups_directory(app=None) -> Path:
    app = app or current_app
    d = app.config.get('BACKUPS_DIR')
    if d:
        bd = Path(os.path.abspath(d))
    else:
        bd = Path(app.root_path).parent / 'instance' / 'backups'
    bd.mkdir(parents=True, exist_ok=True)
    return bd


_APP_TABLES = ('users', 'services', 'site_settings', 'regexes')


def validate_sqlite_snapshot(path: str) -> tuple[bool, str]:
    """Confirma que el archivo es un SQLite íntegro de esta aplicación."""
    try:
        size = os.path.getsize(path)
    except OSError:
        return False, 'No se pudo leer el archivo.'
    if size < 100:
        return False, 'El archivo está vacío o no es una base SQLite.'
    try:
        with open(path, 'rb') as fh:
            header = fh.read(16)
    except OSError:
        return False, 'No se pudo leer el archivo.'
    if not header.startswith(b'SQLite format 3\x00'):
        return False, 'El archivo no es una base SQLite.'
    try:
        uri = Path(path).resolve().as_uri() + '?mode=ro'
        con = sqlite3.connect(uri, uri=True)
        try:
            row = con.execute('PRAGMA integrity_check').fetchone()
            if not row or row[0] != 'ok':
                return False, 'La copia no pasa la revisión de integridad.'
            names = {
                r[0]
                for r in con.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                )
            }
        finally:
            con.close()
    except sqlite3.Error:
        return False, 'No se pudo abrir la base SQLite.'
    missing = [name for name in _APP_TABLES if name not in names]
    if missing:
        return False, 'La copia no contiene las tablas de esta aplicación.'
    return True, 'ok'


def replace_sqlite_file(src: str, dest: str) -> None:
    """Sustituye el archivo SQLite de destino y quita WAL/SHM viejos."""
    shutil.copyfile(src, dest)
    _remove_sqlite_wal_shm(dest)


def accept_uploaded_sqlite(file_storage, app=None) -> tuple[bool, str]:
    """
    Guarda un .db subido como manual_*.db después de validarlo.
    No modifica la base activa. Retorna (éxito, nombre_o_error).
    """
    app = app or current_app
    raw_name = (getattr(file_storage, 'filename', None) or '').strip()
    if not raw_name.lower().endswith('.db'):
        return False, 'Sube un archivo .db de SQLite.'
    bd = backups_directory(app)
    ts = datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')
    tmp = bd / f'.upload_{ts}.part'
    final_name = f'manual_{ts}.db'
    final = bd / final_name
    try:
        file_storage.save(str(tmp))
        ok, msg = validate_sqlite_snapshot(str(tmp))
        if not ok:
            try:
                tmp.unlink()
            except OSError:
                pass
            return False, msg
        if final.exists():
            final_name = f'manual_{ts}_{os.getpid()}.db'
            final = bd / final_name
        os.replace(str(tmp), str(final))
        return True, final_name
    except Exception:
        log.exception('No se pudo guardar la copia subida')
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        return False, 'No se pudo guardar la copia subida.'


def _sqlite_backup_file(src_path: str, dest_path: str) -> None:
    """Copia segura con API backup (coherente incluso con WAL)."""
    Path(os.path.dirname(dest_path)).mkdir(parents=True, exist_ok=True)
    uri = Path(src_path).resolve().as_uri() + '?mode=ro'
    src = sqlite3.connect(uri, uri=True)
    try:
        dst = sqlite3.connect(dest_path)
        try:
            src.backup(dst)
            dst.commit()
        finally:
            dst.close()
    finally:
        src.close()


def prune_auto_backups(app=None) -> int:
    """Elimina auto_*.db más antiguos hasta quedar <= AUTO_BACKUP_MAX_FILES. Retorna cuántos borró."""
    app = app or current_app
    max_n = max(1, int(app.config.get('AUTO_BACKUP_MAX_FILES', 100)))
    bd = backups_directory(app)
    auto_files = []
    for fp in bd.iterdir():
        if not fp.is_file():
            continue
        if _AUTO_RE.match(fp.name):
            try:
                auto_files.append((fp.stat().st_mtime, fp))
            except OSError:
                continue
    auto_files.sort(key=lambda x: x[0])
    removed = 0
    while len(auto_files) > max_n:
        oldest = auto_files.pop(0)[1]
        try:
            oldest.unlink()
            removed += 1
        except OSError as e:
            log.warning('No se pudo borrar backup antiguo %s: %s', oldest, e)
    return removed


def _disk_free_bytes(path: str) -> int | None:
    try:
        return shutil.disk_usage(str(path)).free
    except OSError:
        return None


def _notify_admins_disk_low(free_bytes: int, required_bytes: int) -> None:
    """Aviso en la campana de la tienda (admin + soporte) cuando queda poco disco."""
    try:
        from app.extensions import db
        from app.store.store_event_notify import notify_admins_app

        free_mb = int(free_bytes // (1024 * 1024))
        req_mb = int(required_bytes // (1024 * 1024))
        notify_admins_app(
            kind='admin_disk_space_low',
            title='⚠ Espacio en disco bajo en el servidor',
            body=(
                f'Quedan {free_mb} MB libres y se necesitan al menos {req_mb} MB. '
                'La copia de seguridad automática se omitió. '
                'Libera espacio en el servidor: si el disco se llena, la tienda no podrá '
                'registrar ventas, reservas ni recargas.'
            ),
            payload={'free_mb': free_mb, 'required_mb': req_mb, 'url': '/tienda/admin'},
        )
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
    except Exception as ex:
        log.warning('aviso disco bajo: %s', ex)


def check_free_disk_for_backup(app=None, db_size_bytes: int = 0) -> tuple[bool, int, int]:
    """
    Verifica el espacio libre en el disco de los backups.
    Requiere lo mayor entre MIN_FREE_DISK_MB y 3× el tamaño de la BD.
    Retorna (hay_espacio, libres_bytes, requerido_bytes).
    """
    app = app or current_app
    min_free_mb = max(50, int(app.config.get('MIN_FREE_DISK_MB', 500)))
    required = max(int(min_free_mb) * 1024 * 1024, 3 * int(db_size_bytes or 0))
    bd = backups_directory(app)
    free = _disk_free_bytes(str(bd))
    if free is None:
        # Sin lectura fiable del disco: no bloquear el backup.
        return True, -1, required
    return free >= required, free, required


def create_auto_backup_now(app=None) -> str | None:
    """
    Crea un backup automático con nombre auto_YYYYMMDD_HHMMSS.db y aplica rotación.
    Si queda poco espacio en disco, omite la copia y avisa al admin en la tienda.
    Retorna ruta absoluta del fichero creado, o None si no aplica (no SQLite / error).
    """
    app = app or current_app
    src = get_resolved_sqlite_database_path(app)
    if not src or not _is_sqlite_uri(app.config.get('SQLALCHEMY_DATABASE_URI') or ''):
        log.info('Auto backup omitido: BD no es SQLite o no hay ruta.')
        return None
    ts = datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')
    name = f'auto_{ts}.db'
    bd = backups_directory(app)
    dest = bd / name
    try:
        if not os.path.isfile(src):
            log.warning('Auto backup: no existe el fichero BD en %s — se omite.', src)
            return None
        try:
            db_size = os.path.getsize(src)
        except OSError:
            db_size = 0
        ok_space, free, required = check_free_disk_for_backup(app, db_size)
        if not ok_space:
            log.warning(
                'Auto backup omitido: poco espacio en disco (libres %s MB, requerido %s MB).',
                free // (1024 * 1024),
                required // (1024 * 1024),
            )
            # Rotar igualmente por si liberar copias viejas ayuda.
            prune_auto_backups(app)
            _notify_admins_disk_low(free, required)
            return None
        _sqlite_backup_file(src, str(dest))
        prune_auto_backups(app)
        return str(dest.resolve())
    except Exception as e:
        log.warning('Error al crear auto backup: %s', e, exc_info=True)
        try:
            if dest.exists():
                dest.unlink()
        except OSError:
            pass
        return None


def create_manual_backup_now(app=None) -> str | None:
    app = app or current_app
    src = get_resolved_sqlite_database_path(app)
    if not src or not os.path.isfile(src):
        return None
    try:
        db_size = os.path.getsize(src)
    except OSError:
        db_size = 0
    ok_space, free, required = check_free_disk_for_backup(app, db_size)
    if not ok_space:
        log.warning(
            'Backup manual rechazado: poco espacio en disco (libres %s MB, requerido %s MB).',
            free // (1024 * 1024),
            required // (1024 * 1024),
        )
        _notify_admins_disk_low(free, required)
        return None
    ts = datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')
    bd = backups_directory(app)
    name = f'manual_{ts}.db'
    dest = bd / name
    _sqlite_backup_file(src, str(dest))
    return str(dest.resolve())


def list_backup_files(app=None) -> list[dict]:
    app = app or current_app
    bd = backups_directory(app)
    out = []
    for fp in bd.iterdir():
        if not fp.is_file() or not fp.suffix.lower() == '.db':
            continue
        if not (fp.name.startswith('auto_') or fp.name.startswith('manual_')):
            continue
        try:
            st = fp.stat()
            out.append({
                'name': fp.name,
                'size': st.st_size,
                'mtime': st.st_mtime,
            })
        except OSError:
            continue
    out.sort(key=lambda x: x['mtime'], reverse=True)
    return out


def restore_from_backup_file(filename: str, app=None) -> tuple[bool, str]:
    """
    Sustituye el SQLite activo por una copia guardada. Cierra conexiones previas.
    Retorna (éxito, mensaje).
    """
    app = app or current_app
    safe = secure_filename(filename)
    if safe != filename or not safe.endswith('.db'):
        return False, 'Nombre de archivo no válido.'
    bd = backups_directory(app)
    src = (bd / safe).resolve()
    if not src.is_file():
        return False, 'No existe la copia solicitada.'
    # Evitar path traversal
    try:
        bd_r = os.path.normcase(str(bd.resolve()))
        src_n = os.path.normcase(str(src))
        if not (src_n == bd_r or src_n.startswith(bd_r + os.sep)):
            return False, 'Ruta ilegal.'
    except (OSError, ValueError):
        return False, 'Ruta ilegal.'

    dest = get_resolved_sqlite_database_path(app)
    if not dest:
        return False, 'La base de datos no es SQLite o no hay ruta configurada.'

    ok_snap, why = validate_sqlite_snapshot(str(src))
    if not ok_snap:
        return False, why

    stamp = datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')
    guardian: str | None = None
    if os.path.isfile(dest):
        guardian = dest + f'.antes_restaurar_{stamp}.db'
        try:
            shutil.copy2(dest, guardian)
        except OSError as e:
            return False, f'No se pudo guardar copia previa: {e}'

    try:
        from app.extensions import db

        db.session.remove()
        db.engine.dispose()
        replace_sqlite_file(str(src), dest)
        db.session.remove()
        db.engine.dispose()
        msg = (
            f'Base restaurada desde {safe}. Estado completo hasta la fecha de esa copia '
            '(licencias, usuarios/admin, tienda, archivos archivados, etc., todo lo que vivía en SQLite). '
        )
        if guardian:
            msg += f'Copia previa: {os.path.basename(guardian)}.'
        return True, msg
    except Exception as e:
        log.exception('Fallo al restaurar BD')
        try:
            if guardian and os.path.isfile(guardian):
                shutil.copyfile(guardian, dest)
                _remove_sqlite_wal_shm(dest)
        except OSError:
            pass
        return False, str(e)


def delete_backup_file(filename: str, app=None) -> tuple[bool, str]:
    """
    Borra un archivo de copia dentro de BACKUPS_DIR (auto_*/manual_* .db).
    No toca la base de datos activa.
    """
    app = app or current_app
    safe = secure_filename(filename)
    if safe != filename or not safe.endswith('.db'):
        return False, 'Nombre de archivo no válido.'
    if not (safe.startswith('auto_') or safe.startswith('manual_')):
        return False, 'Solo se pueden eliminar copias auto_ o manual_.'
    bd = backups_directory(app)
    target = (bd / safe).resolve()
    if not target.is_file():
        return False, 'No existe ese archivo de copia.'
    try:
        bd_r = os.path.normcase(str(bd.resolve()))
        tgt_n = os.path.normcase(str(target))
        if not (tgt_n == bd_r or tgt_n.startswith(bd_r + os.sep)):
            return False, 'Ruta ilegal.'
    except (OSError, ValueError):
        return False, 'Ruta ilegal.'
    try:
        os.unlink(str(target))
        return True, f'Copia eliminada: {safe}'
    except OSError as e:
        return False, f'No se pudo eliminar: {e}'


def delete_all_backups_except_latest(app=None) -> tuple[bool, str]:
    """
    Elimina todas las copias guardadas excepto la más reciente (por fecha de modificación).
    Retorna (éxito, mensaje).
    """
    app = app or current_app
    rows = list_backup_files(app)
    if not rows:
        return False, 'No hay copias para eliminar.'
    if len(rows) == 1:
        return True, f'Solo hay una copia ({rows[0]["name"]}); no se eliminó nada.'

    keep_name = rows[0]['name']
    deleted = 0
    errors: list[str] = []
    for row in rows[1:]:
        ok, msg = delete_backup_file(row['name'], app)
        if ok:
            deleted += 1
        else:
            errors.append(f'{row["name"]}: {msg}')

    if deleted == 0 and errors:
        return False, 'No se pudo eliminar ninguna copia. ' + '; '.join(errors[:3])

    out = f'Se eliminaron {deleted} copia(s). Se conservó la más reciente: {keep_name}.'
    if errors:
        out += ' Algunas copias no se pudieron borrar: ' + '; '.join(errors[:3])
        if len(errors) > 3:
            out += f' (+{len(errors) - 3} más)'
    return True, out


def scheduled_backup_tick(app=None):
    """Llamada desde APScheduler (diaria)."""
    create_auto_backup_now(app)


def _human_size(n):
    n = float(n or 0)
    for unit in ('B', 'KB', 'MB', 'GB'):
        if n < 1024.0:
            return f'{n:.1f} {unit}'
        n /= 1024.0
    return f'{n:.1f} TB'


def _mtime_colombia_12h(mtime_unix: float) -> str:
    from app.utils.timezone import utc_to_colombia

    utc_dt = datetime.fromtimestamp(mtime_unix, tz=timezone.utc)
    co = utc_to_colombia(utc_dt)
    h12 = co.hour % 12 or 12
    am_pm = 'p. m.' if co.hour >= 12 else 'a. m.'
    return f'{co.year:04d}-{co.month:02d}-{co.day:02d} {h12}:{co.strftime("%M")} {am_pm}'


def _filename_display(fname: str) -> str:
    if not fname:
        return fname
    return re.sub(r'_\d{6}(\.db)$', r'\1', fname, flags=re.IGNORECASE)


def backup_panel_context(app=None) -> dict:
    """Datos del panel de descargas para la plantilla de párrafos."""
    app = app or current_app
    rows = list_backup_files(app)
    backups = []
    for row in rows:
        backups.append({
            **row,
            'name_display': _filename_display(row['name']),
            'size_h': _human_size(row['size']),
            'mtime_h': _mtime_colombia_12h(row['mtime']),
            'kind': 'auto' if row['name'].startswith('auto_') else 'manual',
        })
    sqlite_path = get_resolved_sqlite_database_path(app)
    uri = (app.config.get('SQLALCHEMY_DATABASE_URI') or '')
    is_sqlite = sqlite_path is not None and uri.lower().startswith('sqlite')
    return {
        'backups': backups,
        'is_sqlite': is_sqlite,
    }

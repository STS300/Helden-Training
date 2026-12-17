"""Portable backups of training data and referenced uploads. Never extract archive paths."""
import json
import math
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import time
import uuid
import zipfile
from datetime import datetime, timezone

from fastapi import HTTPException, Request
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from .media import video_suffix
from .uploads import CHUNK_BYTES

TABLES = ('profiles', 'exercises', 'plans', 'plan_items', 'sessions', 'session_items', 'set_logs')
VIDEO = re.compile(r'[0-9a-f]{32}\.(mp4|mov)')
JSON_LIMIT = 64 * 1024**2


def export_data(conn):
    return {'format_version': 1, 'exported_at': datetime.now(timezone.utc).isoformat(),
            'tables': {t: [dict(r) for r in conn.execute(f'SELECT * FROM {t}')] for t in TABLES}}


def references(conn):
    files = {row[0] for row in conn.execute('SELECT video FROM exercises WHERE video IS NOT NULL')}
    files.update(json.loads(r[0]).get('video') for r in conn.execute('SELECT snapshot FROM session_items'))
    files.discard(None)
    if any(not VIDEO.fullmatch(name) for name in files):
        raise ValueError('Ungültiger Videoname')
    return files


def restore(conn, source, folder, models, max_upload):
    Profile, Exercise, PlanItem, HistoryLog, categories = models
    archive = zipfile.ZipFile(source) if zipfile.is_zipfile(source) else None
    created = []
    try:
        if archive:
            if archive.getinfo('training.json').file_size > JSON_LIMIT:
                raise ValueError
            data = json.loads(archive.read('training.json'))
        else:
            if source.stat().st_size > JSON_LIMIT:
                raise ValueError
            data = json.loads(source.read_bytes())
        tables = data['tables']
        if not isinstance(tables, dict):
            raise ValueError
        if data['format_version'] != 1 or set(tables) != set(TABLES):
            raise ValueError
        conn.execute('BEGIN IMMEDIATE')
        conn.execute('DELETE FROM video_uploads')
        for table in reversed(TABLES):
            conn.execute(f'DELETE FROM {table}')

        def validate_exercise(row):
            values = dict(row)
            for key in ('categories', 'assignment_groups', 'secondary_muscles'):
                if isinstance(values.get(key), str):
                    values[key] = json.loads(values[key])
            model = Exercise.model_validate(values, strict=True)
            if model.primary_muscle and values.get('muscles') != model.muscles:
                raise ValueError
            if values.get('video') is not None and not VIDEO.fullmatch(values['video']):
                raise ValueError

        for table in TABLES:
            schema = list(conn.execute(f'PRAGMA table_info({table})'))
            columns = [r[1] for r in schema]
            if not isinstance(tables[table], list):
                raise ValueError
            for row in tables[table]:
                if table == 'exercises':
                    row.setdefault('primary_muscle', '')
                    row.setdefault('secondary_muscles', '[]')
                    validate_exercise(row)
                    for key in ('categories', 'assignment_groups', 'secondary_muscles'):
                        if not isinstance(json.loads(row[key]), list):
                            raise ValueError
                if set(row) != set(columns) or type(row['id']) is not int or row['id'] < 1:
                    raise ValueError
                for col in schema:
                    value = row[col[1]]
                    if value is None and not col[3]:
                        continue
                    if col[2] == 'TEXT' and not isinstance(value, str):
                        raise ValueError
                    if col[2] == 'INTEGER' and type(value) is not int:
                        raise ValueError
                    if col[2] == 'REAL' and not math.isfinite(value):
                        raise ValueError
                if table == 'profiles':
                    Profile.model_validate(row, strict=True)
                if table in ('plans', 'sessions') and row['category'] not in categories:
                    raise ValueError
                if table == 'plans' and row['target_muscles'] is not None:
                    targets = json.loads(row['target_muscles'])
                    if not isinstance(targets, list) or any(not isinstance(t, str) for t in targets):
                        raise ValueError
                if table in ('plan_items', 'session_items'):
                    PlanItem.model_validate(row, strict=True)
                if table == 'session_items':
                    snapshot = json.loads(row['snapshot'])
                    validate_exercise(snapshot)
                    if not isinstance(snapshot.get('secondary_muscles', []), list):
                        raise ValueError
                if table == 'sessions':
                    for key in ('started_at', 'finished_at'):
                        if row[key] is not None and datetime.fromisoformat(row[key]).tzinfo is None:
                            raise ValueError
                if table == 'set_logs':
                    HistoryLog.model_validate(row, strict=True)
                conn.execute(f'INSERT INTO {table} VALUES ({",".join("?" for _ in columns)})',
                             [row[k] for k in columns])
        for table, child in [('plans','plan_items'), ('sessions','session_items')]:
            if conn.execute(f'SELECT 1 FROM {table} p WHERE NOT EXISTS '
                            f'(SELECT 1 FROM {child} i WHERE i.{table[:-1]}_id=p.id)').fetchone():
                raise ValueError
        if conn.execute('SELECT 1 FROM set_logs l JOIN session_items i ON i.id=l.item_id WHERE l.set_index>i.sets').fetchone():
            raise ValueError
        if conn.execute('SELECT 1 FROM sessions s JOIN profiles p ON p.id=s.profile_id WHERE p.archived AND s.finished_at IS NULL').fetchone():
            raise ValueError
        conn.execute("UPDATE id_counters SET value=MAX(value,(SELECT COALESCE(MAX(id),0) FROM sessions)) WHERE name='sessions'")
        for name in references(conn):
            target = folder / name
            if not archive:
                if not target.is_file():
                    raise HTTPException(409, 'Videos fehlen. Bitte ZIP-Sicherung verwenden.')
                continue
            info = archive.getinfo('videos/' + name)
            if info.file_size > max_upload or info.compress_type != zipfile.ZIP_STORED:
                raise ValueError
            with archive.open(info) as src:
                header = src.read(32)
                video_suffix(header, info.file_size, 'application/octet-stream')
                if target.exists():
                    with target.open('rb') as existing:
                        src.seek(0)
                        while True:
                            block = src.read(1024**2)
                            if existing.read(1024**2) != block:
                                raise ValueError
                            if not block:
                                break
                else:
                    with target.open('xb') as out:
                        created.append(target)
                        out.write(header)
                        shutil.copyfileobj(src, out)
        conn.commit()
    except BaseException:
        for path in created:
            path.unlink(missing_ok=True)
        raise
    finally:
        if archive:
            archive.close()


def register_backup(app, db, data, models, max_upload):
    videos = data / 'videos'
    lock = threading.Lock()

    def unused(conn):
        keep = references(conn)
        return [p for p in videos.iterdir() if VIDEO.fullmatch(p.name) and p.name not in keep and p.is_file()]

    @app.get('/api/storage')
    def storage():
        with db() as conn:
            conn.execute('BEGIN IMMEDIATE')
            files = unused(conn)
            return {'count': len(files), 'bytes': sum(p.stat().st_size for p in files)}

    @app.delete('/api/storage')
    def clean():
        with db() as conn:
            conn.execute('BEGIN IMMEDIATE')
            for path in unused(conn):
                path.unlink(missing_ok=True)
        return {'count': 0, 'bytes': 0}

    @app.get('/api/backup')
    def backup():
        directory = tempfile.mkdtemp(dir=data, prefix='backup-')
        try:
            with db() as conn:
                conn.execute('BEGIN IMMEDIATE')
                payload = json.dumps(export_data(conn)).encode()
                if len(payload) > JSON_LIMIT:
                    raise HTTPException(413, 'Datenbank zu groß. Home-Assistant-Backup verwenden.')
                names = references(conn)
                for name in names:
                    os.link(videos / name, os.path.join(directory, name))
            dest = os.path.join(directory, 'training.zip')
            with zipfile.ZipFile(dest, 'w') as archive:
                archive.writestr('training.json', payload)
                for name in names:
                    archive.write(os.path.join(directory, name), 'videos/' + name)
            return FileResponse(dest, filename='helden-training.zip',
                                background=BackgroundTask(shutil.rmtree, directory))
        except BaseException as exc:
            shutil.rmtree(directory, ignore_errors=True)
            if isinstance(exc, OSError):
                raise HTTPException(409, 'Speicherplatz und hochgeladene Videodateien prüfen.') from exc
            raise

    @app.post('/api/restore')
    def start_restore():
        with lock:
            for old in data.glob('restore-*.part'):
                if time.time() - old.stat().st_mtime > 86400:
                    old.unlink(missing_ok=True)
            token = uuid.uuid4()
            (data / f'restore-{token}.part').touch(exist_ok=False)
            return {'id': str(token)}

    def append(token, offset, block):
        path = data / f'restore-{token}.part'
        with lock:
            if not path.is_file() or path.stat().st_size != offset:
                raise HTTPException(409, 'Import erneut starten.')
            if shutil.disk_usage(data).free < len(block) + 16 * 1024**2:
                raise HTTPException(507, 'Zu wenig Speicherplatz.')
            with path.open('ab') as out:
                out.write(block)
        return {'offset': offset + len(block)}

    @app.post('/api/restore/{token}')
    async def upload(token: uuid.UUID, offset: int, request: Request):
        block = bytearray()
        async for chunk in request.stream():
            if len(block) + len(chunk) > CHUNK_BYTES:
                raise HTTPException(413)
            block.extend(chunk)
        return await run_in_threadpool(append, token, offset, block)

    @app.post('/api/restore/{token}/confirm')
    def confirm(token: uuid.UUID):
        path = data / f'restore-{token}.part'
        with lock:
            try:
                with db() as conn:
                    restore(conn, path, videos, models, max_upload)
            except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError,
                    RuntimeError, sqlite3.Error, zipfile.BadZipFile, EOFError) as exc:
                raise HTTPException(422, 'Sicherung ungültig oder Speicherplatz unzureichend. Daten unverändert.') from exc
            finally:
                path.unlink(missing_ok=True)
        return {'restored': True}

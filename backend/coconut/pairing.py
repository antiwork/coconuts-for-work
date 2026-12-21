from __future__ import annotations

import secrets
import time

from .service_base import ServiceError, digest, now, uid

PAIRING_SECONDS = 86400
SCHEMA = '''
CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pairing (hash TEXT PRIMARY KEY, expires REAL NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pair_attempts (created REAL NOT NULL);
'''


def migrate_device_peers(db):
    for table, column, kind in (('devices', 'peer_key', 'TEXT'), ('pairing', 'tunnel', 'INTEGER NOT NULL DEFAULT 0')):
        columns = {row[1] for row in db.execute(f'PRAGMA table_info({table})')}
        # A missing table comes later from the full schema, and this runs again then.
        if columns and column not in columns:
            db.execute(f'ALTER TABLE {table} ADD COLUMN {column} {kind}')


def member_code(db, member, expires=None):
    stamp = time.time()
    if expires is None:
        expires = int(stamp) + PAIRING_SECONDS
    code = secrets.token_urlsafe(32)
    db.execute('DELETE FROM pairing WHERE expires <= ?', (stamp,))
    db.execute('INSERT INTO pairing(hash,expires,tunnel,member) VALUES (?,?,1,?)', (digest(code), expires, member))
    return code, expires


def pair_device(db, data: dict, paired, peer: str | None = None) -> dict | ServiceError:
    stamp = time.time()
    db.execute('DELETE FROM pair_attempts WHERE created <= ?', (stamp - PAIRING_SECONDS,))
    day, hour, minute = db.execute('''SELECT COUNT(*), COUNT(*) FILTER (WHERE created > ?),
        COUNT(*) FILTER (WHERE created > ?) FROM pair_attempts''', (stamp - 3600, stamp - 60)).fetchone()
    if day >= 48 or hour >= 12 or minute >= 3:
        return ServiceError(429, 'Too many pairing attempts. Try again later.')
    key = digest(str(data.get('code', '')))
    used = db.execute('UPDATE pairing SET used=1 WHERE hash=? AND used=0 AND expires>? AND tunnel=?',
                      (key, stamp, int(peer is not None)))
    if not used.rowcount:
        db.execute('INSERT INTO pair_attempts(created) VALUES (?)', (stamp,))
        return ServiceError(401, 'The pairing code is invalid or expired.')
    name = str(data.get('device_name', 'iPhone'))[:80]
    device_id, token = uid(), secrets.token_urlsafe(32)
    db.execute('INSERT INTO devices(id,name,token_hash,created_at,peer_key) VALUES (?,?,?,?,?)',
               (device_id, name, digest(token), now(), peer))
    paired(device_id)
    return {'token': token, 'device_id': device_id}


def device_for_token(db, token: str, peer: str | None = None) -> str:
    """Return the device of a token. A phone that paired through the tunnel must connect with the same static key."""
    row = db.execute('SELECT id,peer_key FROM devices WHERE token_hash=?', (digest(token),)).fetchone()
    if not row or row[1] != peer:
        raise ServiceError(401, 'Pair this phone with the Mac to continue.')
    return row[0]

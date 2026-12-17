from __future__ import annotations

import copy
import hashlib
import json
import re
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path
from secrets import token_hex
from uuid import UUID

from .pairing_link import link, setup
from .pairing import SCHEMA as PAIRING_SCHEMA, device_for_token, issue_pairing_code, migrate_device_peers, pair_device
from .service_base import TEAM_MODE, ServiceError, digest, folder_mode, now
from .team_phone_admin import relay_full
from .team_store import ACTIVE, same_name

# The setting: the phones of the members are on while this file is in the data folder. server.main reads it, and the
# service starts the relay sidecar while it is there (team_phone_relay.py).
SETTING = 'team-phones'
SCHEMA = '''
CREATE TABLE IF NOT EXISTS team_phones (room TEXT NOT NULL, member TEXT NOT NULL, name TEXT NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY (room, member));
'''
NO_TEAM = 'This phone is not in this company.'
# A long poll waits at most this long. The socket of a request closes after 35 seconds (server.py).
WAIT_SECONDS = 25
MEMBER_ID = re.compile('[0-9a-f]{64}')


def checked_key(repeat: str) -> None:
    """Answer 400 for an Idempotency-Key that is given and is no UUID."""
    if repeat:
        try:
            UUID(repeat)
        except ValueError:
            raise ServiceError(400, 'Supply a UUID in Idempotency-Key.') from None


def phones_on(data_dir) -> bool:
    """True when the phones of the members are on in this data folder."""
    return (Path(data_dir).expanduser() / SETTING).is_file()


def migrate(db) -> None:
    """The tables of the phones: the devices and their codes (pairing.py), each with the member of a phone, and
    `team_phones`. Only the service with the setting, and its operator command, call this. One write
    transaction holds from the checks to the changes, so the service and the command never both add a column. The
    caller holds no transaction."""
    db.execute('BEGIN IMMEDIATE')
    try:
        for statement in (PAIRING_SCHEMA + SCHEMA).split(';'):
            if statement.strip():
                db.execute(statement)
        migrate_device_peers(db)
        for table, column in (('devices', 'member'), ('pairing', 'member'), ('team_phones', 'of')):
            if column not in {row[1] for row in db.execute(f'PRAGMA table_info({table})')}:
                db.execute(f'ALTER TABLE {table} ADD COLUMN {column} TEXT')
        db.execute('COMMIT')
    except BaseException:
        db.execute('ROLLBACK')
        raise


def member_code(db, member, lifetime=600):
    code, expires = issue_pairing_code(db, lifetime, tunnel=True)
    db.execute('UPDATE pairing SET member=? WHERE hash=?', (member, digest(code)))
    return code, expires


def phone_pairing(data_dir, name: str, team: str | None = None, lifetime: int = 600,
                  of: str | None = None, computer=False) -> tuple[list[tuple[str, int]], str | None]:
    from .team import checked_name
    given = name.strip().lower() if isinstance(name, str) and MEMBER_ID.fullmatch(name.strip().lower()) else None
    name = name if given else checked_name(name, 'the name of the member', person=True)
    if not phones_on(data_dir):
        raise ServiceError(409, 'The phones of the members are off on this Mac. Run coconuts settings phones on.')
    path = Path(data_dir).expanduser() / 'coconut.sqlite3'
    if not path.is_file():
        raise ServiceError(409, 'Start the Coconuts service once in this data folder first.')
    with closing(sqlite3.connect(path, timeout=10, isolation_level=None)) as db:
        if folder_mode(db) != TEAM_MODE:
            raise ServiceError(409, 'This data folder belongs to an old full Coconuts install, so it pairs no phone.')
        # migrate holds a transaction of its own, so the tables come first.
        migrate(db)
        db.execute('BEGIN IMMEDIATE')
        try:
            # A member ID names its space.
            home = given and db.execute('SELECT room FROM team_phones WHERE member=?', (given,)).fetchone()
            spaces = [row for row in db.execute('SELECT room, name, member FROM team_rooms WHERE state=?', (ACTIVE,))
                     if (team is None or team == row[0] or same_name(team, row[1]))
                     and (not given or home and home[0] == row[0])]
            if given and not spaces:
                raise ServiceError(409, 'No phone member of an active company of this Mac has this member ID. Run '
                                        'coconuts member.')
            if len(spaces) != 1:
                raise ServiceError(409, 'This Mac has more than one active company. Name one of them.' if spaces
                                   else 'This Mac has no active company.' if team is None
                                   else 'This Mac has no active company with this ID or name.')
            space = spaces[0][0]
            phones = db.execute('SELECT member, name FROM team_phones WHERE room=?', (space,)).fetchall()
            note = None
            if given:
                if of:
                    raise ServiceError(409, 'Link only a new member: give a name, not a member ID, with --of.')
                member = given
            else:
                found = [row for row in phones if same_name(row[1], name)]
                if found:
                    raise ServiceError(409, f'A phone member of this company has the name {found[0][1]}: member ID '
                                            f'{found[0][0]}. To pair one more phone of that member, give this member ID '
                                            'in place of the name. For another person, choose another name.')
                # Open with a link (docs/team-log.md, known limits): a failed close, a quote of a copy.
                linked = of and db.execute('SELECT name FROM team_members WHERE room=? AND member=? AND member!=? '
                                           'AND bot_only=0', (space, of, spaces[0][2])).fetchone()
                if of and not linked:
                    raise ServiceError(409, 'No member of this company with a Mac has the member ID of --of.')
                member = token_hex(32)
                db.execute('INSERT INTO team_phones (room, member, name, created_at, of) VALUES (?, ?, ?, ?, ?)',
                           (space, member, name, now(), of))
                note = linked and (f'This phone of {name} is linked to {linked[0]}, a member of this company with a Mac: '
                                   f'it shows once in the list, as {linked[0]}.')
                db.execute("INSERT OR REPLACE INTO team_names (room, entry, member, kind, name) "
                           "VALUES (?, ?, ?, 'member', ?)", (space, member, member, name))
            full = relay_full(db, path.parent)
            if full:
                raise ServiceError(409, full)
            codes = [member_code(db, member, lifetime) for _ in range(2 if computer else 1)]
            db.execute('COMMIT')
        except BaseException:
            db.execute('ROLLBACK')
            raise
    return codes, note


class TeamPhones:
    team_phones = False

    def _init_team_phones(self, phones: bool) -> None:
        self.team_phones = phones
        if not phones:
            return
        migrate(self.db)
        self._phones_changes = threading.Condition()
        self._phones_number = self._phones_start = int(time.time() * 1000)
        self._phones_changed: dict[tuple[str, str], int] = {}

    def _team_phone_members(self, company):
        if not self.team_phones:
            return []
        return [{'member': member, 'name': name} for member, name in self.db.execute(
            'SELECT member, name FROM team_phones WHERE room=? ORDER BY created_at, member', (company,))]

    def phone_pair(self, data: dict, peer: str) -> dict:
        """POST /v1/pair through the tunnel, with a code of `phone_pairing`. The device keeps the member of the code."""
        def bind(device_id):
            # Only after a valid code. The refusal names no phone of another member: `coconuts member` shows them.
            if relay_full(self.db, self.root, peer):
                raise ServiceError(409, 'This Mac has no room for one more phone. Ask its owner to remove a phone.')
            # A device of this Mac always has a member: a code without one (coconuts member pair <code>) pairs nothing.
            member = self.db.execute('SELECT member FROM pairing WHERE hash=?', (digest(str(data['code'])),)).fetchone()
            if member[0] is None:
                raise ServiceError(409, 'This code names no member of a company. Ask the owner of the Mac to pair your '
                                        'phone with coconuts member pair <code> <member>.')
            self.db.execute('UPDATE devices SET member=? WHERE id=?', (member[0], device_id))
            # The limit of pair_device counts failed attempts only here: each member of a space pairs at the same time.
            # Its attempt is the newest row, in this transaction.
            self.db.execute('DELETE FROM pair_attempts WHERE rowid=(SELECT MAX(rowid) FROM pair_attempts)')
        with self.transaction():
            result = pair_device(self.db, data, bind, peer)
        if isinstance(result, ServiceError):
            raise result
        return result

    def phone_member(self, token: str, peer: str) -> tuple[str, str]:
        """The space and the member of the device of a token, or 401."""
        with self.lock:
            device = device_for_token(self.db, token, peer)
            row = self.db.execute('''SELECT p.room, p.member FROM devices d JOIN team_phones p ON p.member=d.member
                WHERE d.id=?''', (device,)).fetchone()
        if row is None:
            raise ServiceError(401, 'Pair this phone with the Mac to continue.')
        return row[0], row[1]

    def _active_device(self, place):
        company, member = place
        row = self.db.execute("""SELECT r.name FROM devices d JOIN team_phones p ON p.member=d.member
            JOIN team_rooms r ON r.room=p.room WHERE d.id=? AND p.member=? AND p.room=? AND r.state=?""",
                              (place.device, member, company, ACTIVE)).fetchone()
        if not row:
            raise ServiceError(401, 'This device is no longer paired.')
        return row[0]

    def device_invite(self, place):
        with self.transaction():
            name = self._active_device(place)
            if relay_full(self.db, self.root):
                raise ServiceError(409, 'Ask the owner of the Mac to remove a device first.')
            try:
                payload = setup(self.root, name, *member_code(self.db, place[1]))
            except (OSError, ValueError, KeyError, TypeError):
                raise ServiceError(503, 'The Mac could not make a pairing link. Check the relay.') from None
            return {'link': link(payload), 'expires': payload['expires']}

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = '') -> dict:
        """One route of the phone of a member. `place` is the space and the member of the device (phone_member)."""
        space, member = place
        parts = path.strip('/').split('/')
        if (method, path) == ('POST', '/v1/device/invite'):
            if data:
                raise ServiceError(400, 'This device can pair only another device of the same member.')
            return self._phone_replay(place.device, repeat, method, path, data, lambda: self.device_invite(place))
        if (method, path) == ('GET', '/v1/state'):
            with self._phones_changes:
                cursor = self._phones_cursor(space, member)
            with self.lock:
                row = self.team_store.room(space)
            return {'server_time': now(), 'cursor': cursor, 'decisions': [],
                    'space_name': row['name'] if row and row['state'] == ACTIVE else ''}
        if (method, path) == ('GET', '/v1/updates'):
            return self._phone_updates(space, member, data)
        if (method, path) == ('GET', '/v1/team/rooms'):
            with self.lock:
                row = self.team_store.room(space)
                people = self._team_phone_members(space)
                agents = [{'id': entry, 'name': bot['name']} for entry, bot in self._team_live_agents(space).values()]
                own = next((person for person in people if person['member'] == member), None)
                return {'rooms': [dict(room=space, name=row['name'], state=row['state'], member=member,
                                       member_name=own['name'], members=[p for p in people if p != own],
                                       bots=agents)] if row and own else []}
        if method == 'GET' and len(parts) == 5 and parts[:3] == ['v1', 'team', 'rooms'] and parts[4] == 'spend':
            if parts[3] != space:
                raise ServiceError(404, NO_TEAM)
            return self._phone_spend(space, member, data)
        raise ServiceError(404, 'This route was not found.')

    def _phone_replay(self, member: str, repeat: str, method: str, path: str, data: dict, write):
        """Run `write` once for each Idempotency-Key of the member, with the fingerprint of Team.team_request (the
        method, the path and the body, keys sorted): a repeat of the same request gets the first answer and writes
        nothing, and another request with the key answers 409. A key that is no UUID answers 400. The service lock
        holds from the look-up of the key to its save, so two requests with one key cannot both write."""
        from .team import clock
        checked_key(repeat)
        if not repeat:
            return write()
        fingerprint = hashlib.sha256(json.dumps([method, path, data], sort_keys=True).encode()).hexdigest()
        slot = (f'phone:{member}', repeat)
        with self.lock:
            with self._team_replies_lock:
                kept = self._team_replies.get(slot)
            if kept is not None:
                if kept['fingerprint'] != fingerprint:
                    raise ServiceError(409, 'This idempotency key belongs to a different request.')
                return copy.deepcopy(kept['answer'])
            answer = write()
            with self._team_replies_lock:
                self._team_replies[slot] = {'fingerprint': fingerprint, 'answer': copy.deepcopy(answer), 'at': clock(),
                                            'stored': True}
                self._team_prune_replies()
        return answer

    def _phones_tell(self, member: str | None = None, room: str | None = None) -> None:
        """Note a change for the phones of a member, or of each member of a space, and wake the long polls."""
        if not self.team_phones:
            return
        with self._phones_changes:
            self._phones_number += 1
            self._phones_changed[('member', member) if member else ('room', room)] = self._phones_number
            self._phones_changes.notify_all()

    def _phones_cursor(self, space: str, member: str) -> int:
        return max(self._phones_start, self._phones_changed.get(('member', member), 0),
                   self._phones_changed.get(('room', space), 0))

    def _phone_updates(self, space: str, member: str, data: dict) -> dict:
        try:
            after, wait = int(data.get('after', '0')), float(data.get('wait', '0'))
        except ValueError:
            raise ServiceError(400, 'after and wait must contain numbers.')
        deadline = time.monotonic() + min(max(wait, 0), WAIT_SECONDS)
        with self._phones_changes:
            while self._phones_cursor(space, member) == after and time.monotonic() < deadline:
                self._phones_changes.wait(deadline - time.monotonic())
            cursor = self._phones_cursor(space, member)
        return {'after': after, 'cursor': cursor, 'server_time': now(), 'team_changed': cursor != after}

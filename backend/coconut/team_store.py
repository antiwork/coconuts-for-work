from __future__ import annotations

import base64
import json
import logging
import re
import unicodedata

from .team_relay import HEX64, number

log = logging.getLogger(__name__)

SCHEMA = '''
CREATE TABLE IF NOT EXISTS team_rooms (room TEXT PRIMARY KEY, relay TEXT NOT NULL, name TEXT NOT NULL,
    member TEXT NOT NULL, admin TEXT NOT NULL, state TEXT NOT NULL, epoch INTEGER NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0, profile TEXT NOT NULL, created_at TEXT NOT NULL,
    notifications INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS team_entries (room TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL,
    first INTEGER NOT NULL, member TEXT NOT NULL, kind TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL,
    kept INTEGER NOT NULL, payload TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room, id));
CREATE TABLE IF NOT EXISTS team_members (room TEXT NOT NULL, member TEXT NOT NULL, name TEXT NOT NULL,
    avatar TEXT NOT NULL, color TEXT NOT NULL, agreement TEXT NOT NULL, entry TEXT NOT NULL,
    bot_only INTEGER NOT NULL DEFAULT 0, direct INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room, member));
CREATE TABLE IF NOT EXISTS team_pending (room TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL,
    first INTEGER NOT NULL, member TEXT NOT NULL, at INTEGER NOT NULL, kept INTEGER NOT NULL, body BLOB NOT NULL,
    reason TEXT NOT NULL, PRIMARY KEY (room, id));
CREATE TABLE IF NOT EXISTS team_shares (room TEXT NOT NULL, bot TEXT NOT NULL, entry TEXT NOT NULL,
    PRIMARY KEY (room, bot));
CREATE TABLE IF NOT EXISTS team_bots (room TEXT NOT NULL, entry TEXT NOT NULL, member TEXT NOT NULL,
    name TEXT NOT NULL, avatar TEXT NOT NULL, color TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 0,
    direct INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room, entry));
CREATE TABLE IF NOT EXISTS team_names (room TEXT NOT NULL, entry TEXT NOT NULL, member TEXT NOT NULL,
    kind TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (room, entry));
CREATE INDEX IF NOT EXISTS team_names_member ON team_names (room, member, kind);
CREATE TABLE IF NOT EXISTS team_removed (room TEXT NOT NULL, member TEXT NOT NULL, entry TEXT NOT NULL,
    PRIMARY KEY (room, member));
CREATE TABLE IF NOT EXISTS team_invites (room TEXT NOT NULL, hash TEXT NOT NULL, expires INTEGER NOT NULL,
    PRIMARY KEY (room, hash));
-- The entries of one kind and one member of a room in the order of `at`.
CREATE INDEX IF NOT EXISTS team_entries_kind ON team_entries (room, kind, member, at);
-- A store from before team_names gets the names that it shows now. A later accept keeps them current.
INSERT OR IGNORE INTO team_names (room, entry, member, kind, name)
    SELECT room, entry, member, 'member', name FROM team_members;
INSERT OR IGNORE INTO team_names (room, entry, member, kind, name)
    SELECT room, entry, member, 'bot', name FROM team_bots;
'''
TABLES = ('team_rooms', 'team_entries', 'team_members', 'team_pending', 'team_shares', 'team_bots', 'team_messages', 'team_names', 'team_reads', 'team_triggers',
          'team_directs', 'team_direct_threads', 'team_direct_reads', 'team_bot_direct_reads', 'team_direct_waits', 'team_removed',
          'team_invites', 'team_agent_mail',
          'team_erased', 'team_chats', 'team_chat_reads', 'team_thread_reads', 'team_chat_mutes', 'team_chat_pins',
          'team_direct_pins',
          'team_reactions')
# The reactions are gone (the owner, 2026-12-16). The empty table stays, so a store of an older version and a new one
# have the same tables.
ROOM_FIELDS = ('room', 'relay', 'name', 'member', 'admin', 'state', 'epoch', 'seq', 'profile', 'created_at',
               'notifications')
ENTRY_FIELDS = ('id', 'seq', 'first', 'member', 'kind', 'rev', 'at', 'kept', 'payload')
MEMBER_FIELDS = ('member', 'name', 'avatar', 'color', 'agreement', 'entry', 'bot_only', 'direct')
PENDING_FIELDS = ('id', 'seq', 'first', 'member', 'at', 'kept', 'body', 'reason')
TEAM_BOT = ('entry', 'member', 'name', 'avatar', 'color', 'open', 'direct')

JOINING = 'joining'  # The Mac has its keys, and the relay did not answer the join yet.
ACTIVE = 'active'    # The Mac is a member and copies the log.
REMOVED = 'removed'  # The relay no longer knows the token of this Mac. The copy of the log stays.
GONE = 'gone'        # The relay no longer has the space. The copy of the log stays.

# What `accept` did with an entry.
STORED = 'stored'    # The entry is in the store now.
PENDING = 'pending'  # The Mac keeps the bytes and tries again later.
SAME = 'same'        # The store already has this write.
SKIPPED = 'skipped'  # The entry is from before this Mac joined, and it cannot get the space key of that epoch.
DROPPED = 'dropped'  # The body does not open, or its payload is not the payload of an entry.
REFUSED = 'refused'  # The body opens, and a rule of the contract refuses the entry.

# The longest life of a ticket on the relay (docs/team-log.md, "Limits"). The Mac forgets the record of an invite only
# this long after its saved end, because the relay starts its own count later than this Mac, and its clock can differ.
MAX_TICKET_SECONDS = 7 * 86400

# Only the admin writes these kinds (rule 4).
ADMIN_KINDS = ('remove', 'key', 'erase', 'chat')
MAX_KIND = 64
# The fields of a `member` entry, with the most Unicode code points of each.
MEMBER_LIMITS = {'name': 80, 'avatar': 80, 'color': 20}
# A public agreement key: 32 bytes as unpadded base64url.
AGREEMENT = re.compile(r'[A-Za-z0-9_-]{43}')
# A `key` entry has a box for at most this many members: each member of a full space but the admin.
MAX_BOXES = 64
# The longest text of a box that a reader takes. A box of the contract has 80 characters.
MAX_BOX = 1024
# The epoch of a body is a 32-bit number.
MAX_EPOCH = 2 ** 32 - 1
# The kinds of the kept entries that a Mac writes again with the space key of a new epoch (TeamEpochs).
WRITTEN_AGAIN = ('member', 'bot', 'page', 'chat', 'member_chat', 'notice', 'seen', 'usage')


def unicode_text(value) -> bool:
    """True when a value is a str that UTF-8 can encode.

    JSON can carry a lone surrogate such as "\\ud800", and json.loads gives it. The binding of SQLite cannot store
    such a str, so a field with one does not fit.
    """
    if not isinstance(value, str):
        return False
    try:
        value.encode('utf-8')
    except UnicodeEncodeError:
        return False
    return True


def read_payload(data) -> tuple[str, dict] | None:
    """The text and the fields of a payload: one JSON object in UTF-8 with a `kind` and a `rev` from 1 to
    MAX_NUMBER. Else None."""
    try:
        text = bytes(data).decode('utf-8')
        fields = json.loads(text)
    except (TypeError, ValueError, RecursionError):
        return None
    if not isinstance(fields, dict):
        return None
    kind, rev = fields.get('kind'), fields.get('rev')
    if not unicode_text(kind) or not 0 < len(kind) <= MAX_KIND or not number(rev, 1):
        return None
    # The text is the bytes of the payload, which are valid UTF-8, so SQLite can store it.
    return text, fields


def profile_fields(fields: dict) -> dict | None:
    """The name, avatar and color of a `member` or a `bot` payload, or None when a field does not fit."""
    result = {}
    for name, limit in MEMBER_LIMITS.items():
        value = fields.get(name, '')
        if not unicode_text(value) or len(value) > limit:
            return None
        result[name] = value
    return result if result['name'] else None


def bot_fields(fields: dict) -> dict | None:
    result = profile_fields(fields)
    return dict(result, open=fields.get('open') is True, direct=fields.get('direct') is True) if result else None


def member_fields(fields: dict) -> dict | None:
    """The name, avatar, color and agreement key of a `member` payload, or None when a field does not fit. Also the
    mark `bot_only`: true only for the JSON value true, which a Mac without a person writes. A missing field and each
    other value are false, so a value that does not fit hides no member. The mark `direct` (this member reads direct
    messages) follows the same rule."""
    result = profile_fields(fields)
    agreement = fields.get('agreement')
    if not result or not agreement_key(agreement):
        return None
    return dict(result, agreement=agreement, bot_only=fields.get('bot_only') is True,
                direct=fields.get('direct') is True)


def remove_fields(fields: dict) -> dict | None:
    """The member that a `remove` payload takes out of the space, and its name, or None when a field does not fit.

    `member` is a member ID: 64 lowercase hex characters. `name` is the last name that the admin's Mac showed for that
    member, for the history. A reader does not need it, so a name that does not fit hides no removal.
    """
    member, name = fields.get('member'), fields.get('name')
    if not isinstance(member, str) or not HEX64.fullmatch(member):
        return None
    return dict(member=member, name=name if unicode_text(name) and 0 < len(name) <= MEMBER_LIMITS['name'] else None)


def agreement_key(value) -> bool:
    """True when a value is a public agreement key: 32 bytes as unpadded base64url, in the one text of these bytes (the
    unused bits of the last character are zero)."""
    if not isinstance(value, str) or not AGREEMENT.fullmatch(value):
        return False
    return base64.urlsafe_b64encode(base64.urlsafe_b64decode(value + '=')).decode().rstrip('=') == value


def same_fields(payload: str, fields: dict) -> bool:
    """True when the payload of the store has the same fields as `fields`, each field but `rev` and `at`."""
    stored = json.loads(payload)
    return {name: value for name, value in stored.items() if name not in ('rev', 'at')} == {
        name: value for name, value in fields.items() if name not in ('rev', 'at')}


def key_fields(fields: dict, epoch) -> dict | None:
    """The new epoch, the agreement key of the admin and the boxes of a `key` payload, or None when a field does not
    fit (docs/team-log.md, "Key change").

    `epoch` is the epoch of the body. The new epoch is the next one. `boxes` maps at most MAX_BOXES member IDs to the
    box of each, as text. A box that does not open is a matter for its own member only, so this check does not read a
    box.
    """
    new, agreement, boxes = fields.get('epoch'), fields.get('agreement'), fields.get('boxes')
    if type(epoch) is not int or type(new) is not int or new != epoch + 1 or new > MAX_EPOCH:
        return None
    if not agreement_key(agreement) or not isinstance(boxes, dict) or len(boxes) > MAX_BOXES:
        return None
    if not all(HEX64.fullmatch(member) and isinstance(box, str) and 0 < len(box) <= MAX_BOX
               for member, box in boxes.items()):
        return None
    return dict(epoch=new, agreement=agreement, boxes=boxes)


SHOWN = {'member': member_fields, 'bot': bot_fields, 'remove': remove_fields}


def same_name(first: str, second: str) -> bool:
    """True when two names are the same for a person: equal after Unicode normalization to NFC and casefold().

    The limit: casefold() does not join each letter with its other case. About 11 letters, for example some letters
    with a title case of their own, stay different from their other case here."""
    return unicodedata.normalize('NFC', first).casefold() == unicodedata.normalize('NFC', second).casefold()


def stored_fields(kind: str, payload: str | bytes) -> dict | None:
    """The checked fields of a kept entry of this kind, as read_entry finds them for `accept`. None for a payload that
    does not read, has another kind, or has fields that do not fit. No payload makes it raise."""
    try:
        opened = read_entry({'epoch': 0, 'payload': payload.encode() if isinstance(payload, str) else payload})
    except Exception:
        return None
    return opened['shown'] if opened['read'] and opened['read'][1]['kind'] == kind else None


def read_entry(opened: dict) -> dict:
    if opened.get('error'):
        return opened
    payload = read_payload(opened.get('payload'))
    check = SHOWN.get(payload[1]['kind']) if payload else None
    if payload and payload[1]['kind'] == 'key':
        # The new epoch of a `key` entry follows the epoch of its body.
        def check(fields):
            return key_fields(fields, opened.get('epoch'))
    shown = None
    if check:
        try:
            shown = check(payload[1])
        except Exception:
            # A check that fails is the rule of an entry that does not fit: the entry stays in the store and shows
            # nothing, and its bytes stay for a later version of Coconuts.
            log.exception('coconut.team_log: the check of a %s entry failed, so the entry shows nothing.',
                          payload[1]['kind'])
    return dict(opened, read=payload, shown=shown)


class TeamStore:
    def __init__(self, db):
        self.db = db
        self.changed: set[str] = set()

    def migrate(self) -> None:
        if 'open' not in {row[1] for row in self.db.execute('PRAGMA table_info(team_bots)')}:
            self.db.execute('ALTER TABLE team_bots ADD COLUMN open INTEGER NOT NULL DEFAULT 0')
        if 'bot_only' not in {row[1] for row in self.db.execute('PRAGMA table_info(team_members)')}:
            self.db.execute('ALTER TABLE team_members ADD COLUMN bot_only INTEGER NOT NULL DEFAULT 0')
        room_columns = {row[1] for row in self.db.execute('PRAGMA table_info(team_rooms)')}
        if 'notifications' not in room_columns:
            self.db.execute('ALTER TABLE team_rooms ADD COLUMN notifications INTEGER NOT NULL DEFAULT 1')
        if 'direct' not in {row[1] for row in self.db.execute('PRAGMA table_info(team_members)')}:
            self.db.execute('ALTER TABLE team_members ADD COLUMN direct INTEGER NOT NULL DEFAULT 0')
        # Each body of an older version has epoch 0, because no Mac changed a space key before this column.
        if 'epoch' not in {row[1] for row in self.db.execute('PRAGMA table_info(team_entries)')}:
            self.db.execute('ALTER TABLE team_entries ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0')
        if 'direct' not in {row[1] for row in self.db.execute('PRAGMA table_info(team_bots)')}:
            self.db.execute('ALTER TABLE team_bots ADD COLUMN direct INTEGER NOT NULL DEFAULT 0')

    def _rows(self, fields, query, values=()) -> list[dict]:
        return [dict(zip(fields, row)) for row in self.db.execute(query, values).fetchall()]

    # Spaces

    def rooms(self) -> list[dict]:
        return self._rows(ROOM_FIELDS, f'SELECT {", ".join(ROOM_FIELDS)} FROM team_rooms ORDER BY created_at, room')

    def room(self, room: str) -> dict | None:
        rows = self._rows(ROOM_FIELDS, f'SELECT {", ".join(ROOM_FIELDS)} FROM team_rooms WHERE room=?', (room,))
        return rows[0] if rows else None

    def add_room(self, **fields) -> None:
        self.db.execute(f'INSERT INTO team_rooms ({", ".join(fields)}) VALUES ({", ".join("?" * len(fields))})',
                        tuple(fields.values()))

        from .bento import start_sessions
        start_sessions(self.db, fields['room'])

    def update_room(self, room: str, **fields) -> None:
        self.db.execute(f'UPDATE team_rooms SET {", ".join(name + "=?" for name in fields)} WHERE room=?',
                        (*fields.values(), room))

    def remove_room(self, room: str) -> None:
        """Delete the space with its members, its entries and its pending bodies. On a Mac that ever had the
        phones of its members (team_phones.py), also the phone members of the space, their devices and their codes, also
        while the setting is off: a phone never reaches a space again that this Mac joins again."""
        if self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='team_phones'").fetchone():
            # The push rows of those devices too (team_phone_push.py), before the devices go.
            for (table,) in self.db.execute("SELECT name FROM sqlite_master WHERE name IN ('push_devices', "
                                            "'push_routes', 'push_schedules')").fetchall():
                self.db.execute(f'''DELETE FROM {table} WHERE device_id IN (SELECT id FROM devices WHERE member IN
                    (SELECT member FROM team_phones WHERE room=?))''', (room,))
            for table in ('devices', 'pairing'):
                self.db.execute(f'DELETE FROM {table} WHERE member IN (SELECT member FROM team_phones WHERE room=?)',
                                (room,))
            self.db.execute('DELETE FROM team_phones WHERE room=?', (room,))
        tables = {row[0] for row in self.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for table in ('sessions', 'questions', 'bentos'):
            self.db.execute(f'DELETE FROM {table} WHERE company=?', (room,))
        for table in (*TABLES, 'team_file_pieces', 'team_message_files', 'team_file_drafts',
                      'team_groups', 'team_group_members', 'team_group_messages'):
            if table in tables:
                self.db.execute(f'DELETE FROM {table} WHERE room=?', (room,))

    # Entries and members

    def entry(self, room: str, entry: str) -> dict | None:
        rows = self._rows(ENTRY_FIELDS, f'SELECT {", ".join(ENTRY_FIELDS)} FROM team_entries WHERE room=? AND id=?',
                          (room, entry))
        return rows[0] if rows else None

    def members(self, room: str) -> list[dict]:
        """The members of the space in the order of their first `member` entry."""
        return self._rows(MEMBER_FIELDS, f'''SELECT {", ".join("m." + name for name in MEMBER_FIELDS)}
            FROM team_members m JOIN team_entries e ON e.room=m.room AND e.id=m.entry
            WHERE m.room=? ORDER BY e.first, m.member''', (room,))

    def member(self, room: str, member: str) -> dict | None:
        rows = self._rows(MEMBER_FIELDS, f'SELECT {", ".join(MEMBER_FIELDS)} FROM team_members WHERE room=? AND member=?',
                          (room, member))
        return rows[0] if rows else None

    def counts(self, room: str) -> tuple[int, int]:
        """How many entries the store has for the space, and how many bodies wait."""
        entries = self.db.execute('SELECT COUNT(*) FROM team_entries WHERE room=?', (room,)).fetchone()[0]
        pending = self.db.execute('SELECT COUNT(*) FROM team_pending WHERE room=?', (room,)).fetchone()[0]
        return entries, pending

    def pending(self, room: str, after: int = 0, limit: int = 32) -> list[dict]:
        """The next bodies that wait, in the order of the log. A body can have 1 MiB, so a caller reads a few."""
        return self._rows(PENDING_FIELDS, f'''SELECT {", ".join(PENDING_FIELDS)} FROM team_pending
            WHERE room=? AND seq>? ORDER BY seq LIMIT ?''', (room, after, limit))

    def drop_pending(self, room: str, entry: str) -> None:
        self.db.execute('DELETE FROM team_pending WHERE room=? AND id=?', (room, entry))

    def accept(self, room: dict, entry: dict, opened: dict, first_epoch: int = 0) -> tuple[str, str | None]:
        """Apply the "Rules for a Mac that reads an entry" of docs/team-log.md to one entry.

        `room` is the row of the space. `entry` has the fields that the relay keeps: seq, first, id, member, at, kept,
        and body as bytes. `opened` is the answer of the helper for the body after read_entry: `epoch`, `read` and
        `shown`, or `error`. read_entry does each check of the text, so this part only applies the rules that need
        the store, and a caller holds its transaction for a short time.
        `first_epoch` is the first epoch for which this Mac has a space key. The result is what happened to the
        entry, and the reason when the entry did not go into the store.
        """
        error = opened.get('error')
        # Rule 1. A later version can have another form, so the Mac keeps the bytes until an update of Coconuts.
        if error == 'unknown_version':
            return self._keep(room, entry, 'version')
        if error == 'unknown_epoch':
            # The Mac has no space key for the epoch. A key of an epoch before its first one never comes: a member
            # that joins later cannot read earlier epochs. The key of a later epoch comes in a `key` entry.
            epoch = opened.get('epoch')
            if type(epoch) is int and epoch < first_epoch:
                return SKIPPED, 'epoch'
            return self._keep(room, entry, 'epoch')
        # Rule 2. The seal or the signature failed, or the bytes are not a body.
        if error:
            return DROPPED, str(error)
        if opened['read'] is None:
            return DROPPED, 'payload'
        text, fields = opened['read']
        shown = opened['shown']
        # Rule 3. Only the member of an entry replaces it, and only with a higher `rev`.
        existing = self.entry(room['room'], entry['id'])
        if existing:
            if existing['seq'] == entry['seq']:
                if existing['at'] != entry['at']:
                    self.db.execute('UPDATE team_entries SET at=? WHERE room=? AND id=?',
                                    (entry['at'], room['room'], existing['id']))
                return SAME, None
            if existing['member'] != entry['member']:
                return REFUSED, 'member'
            if fields['rev'] <= existing['rev']:
                return REFUSED, 'rev'
        # Rule 4. The admin is the member that the welcome names.
        if fields['kind'] in ADMIN_KINDS and entry['member'] != room['admin']:
            return REFUSED, 'admin'
        # A `key` entry that does not fit never gives a key, so the store does not keep it (TeamEpochs reads the rest).
        if fields['kind'] == 'key' and shown is None:
            return REFUSED, 'key'
        # Rule 5. An entry of an unknown kind goes into the store as each other entry, and nothing reads it.
        self.db.execute('''INSERT INTO team_entries (room, id, seq, first, member, kind, rev, at, kept, payload, epoch)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (room, id) DO UPDATE SET seq=excluded.seq,
            first=excluded.first, kind=excluded.kind, rev=excluded.rev, at=excluded.at, kept=excluded.kept,
            payload=excluded.payload, epoch=excluded.epoch''',
                        (room['room'], entry['id'], entry['seq'], entry['first'], entry['member'], fields['kind'],
                         fields['rev'], entry['at'], int(bool(entry['kept'])), text, opened['epoch']))
        # The relay keeps only the newest write of an entry ID, so an earlier body that waits is gone there.
        self.db.execute('DELETE FROM team_pending WHERE room=? AND id=? AND seq<=?',
                        (room['room'], entry['id'], entry['seq']))
        # A Mac writes its kept entries again with the space key of a new epoch (TeamEpochs). Such a write has the
        # fields of the write that the store has, and it changes nothing that a person sees: the rows, the times and
        # the names stay, and no event goes to the phone.
        if existing and existing['kind'] == fields['kind'] and fields['kind'] in WRITTEN_AGAIN and same_fields(
                existing['payload'], fields):
            return STORED, None
        kinds = {fields['kind'], existing['kind'] if existing else None}
        other = entry['member'] != room['member']
        if 'remove' in kinds:
            self._show_removal(room, entry, shown if fields['kind'] == 'remove' else None)
        if 'member' in kinds:
            self.show_member(room['room'], entry['member'], (entry['id'], shown) if fields['kind'] == 'member' else None)
            if not other and fields['kind'] == 'member' and shown:
                self._follow_profile(room['room'], shown)
        if 'bot' in kinds:
            if fields['kind'] == 'bot':
                self._show_agent(room['room'], entry, fields if not other else shown)
            else:
                self.db.execute('DELETE FROM team_bots WHERE room=? AND entry=?', (room['room'], entry['id']))
            self.changed.add(room['room'])
        return STORED, None

    def _follow_profile(self, space: str, shown: dict) -> None:
        """Make the saved profile of this Mac equal to its newest accepted `member` entry.

        The log is the one source of truth for what the space sees. A write of a new name can reach the relay without
        an answer, and the sync then reads it back. Without this step, the saved profile would keep the old name, and
        a later change of one field or a new `member` entry after a loss (TeamSync._team_announce) would write the
        old name again. The entry ID and the agreement key stay: this Mac made them.
        """
        row = self.db.execute('SELECT profile FROM team_rooms WHERE room=?', (space,)).fetchone()
        profile = json.loads(row[0])
        followed = dict(profile, **{name: shown[name] for name in MEMBER_LIMITS})
        if followed != profile:
            self.update_room(space, profile=json.dumps(followed))

    def _keep(self, space: dict, entry: dict, reason: str) -> tuple[str, str | None]:
        """Keep the bytes of a body that the Mac cannot open yet. One entry ID keeps its newest write."""
        existing = self.entry(space['room'], entry['id'])
        if existing and existing['seq'] >= entry['seq']:
            return SAME, None
        self.db.execute('''INSERT INTO team_pending (room, id, seq, first, member, at, kept, body, reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (room, id) DO UPDATE SET seq=excluded.seq,
            first=excluded.first, member=excluded.member, at=excluded.at, kept=excluded.kept, body=excluded.body,
            reason=excluded.reason WHERE excluded.seq >= team_pending.seq''',
                        (space['room'], entry['id'], entry['seq'], entry['first'], entry['member'], entry['at'],
                         int(bool(entry['kept'])), entry['body'], reason))
        return PENDING, reason

    def show_member(self, room: str, member: str, known: tuple[str, dict | None] | None = None) -> None:
        """Set the row of a member from its `member` entries: the newest one with fields that fit, or no row.

        A member has one `member` entry. When it wrote more, the one with the highest `seq` counts, so each Mac
        shows the same member. A `delete` over that entry takes the member out of the list. `known` is the entry ID
        and the fields that read_entry found for the entry of the caller, so the store does not parse it again.
        A row that changes puts the space into `changed`, so a new write of the same profile adds no event.
        """
        before = self.member(room, member)
        self._show_member(room, member, known)
        if self.member(room, member) != before:
            self.changed.add(room)

    def _show_member(self, space: str, member: str, known: tuple[str, dict | None] | None) -> None:
        if self.removed(space, member):
            # A `remove` entry of the admin took the member out. A `member` entry of the store, or a later one, does
            # not bring it back.
            self.db.execute('DELETE FROM team_members WHERE room=? AND member=?', (space, member))
            return
        rows = self.db.execute("SELECT id FROM team_entries WHERE room=? AND member=? AND kind='member' "
                               'ORDER BY seq DESC', (space, member)).fetchall()
        for (entry,) in rows:
            if known and known[0] == entry:
                fields = known[1]
            else:
                payload = self.db.execute('SELECT payload FROM team_entries WHERE room=? AND id=?', (space, entry))
                fields = stored_fields('member', payload.fetchone()[0])
            if fields:
                self.db.execute('''INSERT INTO team_members (room, member, name, avatar, color, agreement, entry,
                    bot_only, direct) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (room, member) DO UPDATE SET
                    name=excluded.name, avatar=excluded.avatar, color=excluded.color, agreement=excluded.agreement,
                    entry=excluded.entry, bot_only=excluded.bot_only, direct=excluded.direct''',
                                (space, member, fields['name'], fields['avatar'], fields['color'], fields['agreement'], entry,
                                 int(fields.get('bot_only') is True), int(fields.get('direct') is True)))
                # A member has one name: the one of the entry that the list shows.
                self.db.execute("DELETE FROM team_names WHERE room=? AND member=? AND kind='member' AND entry!=?",
                                (space, member, entry))
                self._name(space, entry, member, 'member', fields['name'])
                return
        self.db.execute('DELETE FROM team_members WHERE room=? AND member=?', (space, member))

    def _show_removal(self, space: dict, entry: dict, removal: dict | None) -> None:
        room_id = space['room']
        members = {row[0] for row in self.db.execute('SELECT member FROM team_removed WHERE room=? AND entry=?',
                                                      (room_id, entry['id']))}
        self.db.execute('DELETE FROM team_removed WHERE room=? AND entry=?', (room_id, entry['id']))
        if removal is not None and removal['member'] not in (space['admin'], space['member']):
            self.db.execute('INSERT OR REPLACE INTO team_removed (room, member, entry) VALUES (?, ?, ?)',
                            (room_id, removal['member'], entry['id']))
            members.add(removal['member'])
            # The turn thread checks each waiting and running turn, and stops the turn of a member that is out.
            # A Mac that reads the space after the removal gets no `member` entry of the member, because the relay
            # deleted it, but it gets the messages. The name of the entry names them. A name that this Mac showed wins.
            name = removal['name']
            if name is not None and self.last_name(room_id, removal['member']) is None:
                self._name(room_id, entry['id'], removal['member'], 'member', name)
        for member in sorted(members):
            self.show_member(room_id, member)
            # The Library shows an agent only while its member is in the list.

    def removed(self, room: str, member: str) -> bool:
        """True when a `remove` entry of the admin took the member out of the space."""
        return self.db.execute('SELECT 1 FROM team_removed WHERE room=? AND member=?', (room, member)).fetchone() is not None

    def last_name(self, room: str, member: str) -> str | None:
        """The last name that the store showed for a member, also after it left (team_names)."""
        row = self.db.execute("SELECT name FROM team_names WHERE room=? AND member=? AND kind='member' LIMIT 1",
                              (room, member)).fetchone()
        return row[0] if row else None

    # The key change

    def key_change_due(self, room: str) -> bool:
        """True when the space has a `remove` entry that is newer than its newest `key` entry, or a `remove` entry and no
        `key` entry. Only the admin writes both kinds (rule 4). `first` gives the order, because a `key` entry that the
        admin writes again for a member that it missed (TeamEpochs) gets a new `seq` and keeps its `first`."""
        return bool(self.db.execute('''SELECT (SELECT MAX(first) FROM team_entries WHERE room=? AND kind='remove')
            > COALESCE((SELECT MAX(first) FROM team_entries WHERE room=? AND kind='key'), 0)''',
                                    (room, room)).fetchone()[0])

    def key_changes(self, room: str, after: int) -> list[dict]:
        """The `key` entries of the space for an epoch after `after`, in the order of the epochs: `entry`, `seq`,
        `epoch`, `agreement` (the public agreement key of the admin) and `boxes`. For one epoch, only the newest write
        counts. `accept` keeps only a `key` entry whose fields fit."""
        changes = {}
        rows = self.db.execute("SELECT id, seq, payload FROM team_entries WHERE room=? AND kind='key' ORDER BY seq",
                               (room,))
        for entry, seq, payload in rows:
            fields = json.loads(payload)
            if fields['epoch'] > after:
                changes[fields['epoch']] = dict(entry=entry, seq=seq, epoch=fields['epoch'],
                                                agreement=fields['agreement'], boxes=fields['boxes'])
        return [changes[epoch] for epoch in sorted(changes)]

    def member_epochs(self, room: str) -> dict[str, int]:
        """The epoch of the body of the `member` entry of each member in the list."""
        return dict(self.db.execute('''SELECT m.member, e.epoch FROM team_members m
            JOIN team_entries e ON e.room=m.room AND e.id=m.entry WHERE m.room=?''', (room,)).fetchall())

    def older_entries(self, room: str, member: str, epoch: int, limit: int) -> list[dict]:
        """The kept entries of `member` with a body of an epoch before `epoch`, in the
        order of the log, at most `limit`. This Mac writes them again with the space key of `epoch`."""
        return self._rows(('id', 'payload'), f'''SELECT id, payload FROM team_entries WHERE room=? AND member=?
            AND kept=1 AND kind IN ({", ".join("?" * len(WRITTEN_AGAIN))}) AND epoch<? ORDER BY seq LIMIT ?''',
                          (room, member, *WRITTEN_AGAIN, epoch, limit))

    # The invites of this Mac

    def add_invite(self, room: str, ticket_hash: str, expires: int) -> None:
        """Keep the hash of the ticket of an invite and its end, so a removal can remove the ticket first."""
        self.db.execute('INSERT OR REPLACE INTO team_invites (room, hash, expires) VALUES (?, ?, ?)',
                        (room, ticket_hash, expires))

    def invites(self, room: str) -> list[tuple[str, int]]:
        """The kept invites of the space: the hash of each ticket and its end, oldest end first."""
        return [tuple(row) for row in self.db.execute(
            'SELECT hash, expires FROM team_invites WHERE room=? ORDER BY expires, hash', (room,))]

    def drop_invite(self, room: str, ticket_hash: str) -> None:
        self.db.execute('DELETE FROM team_invites WHERE room=? AND hash=?', (room, ticket_hash))

    def drop_old_invites(self, now: float) -> None:
        """Forget the invites whose saved end is more than MAX_TICKET_SECONDS in the past. The relay deleted their
        tickets by then, also when its count started later than the count of this Mac."""
        self.db.execute('DELETE FROM team_invites WHERE expires<=?', (int(now) - MAX_TICKET_SECONDS,))

    def _show_agent(self, space: str, entry: dict, profile: dict | None) -> None:
        """Set the row of a `bot` entry: the profile that read_entry found valid for another member, or the profile
        of an own entry as this Mac wrote it. No row when a field does not fit."""
        if profile is None:
            self.db.execute('DELETE FROM team_bots WHERE room=? AND entry=?', (space, entry['id']))
            return
        self.db.execute('''INSERT INTO team_bots (room, entry, member, name, avatar, color, open, direct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (room, entry) DO UPDATE SET member=excluded.member,
            name=excluded.name, avatar=excluded.avatar, color=excluded.color, open=excluded.open,
            direct=excluded.direct''',
                        (space, entry['id'], entry['member'], profile['name'], profile['avatar'], profile['color'],
                         int(profile.get('open') is True), int(profile.get('direct') is True)))
        self._name(space, entry['id'], entry['member'], 'bot', profile['name'])

    def _name(self, space: str, entry: str, member: str, kind: str, name: str) -> None:
        self.db.execute('''INSERT INTO team_names (room, entry, member, kind, name) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (room, entry) DO UPDATE SET member=excluded.member, kind=excluded.kind, name=excluded.name''',
                        (space, entry, member, kind, name))

    def shares(self, room: str) -> dict[str, str]:
        return dict(self.db.execute('SELECT bot, entry FROM team_shares WHERE room=? ORDER BY bot', (room,)).fetchall())

    def rooms_of(self, bot: str) -> list[str]:
        """The spaces that this Mac shares the agent with."""
        return [row[0] for row in self.db.execute('SELECT room FROM team_shares WHERE bot=? ORDER BY room', (bot,))]

    def share(self, room: str, bot: str, entry: str) -> bool:
        """Share an agent with the space. An agent that the space has keeps its entry ID. True when the agent is new there."""
        return self.db.execute('INSERT OR IGNORE INTO team_shares (room, bot, entry) VALUES (?, ?, ?)',
                               (room, bot, entry)).rowcount > 0

    def unshare(self, room: str, bot: str) -> bool:
        """Stop sharing an agent with the space. True when the space had the agent."""
        return self.db.execute('DELETE FROM team_shares WHERE room=? AND bot=?', (room, bot)).rowcount > 0

    def written(self, room: str, member: str) -> dict[str, dict]:
        rows = self.db.execute('SELECT entry, name, avatar, color, open, direct FROM team_bots WHERE room=? AND member=?',
                               (room, member))
        return {entry: dict(kind='bot', name=name, avatar=avatar, color=color,
                            **({'open': True} if opened else {}), **({'direct': True} if direct else {}))
                for entry, name, avatar, color, opened, direct in rows}

    def bots(self, room: str) -> list[dict]:
        """The valid `bot` entries of the other members of the space, for the Space screen."""
        return self._rows(TEAM_BOT, '''SELECT b.entry, b.member, b.name, b.avatar, b.color, b.open, b.direct
            FROM team_bots b
            JOIN team_rooms r ON r.room=b.room WHERE b.room=? AND b.member!=r.member ORDER BY b.name, b.entry''',
                          (room,))

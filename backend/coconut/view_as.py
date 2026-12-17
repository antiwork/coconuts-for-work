from __future__ import annotations

import os
import time
from pathlib import Path

from .service_base import ServiceError, now
from .space_settings import NO_SPACE, SPACE_ID

OTHER_SPACE = 'This phone is not in this company.'
LOG = 'view-as.log'
START_SECONDS = 3600
NO_MEMBER = 'This company has no such phone member.'


class ViewAs:
    """The routes of a view as a member. """

    _view_started: dict = {}

    def _view_log(self, space: str) -> Path:
        if not SPACE_ID.fullmatch(space):
            raise ServiceError(404, NO_SPACE)
        return Path(self.root) / 'spaces' / space / LOG

    def _view_lines(self, space: str) -> list[dict]:
        """The starts of the log, the oldest first. A line that does not read is not there."""
        path = self._view_log(space)
        try:
            if path.is_symlink() or path.parent.is_symlink():
                return []
            text = path.read_text(encoding='utf-8', errors='replace')
        except OSError:
            return []
        fields = ('at', 'viewer', 'viewer_name', 'member', 'member_name')
        return [dict(zip(fields, parts)) for line in text.splitlines() if len(parts := line.split('\t')) == len(fields)]

    def _view_start(self, space: str, viewer: str, member: str) -> dict:
        with self.lock:
            names = dict(self.db.execute('SELECT member, name FROM team_phones WHERE room=?', (space,)).fetchall())
        if not isinstance(member, str) or member not in names:
            raise ServiceError(404, NO_MEMBER)
        if member == viewer:
            raise ServiceError(400, 'This is your own member: the app shows what you see.')
        path = self._view_log(space)
        for folder in (path.parent.parent, path.parent):
            folder.mkdir(mode=0o700, exist_ok=True)
            if folder.is_symlink() or not folder.is_dir():
                raise ServiceError(409, 'The folder of the log is a symbolic link or no folder.')
        clean = lambda text: ' '.join(str(text).split())  # noqa: E731
        line = '\t'.join((now(), viewer, clean(names.get(viewer, '')), member, clean(names[member]))) + '\n'
        handle = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
        with os.fdopen(handle, 'a', encoding='utf-8') as stream:
            stream.write(line)
        self._view_started = {**self._view_started, (space, viewer, member): time.monotonic()}
        return {'room': space, 'member': member, 'name': names[member], 'seconds': START_SECONDS}

    def _view_seen(self, space: str, viewer: str, member: str) -> int:
        """Record a view if needed and return the full seconds left before the next view needs a new line."""
        started = self._view_started.get((space, viewer, member))
        remaining = START_SECONDS - (time.monotonic() - started) if started is not None else 0
        if remaining <= 0:
            return self._view_start(space, viewer, member)['seconds']
        return int(remaining)

    def _view_chat(self, space: str, viewer: str, member: str, kind: str, chat: str, what: str, data: dict) -> dict:
        """A chat of another member of the space, as that member reads it."""
        self._view_seen(space, viewer, member)
        if kind == 'directs' and what in ('messages', 'threads', 'usage'):
            share = self._phone_share(space, chat)
            answer = (self._phone_threads(space, member, share) if what == 'threads'
                      else getattr(self, '_phone_' + what)(space, member, share, data))
        else:
            raise ServiceError(404, 'A view has the messages, the threads and the usage of a chat with an agent, '
                                    'and the messages of a group chat.')
        with self.lock:
            name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (space, member)).fetchone()
        return {**answer, 'member': member, 'name': name[0] if name else ''}

    def _view(self, space: str, viewer: str, member: str) -> dict:
        self._view_seen(space, viewer, member)
        with self.lock:
            row = self.team_store.room(space)
            name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (space, member)).fetchone()
            if row is None or name is None:
                raise ServiceError(404, NO_MEMBER)
            directs = self._phone_space(row, member).get('bot_directs', [])
            groups = []
        chats = []
        for chat in directs:
            last = chat['last_message']
            chats.append({'kind': 'direct', 'private': False, 'at': last['created_at'], 'id': chat['bot'],
                          'name': chat['bot_name'], 'line': last['text']})
        for group in groups:
            last = group['last_message']
            at = (last or group)['created_at']
            chats.append({'kind': 'group', 'private': False, 'at': at, 'id': group['id'], 'name': group['name'],
                          'line': last['text'] if last else ''})
        chats.sort(key=lambda chat: chat['at'], reverse=True)
        return {'room': space, 'member': member, 'name': name[0], 'chats': chats}

    def _team_route(self, method: str, path: str, data: dict) -> dict:
        parts = path.strip('/').split('/')[2:]
        if len(parts) != 3 or parts[0] != 'rooms' or parts[2] != 'view-as' or method != 'GET':
            return super()._team_route(method, path, data)
        with self.lock:
            if self.team_store.room(parts[1]) is None:
                raise ServiceError(404, NO_SPACE)
        return {'room': parts[1], 'views': self._view_lines(parts[1])[::-1][:200]}

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = '') -> dict:
        parts = path.strip('/').split('/')
        space, member = place[0], place[1]
        if len(parts) < 5 or parts[:3] != ['v1', 'team', 'rooms'] or parts[4] != 'view-as':
            return super().phone_request(method, path, data, place, repeat)
        # The space of the phone decides: a member views only the members of the own space. Each route below reads,
        # and no method writes anything of another member.
        if parts[3] != space:
            raise ServiceError(403, OTHER_SPACE)
        if parts[4:] == ['view-as'] and method == 'GET':
            mine = [view for view in self._view_lines(space) if view['member'] == member]
            return {'room': space, 'views': [{key: view[key] for key in ('at', 'viewer', 'viewer_name')}
                                             for view in mine[::-1][:50]]}
        if parts[4:] == ['view-as'] and method == 'POST':
            return self._view_start(space, member, data.get('member') if isinstance(data, dict) else None)
        if len(parts) == 6 and parts[4] == 'view-as' and method == 'GET':
            return self._view(space, member, parts[5])
        if len(parts) == 9 and method == 'GET':
            return self._view_chat(space, member, parts[5], parts[6], parts[7], parts[8], data)
        raise ServiceError(405, 'A view of a member only reads.')

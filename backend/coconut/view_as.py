"""View as a member: each member of a space sees what another member of it sees, so that people who work together,
and a person who manages people, know what the other has on the screen (the owner, 2026-12-13: "anyone can see anyone
else's, managing up is more impt than managing down").

Who can. Each phone member of the space, of each other phone member of the same space. A phone of another space gets
403: the service decides this for each request, from the space of the phone.

Inside a company nothing is closed between its members (the owner, 2026-12-16: "no privacy here it's a work app
meant for collab on work"). Each session and its chat is open to each member of the company: a member reads the
chats of another member with the agents, and the group chats of that member, with each message. A company that needs
a closed conversation has it elsewhere. Nobody outside the company reads anything: the company of the phone decides.

What a member sees of another member:
- the layout of the member (its tabs or the one bar) and whether the member chose it, the text size and the pins;
- the pages of the space as the member has them, with the pins of the member first (each member of a space sees the
  same pages);
- the chats of the member as a list, the newest first: each chat with an agent (`kind` `direct`, `id` the ID of the
  agent) and each group chat (`kind` `group`, `id` its ID), with `name`, `line` (the start of its last message) and
  `at`. `private` is false in each row, and stays for an app of before this rule;
- the messages of each of them, with the routes below.

Nobody writes in the name of another member: no route changes a layout, a pin or a read position of another member,
and no message is sent as that member. One write goes into what another member has. A member writes a message, in the
own name, into a session of another member with the agent (the owner, 2026-12-16: a member follows the work of another
and answers in it): the agent takes its turn there and answers, and each member reads who wrote. In the store the
message is a row of the member's side of that chat (team_directs has two writers, the member of the chat and the
agent, and each rule of a chat counts on that) with `author`, the member who wrote it.

The log records who looked, and no access depends on it. A look at a member that has no line in the last
START_SECONDS writes one line of `<data>/spaces/<space ID>/view-as.log`: the time, the viewer (ID and name) and the
member (ID and name), apart by a tab. So each hour of looking has its line, and no look is refused for a missing
start. The operator reads the log with `coconuts member views`, and a member reads who looked at the own view.

Routes of the phone of a member of the space:
- `POST /v1/team/rooms/<space>/view-as` with `{"member": "<member ID>"}`: writes the line now. Never of the viewer's
  own member (400). An app of before this rule sends it before each view.
- `GET /v1/team/rooms/<space>/view-as/<member ID>`: the view, `{"room", "member", "name", "layout", "text", "pins",
  "pages", "chats"}`. `layout` is `{"id", "name", "by", "oneBar", "tabs"}`.
- `GET /v1/team/rooms/<space>/view-as/<member ID>/directs/<agent ID>/messages` (and `/threads`, `/usage`): the chat
  of that member with the agent, as the routes of the own chat answer it (team_phones.py: `thread`, `before`,
  `limit`), with `member` and `name` of the member whose chat it is. `this_mac` of a message is true for a message
  that this member wrote, not the reader. `unread` and `typing` are those of that member.
  A message that another member wrote there has `by`: `{"member", "name"}`.
- `POST /v1/team/rooms/<space>/view-as/<member ID>/directs/<agent ID>/messages` with `{"text", "thread"}` (and
  `reply_to`, and an `Idempotency-Key`): the reader writes a message into the conversation `thread` of that chat
  (`main`, or one that the chat has), and the agent takes its turn. The answer is the one of a send in the own chat,
  and the message has `by`, the reader. No new conversation, no file, no page and no project (400): a member starts
  a session of the own with a question. The member of the chat gets no notification of the system for it; the phones of
  the member and of each member who wrote there learn of each change.
- `GET /v1/team/rooms/<space>/view-as/<member ID>/groups/<group ID>/messages`: the messages of a group chat that
  the member is in, as the member reads them.
- `GET /v1/team/rooms/<space>/view-as`: `{"room", "views"}`, the starts of views of the reader's own member, the newest
  first: `at`, `viewer`, `viewer_name`.

Route of a tool of this Mac:
- `GET /v1/team/rooms/<space>/view-as`: `{"room", "views"}`, each line of the log, the newest first, at most 200.
"""
from __future__ import annotations

import os
import time
from pathlib import Path

from .service_base import ServiceError, now
from .member_prefs import OTHER_SPACE
from .space_settings import NO_SPACE, SPACE_ID

LOG = 'view-as.log'
START_SECONDS = 3600
NO_MEMBER = 'This company has no such phone member.'


class ViewAs:
    """The routes of a view as a member. Service mixes this class in before MemberPrefs."""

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

    def _view_seen(self, space: str, viewer: str, member: str) -> None:
        """Write the line of a look at another member of the space, when the last hour has none. It refuses nobody of
        the space: 404 for no member of it."""
        started = self._view_started.get((space, viewer, member))
        if started is None or time.monotonic() - started > START_SECONDS:
            self._view_start(space, viewer, member)

    def _view_chat(self, space: str, viewer: str, member: str, kind: str, chat: str, what: str, data: dict) -> dict:
        """A chat of another member of the space, as that member reads it."""
        self._view_seen(space, viewer, member)
        if kind == 'groups' and what == 'messages' and self.team_phones:
            answer = self._group_messages(space, member, chat, data)
        elif kind == 'directs' and what in ('messages', 'threads', 'usage'):
            share = self._phone_share(space, chat)
            answer = (self._phone_threads(space, member, share) if what == 'threads'
                      else getattr(self, '_phone_' + what)(space, member, share, data))
        else:
            raise ServiceError(404, 'A view has the messages, the threads and the usage of a chat with an agent, '
                                    'and the messages of a group chat.')
        with self.lock:
            name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (space, member)).fetchone()
        return {**answer, 'member': member, 'name': name[0] if name else ''}

    def _view_write(self, space: str, viewer: str, member: str, chat: str, data: dict, repeat: str) -> dict:
        """A message of the viewer, in the own name, into a conversation of the chat of another member with an agent."""
        if not isinstance(data, dict):
            raise ServiceError(400, 'Send the text and the thread of the message.')
        if member == viewer:
            raise ServiceError(400, 'This is your own chat: write in it with its own route.')
        self._view_seen(space, viewer, member)
        answer = self._phone_send(space, member, self._phone_share(space, chat), data, repeat, author=viewer)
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
            groups = self._group_views(space, member) if self.team_phones else []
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
        prefs = self.member_prefs(space, member)
        # The layouts can change between the two reads: then the first layout stands in, and the next read is right.
        layouts = self.space_layouts(space)['layouts']
        layout = next((item for item in layouts if item['id'] == prefs['layout']['id']), layouts[0])
        pages = [{key: page.get(key) for key in ('id', 'key', 'title', 'pinned', 'updated_at')}
                 for page in self._phone_library(space, member)['documents']]
        return {'room': space, 'member': member, 'name': name[0],
                'layout': dict(prefs['layout'], oneBar=layout['oneBar'], tabs=layout['tabs']),
                'text': prefs['text'], 'pins': [page['key'] for page in pages if page['pinned']],
                'pages': pages, 'chats': chats}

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
        # but one: a message of the reader, in the own name, into a session of another member.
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
        if len(parts) == 9 and method == 'POST' and parts[6] == 'directs' and parts[8] == 'messages':
            return self._view_write(space, member, parts[5], parts[7], data, repeat)
        raise ServiceError(405, 'In the view of a member you read, and you write a message into a session with an agent.')

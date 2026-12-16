"""The bento of a member: the sessions on the screen of the member, in their order (VISION.md, "What is decided", 2 to
5; the owner, 2026-12-16: "sessions = widgets = chats just diff views of the same thing", "question → widget via
[a] session with display to answer q → can be updated via chat turns both ways and that's the entry point", and
"any member can see and switch between theirs and any other members and add a widget they like to their own screen").
A bento has three changes: add a session, move, and remove one that the member added. A question adds the session
that it starts.

There is one thing, a session with an agent. A widget is how it shows and a chat is its turns. This module adds no
second thing: it keeps which sessions a member has on the own bento, and it starts a session from a question.

What a session is in the service today:

- **A session that a member asked for** is a conversation of the direct chat of the member with the agent
  (team_phones.py, `thread`). The question is its first message, written by the member, so it starts the same trigger
  and the same turn as each message of the chat (team_turns.py). The ID of the session is `ask:` and the ID of that
  conversation. Each chat route works for it with `thread=<conversation>`: a message of the member there starts a
  turn, and the agent answers there.
- **What it shows** is a page of the agent (documents.py) with the key that the service gives the session: `widget-`
  and the first KEY_HEX characters of the conversation. The service has no display of its own. A display of a session
  lives in the harness, and it reaches the service only as a page that the agent saves. So the turn of each message
  of such a conversation gets one rule more (RULES_SESSION): save the answer as the page with that key, for the
  people of the company, and save it again whenever the answer changes. A harness with a display of its own must
  write it to that key (`coconuts page save --home <agent folder> --key <key> --audience people`, or
  `POST /v1/gateway/document`). The Library hides the keys that start with `widget-` (team_store.APP_PAGES), and a
  read by the key shows the page. When the harness gives a session its display, this page is what goes.
- **A session of the company** (Finance, Product, Support and each other page that an agent saved for the people of
  the company) shows its page in the same way, with the ID `page:<key>`, and its chat is the conversation of the
  member about that page (`about_document_id` of a message, team_phones._phone_about). The company gives the
  starting set as the layouts of space_settings.py.

The bento of a member is the starting set of the layout of the member, changed by the member: the file
`<data>/members/<member ID>/bento.json`, beside `layout.json`:

    {"added": [{"id": "ask:<conversation>", "room", "agent", "member", "asked_at"}, {"id": "page:<key>", "room"}],
     "order": ["ask:...", "top-priority"], "asked": ["<conversation>"]}

`added` are the sessions that the member put there, at most MOST: a session of a question (`member` is the member who
asked, this member or another), or a session of the company that the layout does not have. The member removes only
these. The sessions of the starting set are pinned: the company keeps them on each bento of the layout, a member
moves them, and nobody removes one from the bento of a member (the owner, 2026-12-16: "cannot delete these at least,
can move"). The company changes the starting set with its layouts (`coconuts company settings`). A file of before
that rule, or one that an agent wrote, can name `removed`: nothing reads it. Each entry of `widgets` has `pinned`, so
an app offers no remove for a pinned session. `order` is the order of the member: a
session that it does not name keeps its place after the others. `asked` are the conversations that the member
started with a question, also after one left the bento, so that its turns keep the rule of the display. The company
knows each bento: `coconuts member prefs` and the prefs of a phone have `bento` for each member, and a look into the
widgets of a member has the list.

A session that a member asked for, as one entry of `widgets` (widgets.py):

    {"id": "ask:<conversation>", "kind": "asked", "title", "size", "state", "as_of", "asked_at", "layout": true, "page": "<key>" or null, "picture": false, "display": {"accent", "tiles"} or null,
     "pinned": false, "by": {"member", "name"}, "line": "...", "cost": {...} or null,
     "open": {"kind": "chat", "chat": "<agent>", "thread": "<conversation>"}}

- `state` is `working` while a turn of the conversation waits or runs; `failed`, with `reason`, a line for a person,
  when the last turn ended with a notice of the service (team_turns.UNAVAILABLE, UNFINISHED, OUTDATED) or with no word
  of the agent; else `ready`. A session that is ready has its page when the agent saved it (`page`, and `display`
  with the tiles of a board, or `picture` true for a page with none), and always `line`, the first line of the last
  message of the agent, so an answer in words is an answer too.
- `title` is the title of the conversation, which starts as the question, until the page names the session.
- `cost` is what the session cost (usage.chat_costs: `cost_usd`, `cost_known`, `cost_estimated`, `tokens`, and
  `turns`, a count), because money is in view. Null while the company has `chat_costs` off.
- `by` names the member who asked. A session is one session on each bento that has it.

Only the member who asked reads the chat of such a session: it is a private chat of that member (VISION.md, 5). Each
other reader (another member who has the session on the bento, a member who looks in, a tool of this Mac) gets what it shows, its state
and its cost, because the page is for the people of the company, and no word of the chat: no `line`, no `reason`,
`open` is `{"kind": "none"}`, and the title is the title of the page, or "A question" while there is none.

The company turns the own bentos off with the switch `own_bento` (space_settings.py). Off, each member has the
starting set of the layout, nobody asks, adds, moves or removes, and the files stay.

Routes of the phone of a member of the company, each for the own bento of that member:
- `POST /v1/team/rooms/<company>/widgets` with `{"text", "agent"}`: ask. `agent` is the ID of an agent of the company
  and can be left out while one agent answers there. The answer is `{"room", "widget"}` at once, with the state
  `working`. An `Idempotency-Key` makes a repeat find the first ask.
- `POST /v1/team/rooms/<company>/widgets` with `{"add": "<session ID>"}`: add a session to the own bento: a session
  of the company, or a session of a question that is on the bento of a member whom this
  member looks at (a started view, which is one line of the log, view_as.py). The session is then on both bentos.
- `PUT /v1/team/rooms/<company>/widgets` with `{"order": ["<session ID>", ...]}`: the order.
- `DELETE /v1/team/rooms/<company>/widgets/<session ID>`: remove a session that the member added from the own
  bento. A pinned session answers 403 and says why. The session stays: its
  chat, its page, and its place on the bento of each other member.

Routes of a tool of this Mac (`coconuts member widgets add|order|remove`): the same add, order and remove with
`member` in the body, for a session of a question from the bento of any member. The tool removes no pinned
session either: the company changes what it gives with its layouts. The company sets what its people see, so the operator can arrange a bento. No tool asks: an
ask is a message of the member, and no command writes a message in the name of a member.
"""
from __future__ import annotations

import json

from .agent_chats import chat_title
from .service_base import ServiceError, digest, instant
from .member_prefs import OTHER_SPACE
from .team_pages import team_id
from .team_store import APP_PAGES, entry_id

FILE = 'bento.json'
FEATURE = 'own_bento'
PREFIX = 'widget-'
KEY_HEX = 16
MOST = 20
ORDER = 60
ASKED = 100
LINE = 200
FIXED = ('sessions', 'top-priority')
OFF = 'This company turned off the own bentos of its members.'
FULL = f'This bento has {MOST} sessions that the member added. Remove one first.'
NO_SESSION = 'This bento has no such session.'
PINNED = 'The company keeps this one on every bento. You can move it.'
NOT_SEEN = 'Look at the bento of a member who has this session first.'
NO_AGENT = 'Name the agent to ask: more than one agent answers in this company.'
NO_ANSWER = 'The agent did not answer. Write in the chat of this session to ask again.'
QUESTION = 'A question'
# The rule of a turn in a conversation that a question started, after the rules of the direct chat.
RULES_SESSION = (
    'This conversation shows as a widget on the screen of {name}: a tile that shows your answer. Answer with a '
    'display, not with a long message. Save the answer as the page with the key `{key}`, for the people of the '
    'company, with a short title that names what it shows: `coconuts page save --home {home} --key {key} --title '
    '"<title>" --audience people --format html --file <file>`. A board (references/board-page.md of the skill '
    'coconut) shows best in a tile. Save the page with the same key again whenever the answer changes, also when '
    'nobody asked. Other members of the company can look at the tile, so put nothing in it that only {name} may '
    'know. Then say in one or two lines what it shows.')


def session_key(thread: str) -> str:
    """The key of the page that a session of a question shows."""
    return PREFIX + thread[:KEY_HEX]


def _ident(value) -> bool:
    """True for the ID of a session: `sessions`, `top-priority`, `page:<key>` or `ask:<conversation>`."""
    if not isinstance(value, str):
        return False
    kind, _, rest = value.partition(':')
    return value in FIXED or (kind == 'ask' and bool(entry_id(rest))) or (kind == 'page' and 0 < len(rest) <= 64)


def kept(value) -> dict:
    """The bento of a file, as far as it is valid: an agent can write the folder of a member."""
    value = value if isinstance(value, dict) else {}
    added, seen = [], set()
    for item in value.get('added') if isinstance(value.get('added'), list) else []:
        ident = item.get('id') if isinstance(item, dict) else None
        if not _ident(ident) or ident in FIXED or ident in seen or not isinstance(item.get('room'), str):
            continue
        if ident.startswith('ask:'):
            if not entry_id(item.get('agent')) or not isinstance(item.get('member'), str) \
                    or not isinstance(item.get('asked_at'), str):
                continue
            item = {'id': ident, 'room': item['room'], 'agent': item['agent'], 'member': item['member'],
                    'asked_at': item['asked_at']}
        else:
            item = {'id': ident, 'room': item['room']}
        seen.add(ident)
        added.append(item)
    listed = lambda name, most, valid: list(dict.fromkeys(  # noqa: E731
        item for item in (value.get(name) if isinstance(value.get(name), list) else []) if valid(item)))[:most]
    return {'added': added[:MOST], 'order': listed('order', ORDER, _ident),
            'asked': listed('asked', ASKED, lambda item: bool(entry_id(item)))[-ASKED:]}


class Bento:
    """The bento of each member. Service mixes this class in before Widgets."""

    def _bento_read(self, member: str) -> dict:
        from .arrangement import read
        path = self.root / 'members' / member / FILE
        if any(folder.is_symlink() for folder in self._phone_member_folders(path)):
            return kept(None)
        return kept(read(path)['arrangement'])

    def bento_of(self, space: str, member: str) -> dict:
        """What the member changed of the starting set, in this company. Nothing while the company has the switch
        off, so each member has the starting set."""
        if not self.team_phones or not self.space_feature(space, FEATURE):
            return kept(None)
        own = self._bento_read(member)
        return dict(own, added=[item for item in own['added'] if item['room'] == space])

    def _bento_change(self, space: str, member: str, change) -> dict:
        """Write the bento that `change` makes of the file of the member, under the service lock. `change` gets the
        bento and returns it, or raises."""
        if not self.space_feature(space, FEATURE):
            raise ServiceError(403, OFF)
        with self.lock:
            own = change(self._bento_read(member))
            text = json.dumps(kept(own), indent=2, ensure_ascii=False) + '\n'
            self._phone_member_write(self.root / 'members' / member / FILE, text.encode())
        self._phones_tell(member)
        return own

    def _bento_start(self, space: str, member: str) -> list[str]:
        """The IDs of the starting set of the member: the two of each member, then the pages of the layout."""
        prefs = self.member_prefs(space, member)['layout']
        layouts = self.space_layouts(space)['layouts']
        layout = next((item for item in layouts if item['id'] == prefs['id']), layouts[0])
        return [*FIXED, *dict.fromkeys(f'page:{tab["key"]}' for tab in layout['tabs']
                                       if tab.get('kind') == 'page' and isinstance(tab.get('key'), str))]

    def bento_arrange(self, space: str, member: str, start: list[dict], others: list[dict], own: bool) -> list[dict]:
        """The list of widgets.py for a member: the sessions on the bento (`layout` true) in the order of the member,
        then each other session of the company (`layout` false), which the member can add. `start` are the entries
        of the starting set and `others` those of the other pages. `own` is false for another reader."""
        bento = self.bento_of(space, member)
        pages = {entry['id']: entry for entry in others}
        on = [dict(entry, pinned=True) for entry in start]
        for item in bento['added']:
            if item['id'].startswith('ask:'):
                on.append(dict(self._bento_asked(space, item, own and item['member'] == member), pinned=False))
            elif item['id'] in pages:
                on.append(dict(pages.pop(item['id']), pinned=False))
        place = {ident: number for number, ident in reversed(list(enumerate(bento['order'])))}
        on.sort(key=lambda entry: place.get(entry['id'], len(place)))
        return [dict(entry, layout=True) for entry in on] + [dict(entry, layout=False, pinned=False)
                                                             for entry in pages.values()]

    def _bento_asked(self, space: str, item: dict, reads: bool) -> dict:
        """A session of a question as a read has it. `reads` is true only for the member who asked: each other reader
        gets no word of the chat."""
        from .team_phones import IN_THREAD
        from .team_turns import OUTDATED, UNAVAILABLE, UNFINISHED, chat_id
        from .usage import chat_costs, runs_of_chat
        from .widgets import display_of
        thread, share, member = item['id'][4:], item['agent'], item['member']
        with self.lock:
            working = self._phone_typing(space, member, share, thread) is not None
            rows = self._phone_rows(space, member, share, IN_THREAD, (thread,), 1)
            replies = self._phone_rows(space, member, share, f'AND d.writer!=? {IN_THREAD}', (member, thread), 400)
            bot = next((bot for bot, entry in self.team_store.shares(space).items() if entry == share), None)
            runs = runs_of_chat(self.db, chat_id(space, bot, member, thread)) if bot else []
            title = self.db.execute('''SELECT title FROM team_direct_threads WHERE room=? AND member=? AND bot=? AND
                thread=?''', (space, member, share, thread)).fetchone()
            name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (space, member)).fetchone()
        last, said = rows[0] if rows else None, replies[0] if replies else None
        key = session_key(thread)
        found = self._phone_find(space, member, key) if bot and name else None
        if found is not None and found[0].get('bot_id') != team_id(space, share):
            found = None  # A page of another agent with this key is not what this session shows.
        reason = None
        if working:
            state = 'working'
        elif said is None or last is None or last['writer'] == member:
            state, reason = 'failed', NO_ANSWER
        elif said['text'].startswith((UNAVAILABLE, UNFINISHED, OUTDATED)):
            state, reason = 'failed', said['text']
        else:
            state = 'ready'
        display = display_of(found[1]) if found else None
        first = display['tiles'][0] if display and display['tiles'] else None
        costs = None
        if self.space_feature(space, 'chat_costs'):
            moments = [(row['entry'], moment.timestamp()) for row in replies for moment in [instant(row['created_at'])]
                       if moment]
            spent = chat_costs(runs, moments, self.root)
            costs = {**{field: spent[field] for field in ('cost_usd', 'cost_known', 'cost_estimated', 'tokens')},
                     'turns': len(spent['turns'])}
        view = {
            'id': item['id'], 'kind': 'asked',
            'title': found[0]['title'] if found else (title and title[0]) or QUESTION if reads else QUESTION,
            'size': 'small' if found is None else 'large' if first is None or first['kind'] == 'list'
            else 'medium' if first['kind'] == 'hero' or first.get('bars') else 'small',
            'state': state,
            'as_of': found[0]['updated_at'] if found else last['created_at'] if last else item['asked_at'],
            'asked_at': item['asked_at'], 'layout': True,
            'by': {'member': member, 'name': name[0] if name else ''},
            'page': key if found else None, 'picture': bool(found) and first is None, 'display': display, 'cost': costs,
            'open': {'kind': 'chat', 'chat': team_id(space, share), 'thread': thread} if reads else {'kind': 'none'},
        }
        if reads:
            line = chat_title(said['text'])[:LINE] if said is not None and state == 'ready' else ''
            view.update(line=line, **({'reason': reason} if reason else {}))
        return view

    def _bento_agent(self, space: str, value) -> str:
        """The `bot` entry of the agent that an ask names, or of the one agent that answers in the company."""
        if value is not None:
            return self._phone_share(space, value)
        with self.lock:
            row = self.team_store.room(space)
            names = self._phone_names(row) if row else {}
            answering = [share for _, share in self.team_store.answering(space) if share in names]
        if len(answering) != 1:
            from .team_directs import BOT_SILENT
            raise ServiceError(409, NO_AGENT if answering else BOT_SILENT)
        return answering[0]

    def _bento_put(self, bento: dict, item: dict) -> dict:
        """`bento` with `item` among the added sessions, once, or 409 for a full bento."""
        if any(found['id'] == item['id'] for found in bento['added']):
            return bento
        if len(bento['added']) >= MOST:
            raise ServiceError(409, FULL)
        return dict(bento, added=bento['added'] + [item])

    def _bento_ask(self, space: str, member: str, data: dict, repeat: str) -> dict:
        if not self.space_feature(space, FEATURE):
            raise ServiceError(403, OFF)
        if not isinstance(data.get('text'), str) or not chat_title(data['text']):
            raise ServiceError(400, 'Send text, the question, and agent when more than one agent answers.')
        share = self._bento_agent(space, data.get('agent'))
        with self.lock:
            # A repeat of an ask that made its session is no new one (the entry ID of team_phones._phone_send).
            first = 'ask:' + digest(f'{space}:phone:{member}:{repeat}')[:32] if repeat else None
            added = self._bento_read(member)['added']
            if len(added) >= MOST and first not in [item['id'] for item in added]:
                raise ServiceError(409, FULL)
        # The ask is the first message of a new conversation of the chat, with its trigger (team_phones._phone_send).
        sent = self._phone_send(space, member, share, {'text': data['text'], 'thread': 'new'}, repeat)
        thread = sent['thread']
        item = {'id': f'ask:{thread}', 'room': space, 'agent': share, 'member': member,
                'asked_at': sent['message']['created_at']}
        self._bento_change(space, member, lambda bento: dict(
            self._bento_put(bento, item), asked=[*(kept for kept in bento['asked'] if kept != thread), thread][-ASKED:]))
        return {'room': space, 'widget': self._bento_asked(space, item, True)}

    def _bento_find(self, space: str, member: str, ident: str, seen: list[str] | None) -> dict | None:
        """A session of a question, to add to the bento of the member: on the bento of one of the members `seen`
        (each phone member of the company for None), or one that the member asked for. 409 when only the bento of a
        member outside `seen` has it."""
        with self.lock:
            people = [row[0] for row in self.db.execute('SELECT member FROM team_phones WHERE room=?', (space,))]
        on = {other: item for other in people for item in self.bento_of(space, other)['added'] if item['id'] == ident}
        for other in on:
            if seen is None or other in seen or other == member:
                return on[other]
        if ident[4:] in self.bento_of(space, member)['asked']:
            # A session that the member asked for and removed: the first message of its conversation has the rest.
            with self.lock:
                first = self.db.execute('SELECT bot, created_at FROM team_directs WHERE room=? AND entry=? AND '
                                        'member=? AND writer=?', (space, ident[4:], member, member)).fetchone()
            if first:
                return {'id': ident, 'room': space, 'agent': first[0], 'member': member, 'asked_at': first[1]}
        if on:
            raise ServiceError(409, NOT_SEEN)
        return None

    def bento_add(self, space: str, member: str, ident, seen: list[str] | None) -> dict:
        """Put a session on the bento of the member: a session of the company, or a session of a question that the
        bento of a member of `seen` has. A session of the starting set is there already, and the add changes
        nothing."""
        if not _ident(ident):
            raise ServiceError(400, 'Send add, the ID of a session.')
        start = self._bento_start(space, member)
        if ident in start:
            item = None
        elif ident.startswith('page:'):
            key = ident[5:]
            found = None if key.startswith(APP_PAGES) else self._phone_find(space, member, key)
            if found is None or found[0]['key'] != key:
                raise ServiceError(404, NO_SESSION)
            item = {'id': ident, 'room': space}
        else:
            item = self._bento_find(space, member, ident, seen)
            if item is None:
                raise ServiceError(404, NO_SESSION)
        self._bento_change(space, member, lambda bento: bento if item is None else self._bento_put(bento, item))
        return {'room': space, 'member': member, 'added': ident}

    def bento_remove(self, space: str, member: str, ident: str) -> dict:
        """Remove a session that the member added from the bento of the member. The session itself stays. A session
        of the starting set is pinned: 403."""
        start = self._bento_start(space, member)

        def change(bento: dict) -> dict:
            if any(item['id'] == ident and item['room'] == space for item in bento['added']):
                return dict(bento, added=[item for item in bento['added'] if item['id'] != ident],
                            order=[kept for kept in bento['order'] if kept != ident])
            raise ServiceError(*((403, PINNED) if ident in start else (404, NO_SESSION)))
        self._bento_change(space, member, change)
        return {'room': space, 'member': member, 'removed': ident}

    def bento_order(self, space: str, member: str, order) -> dict:
        if not isinstance(order, list) or len(order) > ORDER or not all(_ident(item) for item in order):
            raise ServiceError(400, f'Send order: at most {ORDER} IDs of sessions of the bento, the first first.')
        self._bento_change(space, member, lambda bento: dict(bento, order=list(dict.fromkeys(order))))
        return {'room': space, 'member': member, 'order': list(dict.fromkeys(order))}

    def bento_prefs(self, space: str, member: str) -> dict:
        """What the member changed of the starting set, for the prefs of the company: IDs, and no word of a chat."""
        bento = self.bento_of(space, member)
        return {'added': [{'id': item['id'], **({'by': item['member'], 'asked_at': item['asked_at']}
                                               if item['id'].startswith('ask:') else {})} for item in bento['added']],
                'order': bento['order']}

    def bento_rules(self, space: str, member: str, thread: str | None, name: str, home: str) -> str:
        """The rule of a turn in a conversation that a question of the member started, else nothing
        (team_turns._team_take)."""
        if not thread or not self.team_phones or thread not in self.bento_of(space, member)['asked']:
            return ''
        return '\n\n' + RULES_SESSION.format(name=name, key=session_key(thread), home=home)

    def _bento_write(self, method: str, space: str, member: str, rest: list[str], data: dict, seen) -> dict:
        """The add, the order and the remove of a bento, for the phone of its member and for a tool of this Mac."""
        if (method, rest) == ('POST', []) and set(data) == {'add'}:
            return self.bento_add(space, member, data['add'], seen)
        if (method, rest) == ('PUT', []) and set(data) == {'order'}:
            return self.bento_order(space, member, data['order'])
        if method == 'DELETE' and len(rest) == 1 and not data:
            return self.bento_remove(space, member, rest[0])
        raise ServiceError(400, 'A bento changes with POST and add, PUT and order, or DELETE and the ID of a session.')

    def _team_route(self, method: str, path: str, data: dict):
        parts = path.strip('/').split('/')[2:]
        if not self.team_phones or method == 'GET' or len(parts) not in (3, 4) or parts[0] != 'rooms' \
                or parts[2] != 'widgets':
            return super()._team_route(method, path, data)
        if not isinstance(data, dict) or 'member' not in data or 'text' in data:
            raise ServiceError(400, 'Send member: the member whose bento changes. No tool asks a question for a member.')
        data = dict(data)
        member = self._widget_member(parts[1], data.pop('member'))
        return self._bento_write(method, parts[1], member, parts[3:], data, None)

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = ''):
        parts = path.strip('/').split('/')
        if method == 'GET' or len(parts) not in (5, 6) or parts[:3] != ['v1', 'team', 'rooms'] or parts[4] != 'widgets' \
                or parts[5:] == ['picture']:
            return super().phone_request(method, path, data, place, repeat)
        # The company of the phone decides, and each write here is of the bento of the member of the phone alone.
        space, member = place
        if parts[3] != space:
            raise ServiceError(403, OTHER_SPACE)
        data = data if isinstance(data, dict) else {}
        if 'member' in data:
            raise ServiceError(400, 'A phone changes only the bento of its own member.')
        if (method, len(parts)) == ('POST', 5) and 'text' in data and set(data) <= {'text', 'agent'}:
            return self._bento_ask(space, member, data, repeat)
        # A session of a question goes on the bento from the bento of a member that this member looks at: a started
        # view, which is one line of the log (view_as.py).
        return self._bento_write(method, space, member, parts[5:], data, self._view_open_members(space, member))

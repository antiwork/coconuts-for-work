from __future__ import annotations

import json
from urllib.parse import unquote

from .agent_chats import chat_title
from .company_agents import team_id
from .service_base import ServiceError, instant, now, require_text
from .team_store import unicode_text
from .view_as import OTHER_SPACE
from .widgets import display_of

SCHEMA = '''
CREATE TABLE IF NOT EXISTS sessions (
    company TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, question TEXT NOT NULL,
    member TEXT, asked_at TEXT NOT NULL, display TEXT, shown_at TEXT, line TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (company, id));
CREATE TABLE IF NOT EXISTS bentos (
    company TEXT NOT NULL, member TEXT NOT NULL, sessions TEXT NOT NULL, PRIMARY KEY (company, member));
'''
STARTERS = {
    'Finance': ('GMV · 30 days', 'GMV · 365 days', 'Revenue', 'Net income'),
    'Product': ('Waiting on a person', 'To-dos', 'Releases'),
    'Support': ('Incoming · 7 days', 'Open', 'Unassigned', 'Closed · 24 hours'),
}
FIXED = ('sessions', 'top-priority', 'spend', *(title.lower() for title in STARTERS))
MOST = 20
FULL = f'This bento has {MOST} sessions that the member added. Remove one first.'
NO_SESSION = 'This company has no such session.'
PINNED = 'The company keeps this one on every bento. You can move it.'
NO_ANSWER = 'The agent did not answer. Ask again in this session.'


def start_sessions(db, company: str) -> None:
    at = now()
    for title, labels in STARTERS.items():
        tiles = [{'kind': 'hero' if i == 0 else 'stat', 'id': str(i + 1), 'label': label, 'value': '—'}
                 for i, label in enumerate(labels)]
        db.execute('''INSERT OR IGNORE INTO sessions (company, id, title, question, asked_at, display, shown_at)
                      VALUES (?, ?, ?, '', ?, ?, ?)''', (company, title.lower(), title, at, json.dumps({'tiles': tiles}), at))


class Bento:
    def bento_of(self, company: str, member: str) -> list[str]:
        row = self.db.execute('SELECT sessions FROM bentos WHERE company=? AND member=?', (company, member)).fetchone()
        return list(dict.fromkeys([*(json.loads(row[0]) if row else []), *FIXED]))

    def _keep_bento(self, company: str, member: str, ids: list[str]) -> None:
        if len(ids) > MOST + len(FIXED):
            raise ServiceError(409, FULL)
        self.db.execute('INSERT OR REPLACE INTO bentos VALUES (?, ?, ?)', (company, member, json.dumps(ids)))

    def _create_session(self, company: str, member: str, ident: str, question: str) -> None:
        self.db.execute('''INSERT INTO sessions (company, id, title, question, member, asked_at)
                           VALUES (?, ?, ?, ?, ?, ?)''', (company, ident, chat_title(question), question, member, now()))
        self._keep_bento(company, member, [ident, *self.bento_of(company, member)])

    def _session(self, company: str, ident: str) -> dict:
        cursor = self.db.execute('SELECT * FROM sessions WHERE company=? AND id=?', (company, ident))
        row = cursor.fetchone()
        if not row:
            raise ServiceError(404, NO_SESSION)
        return dict(zip((field[0] for field in cursor.description), row))

    def save_display(self, data: dict) -> dict:
        from .service import checked_home
        agent = self._home_agent(checked_home(data.get('home')))
        ident, title = require_text(data, 'key', 100), require_text(data, 'title', 120)
        content = data.get('content')
        if not unicode_text(ident) or not unicode_text(title):
            raise ServiceError(400, 'Send a valid session ID and title.')
        if isinstance(content, str):
            if not unicode_text(content) or not content.strip() or len(content.encode()) > 1024 * 1024:
                raise ServiceError(400, 'Give the HTML of the display, at most 1 MB.')
            display = display_of(content) or {'html': content}
        else:
            display = display_of(content)
        if not display or not (display.get('html') or display.get('tiles')):
            raise ServiceError(400, 'Give HTML or an object with tiles.')
        with self.transaction():
            rows = self.db.execute('''SELECT s.company FROM sessions s JOIN team_shares a ON a.room=s.company
                                     WHERE a.bot=? AND s.id=?''', (agent, ident)).fetchall()
            if len(rows) != 1:
                raise ServiceError(404, NO_SESSION)
            company = rows[0][0]
            at = now()
            self.db.execute('UPDATE sessions SET title=?, display=?, shown_at=? WHERE company=? AND id=?',
                            (title, json.dumps(display, allow_nan=False), at, company, ident))
        self._phones_tell(room=company)
        return {'id': ident, 'shown_at': at}

    def _bento_session(self, company: str, ident: str) -> dict:
        from .team_phones import IN_THREAD
        from .team_turns import OUTDATED, UNAVAILABLE, UNFINISHED, chat_id
        from .usage import chat_costs, runs_of_chat
        item = self._session(company, ident)
        member = item['member']
        display = json.loads(item['display']) if item['display'] else {}
        tiles = display.get('tiles', [])
        first = tiles[0] if tiles else None
        view = {'id': ident, 'title': item['title'], 'question': item['question'], 'line': item['line'],
                'kind': 'asked' if member else 'display', 'state': 'ready', 'pinned': member is None,
                'as_of': item['shown_at'] or item['asked_at'], 'shown_at': item['shown_at'], 'asked_at': item['asked_at'],
                'size': 'large' if 'html' in display or first and first['kind'] == 'list' else
                'medium' if first and (first['kind'] == 'hero' or first.get('bars')) else 'small',
                'display': display if tiles else None, 'picture': 'html' in display, 'cost': None}
        if not member:
            return view
        name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (company, member)).fetchone()
        view['by'] = {'member': member, 'name': name[0] if name else 'Former member'}
        thread = ident[4:]
        agent = self.db.execute('SELECT bot FROM team_directs WHERE room=? AND entry=?', (company, thread)).fetchone()
        if not agent:
            return dict(view, state='failed', reason=NO_ANSWER)
        share = agent[0]
        working = self._phone_typing(company, member, share, thread) is not None
        rows = self._phone_rows(company, member, share, IN_THREAD, (thread,), 1)
        replies = self._phone_rows(company, member, share, f'AND d.writer!=? {IN_THREAD}', (member, thread), 400)
        if replies and not view['shown_at']:
            view['shown_at'] = view['as_of'] = replies[0]['created_at']
        if working:
            view['state'] = 'working'
        elif not replies or not rows or rows[0]['writer'] == member:
            view.update(state='failed', reason=NO_ANSWER)
        elif replies[0]['text'].startswith((UNAVAILABLE, UNFINISHED, OUTDATED)):
            view.update(state='failed', reason=replies[0]['text'])
        else:
            view['line'] = chat_title(replies[0]['text'])
        if self.space_feature(company, 'chat_costs'):
            bot = next((bot for bot, entry in self.team_store.shares(company).items() if entry == share), None)
            runs = runs_of_chat(self.db, chat_id(company, bot, member, thread)) if bot else []
            moments = [(row['entry'], moment.timestamp()) for row in replies for moment in [instant(row['created_at'])]
                       if moment]
            spent = chat_costs(runs, moments, self.root)
            view['cost'] = {key: spent[key] for key in ('cost_usd', 'cost_known', 'cost_estimated', 'tokens')}
            view['cost']['turns'] = len(spent['turns'])
        return view

    def _bento_ask(self, company: str, member: str, data: dict, repeat: str) -> dict:
        from .team_directs import BOT_SILENT
        text = require_text(data, 'text', 16000)
        with self.lock:
            names = self._phone_names(self.team_store.room(company))
            agents = sorted((names[share], share) for _, share in self.team_store.answering(company) if share in names)
        if not agents:
            raise ServiceError(409, BOT_SILENT)
        sent = self._phone_send(company, member, agents[0][1], {'text': text, 'thread': 'new'}, repeat, session=True)
        with self.lock:
            return {'room': company, 'widget': self._bento_session(company, 'ask:' + sent['thread'])}

    def bento_rules(self, company, member, thread, name, home):
        with self.lock:
            if not thread or not self.db.execute('SELECT 1 FROM sessions WHERE company=? AND member=? AND id=?',
                                                (company, member, 'ask:' + thread)).fetchone():
                return ''
        return (f'\n\nThis session is on the screen of {name}. Use save_widget with the key `ask:{thread}` '
                'to show the answer as HTML or tiles. Then answer in one or two lines.')

    def _bento_write(self, method: str, company: str, member: str, rest: list[str], data: dict) -> dict:
        with self.transaction():
            ids = self.bento_of(company, member)
            if (method, rest) == ('POST', []) and set(data) == {'add'}:
                ident = require_text(data, 'add', 100)
                if ident not in ids:
                    self._session(company, ident)
                    ids.append(ident)
                result = {'added': ident}
            elif (method, rest) == ('PUT', []) and set(data) == {'order'}:
                order = data['order']
                if not isinstance(order, list) or len(order) > len(ids) or any(value not in ids for value in order):
                    raise ServiceError(400, 'Send the IDs of sessions on this bento in order.')
                ids = list(dict.fromkeys(order + ids))
                result = {'order': list(dict.fromkeys(order))}
            elif method == 'DELETE' and len(rest) == 1 and not data:
                ident = unquote(rest[0])
                if ident in FIXED:
                    raise ServiceError(403, PINNED)
                if ident not in ids:
                    raise ServiceError(404, NO_SESSION)
                ids.remove(ident)
                result = {'removed': ident}
            else:
                raise ServiceError(400, 'Send a session to add or remove, or the order of the bento.')
            self._keep_bento(company, member, ids)
        self._phones_tell(member)
        return {'room': company, 'member': member, **result}

    def _team_route(self, method: str, path: str, data: dict):
        parts = path.strip('/').split('/')[2:]
        if not self.team_phones or method == 'GET' or len(parts) not in (3, 4) or parts[0] != 'rooms' \
                or parts[2] != 'widgets':
            return super()._team_route(method, path, data)
        if not isinstance(data, dict) or 'member' not in data or 'text' in data:
            raise ServiceError(400, 'Send member: the member whose bento changes. No tool asks a question for a member.')
        data = dict(data)
        member = self._widget_member(parts[1], data.pop('member'))
        return self._bento_write(method, parts[1], member, parts[3:], data)

    def _session_request(self, method, company, member, ident, data, repeat):
        from .team_phones import IN_THREAD
        with self.lock:
            view = self._bento_session(company, ident)
            owner = view.get('by', {}).get('member')
            thread = ident.removeprefix('ask:')
            agent = self.db.execute('SELECT bot FROM team_directs WHERE room=? AND entry=?', (company, thread)).fetchone()
            if method == 'GET':
                history = []
                if owner and agent:
                    for row in reversed(self._phone_rows(company, owner, agent[0], IN_THREAD, (thread,), 10)):
                        if row['writer'] == owner:
                            history.append({'question': row['text'], 'answer': ''})
                        elif history:
                            history[-1]['answer'] = row['text']
                return dict(view, history=history[-5:])
            if method != 'POST' or set(data) != {'text'}:
                raise ServiceError(400, 'Give the change as text.')
            if owner != member or not agent:
                raise ServiceError(403, 'Only the member who asked can change this widget.')
        self._phone_send(company, member, agent[0], {'text': data['text'], 'thread': thread}, repeat)
        with self.lock:
            return self._bento_session(company, ident)

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = ''):
        parts = path.strip('/').split('/')
        company, member = place
        if parts[:2] == ['v1', 'sessions'] and len(parts) >= 3:
            ident = unquote(parts[2])
            if len(parts) == 3:
                return self._session_request(method, company, member, ident, data, repeat)
            if parts[3:] == ['picture'] and method == 'GET':
                return self.widget_picture(company, member, dict(data, session=ident))
        if parts[:2] == ['v1', 'bento'] and len(parts) <= 3:
            if method == 'GET' and len(parts) == 2:
                other = data.get('member') or member
                result = self.widget_glance(company, other, member if other != member else None, data.get('tz'))
                with self.lock:
                    people = [{'id': p['member'], 'name': p['name']} for p in self._team_phone_members(company)]
                    names = self._phone_names(self.team_store.room(company))
                    agent = next(({'id': share, 'name': names[share]} for _, share in self.team_store.answering(company)
                                  if share in names), None)
                return dict(result, me=next(p for p in people if p['id'] == member), agent=agent,
                            people=[p for p in people if p['id'] != member])
            rest = parts[2:]
        elif method != 'GET' and len(parts) in (5, 6) and parts[:3] == ['v1', 'team', 'rooms'] and parts[4] == 'widgets' and parts[5:] != ['picture']:
            if parts[3] != company:
                raise ServiceError(403, OTHER_SPACE)
            rest = parts[5:]
        else:
            return super().phone_request(method, path, data, place, repeat)
        if 'member' in data:
            raise ServiceError(400, 'A phone changes only the bento of its own member.')
        if method == 'POST' and not rest and set(data) == {'text'}:
            return self._bento_ask(company, member, data, repeat)
        return self._bento_write(method, company, member, rest, data)

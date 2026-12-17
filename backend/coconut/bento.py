from __future__ import annotations

import json
from urllib.parse import unquote

from .service_base import ServiceError, now, require_text
from .sessions import NO_ANSWER, NO_SESSION, SAVE_FIELDS, Sessions, freshness
from .view_as import OTHER_SPACE
from .widgets import SIZES

STARTERS = {
    'Finance': ('GMV · 30 days', 'GMV · 365 days', 'Revenue', 'Net income'),
    'Product': ('Waiting on a person', 'To-dos', 'Releases'),
    'Support': ('Incoming · 7 days', 'Open', 'Unassigned', 'Closed · 24 hours'),
    'Marketing': ('Visitors · 7 days', 'Signups', 'Emails sent', 'Posts'),
}
FIXED = ('sessions', 'top-priority', 'spend', *(title.lower() for title in STARTERS))
MOST = 20
FULL = f'This bento has {MOST} sessions that the member added. Remove one first.'
PINNED = 'The company keeps this one on every bento. You can move it.'


def start_sessions(db, company: str) -> None:
    at = now()
    for title, labels in STARTERS.items():
        tiles = [{'kind': 'hero' if i == 0 else 'stat', 'id': str(i + 1), 'label': label, 'value': '—'}
                 for i, label in enumerate(labels)]
        db.execute('''INSERT OR IGNORE INTO sessions (company, id, title, question, asked_at, display, shown_at)
                      VALUES (?, ?, ?, '', ?, ?, ?)''', (company, title.lower(), title, at, json.dumps({'tiles': tiles}), at))


class Bento(Sessions):
    def agent_member(self, data):
        with self.lock:
            _, company = self._agent_company(data)
            name = data.get('member') or json.loads(self.team_store.room(company)['profile']).get('name')
            member = self._widget_member(company, name)
            person = next(p for p in self._team_phone_members(company) if p['member'] == member)
            return dict(person, company=company)

    def agent_bento(self, data):
        with self.lock:
            _, company = self._agent_company(data)
            member = self._widget_member(company, data.get('member'))
        change = data.get('change')
        if not change:
            return self.widget_glance(company, member)
        if change == 'order':
            return self._bento_write('PUT', company, member, [], {'order': data['order']})
        key = require_text(data, 'key', 100)
        if change == 'add_widget':
            return self._bento_write('POST', company, member, [], {'add': key})
        if change == 'resize_widget':
            return self._bento_write('PUT', company, member, [key], {'size': data['size']})
        if change == 'remove_widget':
            return self._bento_write('DELETE', company, member, [key], {})
        raise ServiceError(400, 'Unknown bento change.')

    def bento_of(self, company: str, member: str) -> list[str]:
        row = self.db.execute('SELECT sessions FROM bentos WHERE company=? AND member=?', (company, member)).fetchone()
        return list(dict.fromkeys([*(json.loads(row[0]) if row else []), *FIXED]))

    def _keep_bento(self, company: str, member: str, ids: list[str]) -> None:
        if len(ids) > MOST + len(FIXED):
            raise ServiceError(409, FULL)
        self.db.execute('INSERT OR REPLACE INTO bentos VALUES (?, ?, ?)', (company, member, json.dumps(ids)))

    def _sizes(self, company, member):
        return dict(self.db.execute('SELECT session, size FROM bento_sizes WHERE company=? AND member=?', (company, member)))

    def _create_session(self, company: str, member: str, ident: str, question: str) -> None:
        title = question.splitlines()[0].strip()
        if len(title) > 72:
            title = title[:71].rstrip() + '…'
        self.db.execute('''INSERT INTO sessions (company, id, title, question, member, asked_at)
                           VALUES (?, ?, ?, ?, ?, ?)''', (company, ident, title, question, member, now()))
        self._keep_bento(company, member, [ident, *self.bento_of(company, member)])

    def _bento_session(self, company: str, ident: str) -> dict:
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
        if member:
            name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (company, member)).fetchone()
            view['by'] = {'member': member, 'name': name[0] if name else 'Former member'}
            view['repo'] = item['repo']
        active = self._working(company, ident)
        if active:
            # `waiting`: no agent has taken the request yet, so the phone says so rather than "Working".
            view.update(state='working', waiting=active[1] is None)
        elif item['reason'] or not display and not item['line']:
            view.update(state='failed', reason=item['reason'] or NO_ANSWER)
        view['cost'] = self.session_cost(company, ident)
        if item['data']:
            view['data'] = json.loads(item['data'])
        view.update(freshness(item))
        return view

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
            elif method == 'PUT' and len(rest) == 1 and set(data) == {'size'}:
                ident, size = unquote(rest[0]), data['size']
                if ident not in ids:
                    raise ServiceError(404, 'Add this widget to the bento before resizing it.')
                if not isinstance(size, str) or size not in SIZES:
                    raise ServiceError(400, 'Choose small, medium or large.')
                self.db.execute('INSERT OR REPLACE INTO bento_sizes VALUES (?, ?, ?, ?)', (company, member, ident, size))
                result = {'key': ident, 'size': size}
            elif method == 'DELETE' and len(rest) == 1 and not data:
                ident = unquote(rest[0])
                if ident in FIXED:
                    raise ServiceError(403, PINNED)
                if ident not in ids:
                    raise ServiceError(404, NO_SESSION)
                ids.remove(ident)
                self.db.execute('DELETE FROM bento_sizes WHERE company=? AND member=? AND session=?', (company, member, ident))
                result = {'removed': ident}
            else:
                raise ServiceError(400, 'Send a widget to add, resize or remove, or the order of the bento.')
            self._keep_bento(company, member, ids)
        self._widgets_changed(company, member=member)
        return {'room': company, 'member': member, **result}

    def _team_route(self, method: str, path: str, data: dict):
        parts = path.strip('/').split('/')[2:]
        if method == 'POST' and len(parts) == 4 and parts[0] == 'rooms' and parts[2] == 'widgets':
            if change := {'data': self.set_data, 'webhook': self.webhook}.get(parts[3]):
                return change(data, company=parts[1])
        if not self.team_phones or method == 'GET' or len(parts) not in (3, 4) or parts[0] != 'rooms' \
                or parts[2] != 'widgets':
            return super()._team_route(method, path, data)
        if not isinstance(data, dict) or 'member' not in data or 'text' in data:
            raise ServiceError(400, 'Send member: the member whose bento changes. No tool asks a question for a member.')
        data = dict(data)
        member = self._widget_member(parts[1], data.pop('member'))
        if method == 'POST' and len(parts) == 3 and set(data) == {'save'}:
            given = data['save']
            if not isinstance(given, dict) or set(given) - SAVE_FIELDS:
                raise ServiceError(400, 'Give the fields of save_widget without a member.')
            with self.lock:
                agent = next(iter(self._team_live_agents(parts[1]).values()), None)
                if not agent:
                    raise ServiceError(409, 'Add the agent to the company first.')
            return self.save_display(dict(given, home=agent[1]['home'], company=parts[1], member=member))
        return self._bento_write(method, parts[1], member, parts[3:], data)

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = ''):
        parts = path.strip('/').split('/')
        company, member = place
        if method == 'POST' and len(parts) == 3 and parts[:2] == ['v1', 'sessions']:
            if change := {'set_data': self.set_data, 'webhook': self.webhook, 'display': self.save_display}.get(parts[2]):
                return self._phone_replay(member, repeat, method, path, data, lambda: change(data, place))
        if parts[:2] == ['v1', 'sessions'] and len(parts) >= 3:
            ident = unquote(parts[2])
            if len(parts) == 3 and method == 'GET':
                with self.lock:
                    view = self._bento_session(company, ident)
                    return dict(view, size=self._sizes(company, member).get(ident, view['size']), history=self._history(company, ident))
            if parts[3:] == ['picture'] and method == 'GET':
                return self.widget_picture(company, member, dict(data, session=ident))
        if parts[:2] == ['v1', 'bento'] and len(parts) <= 3:
            if method == 'GET' and len(parts) == 2:
                other = self._widget_member(company, data['member']) if data.get('member') else member
                if other == member and getattr(place, 'device', None):
                    self._push_seen(place.device)
                result = self.widget_glance(company, other, member if other != member else None, data.get('tz'))
                with self.lock:
                    people = [{'id': p['member'], 'name': p['name']} for p in self._team_phone_members(company)]
                    agent = next(({'id': share, 'name': bot['name']}
                                  for share, bot in self._team_live_agents(company).values()), None)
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
        return self._bento_write(method, company, member, rest, data)

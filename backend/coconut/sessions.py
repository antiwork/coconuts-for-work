from __future__ import annotations

import json
import threading
import time
from secrets import token_hex

from . import org_repos
from .service_base import ServiceError, now, require_text, uid
from .team_phones import checked_key
from .team_store import unicode_text
from .widgets import display_of

SCHEMA = '''
CREATE TABLE IF NOT EXISTS sessions (
    company TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, question TEXT NOT NULL,
    member TEXT, asked_at TEXT NOT NULL, display TEXT, shown_at TEXT, line TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (company, id));
CREATE TABLE IF NOT EXISTS bentos (
    company TEXT NOT NULL, member TEXT NOT NULL, sessions TEXT NOT NULL, PRIMARY KEY (company, member));
CREATE TABLE IF NOT EXISTS bento_sizes (
    company TEXT NOT NULL, member TEXT NOT NULL, session TEXT NOT NULL, size TEXT NOT NULL,
    PRIMARY KEY (company, member, session));
CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY, company TEXT NOT NULL, session TEXT NOT NULL, question TEXT NOT NULL,
    repeat TEXT, started_at REAL, pending TEXT, answer TEXT, scheduled INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS one_question ON questions(company, session) WHERE answer IS NULL;
CREATE INDEX IF NOT EXISTS history ON questions(company, session);
'''
NO_SESSION = 'This company has no such session.'
NO_ANSWER = 'The agent could not finish. Ask for a change to try again.'
NO_QUESTION = 'This question is no longer waiting for an answer.'
SAVE_FIELDS = {'key', 'title', 'question', 'content', 'line', 'usage', 'refresh_minutes', 'working'}
LIMIT = 5
TIMEOUT = 30 * 60


def text(data, name, limit):
    value = require_text(data, name, limit)
    if not unicode_text(value):
        raise ServiceError(400, f'Give valid text for {name}.')
    return value


def display(data: dict) -> dict:
    content = data.get('content')
    if isinstance(content, str):
        if unicode_text(content) and content.strip() and len(content.encode()) <= 1024 * 1024:
            return {'html': content}
    elif isinstance(content, dict):
        try:
            json.dumps(content, ensure_ascii=False, allow_nan=False).encode()
        except ValueError:
            raise ServiceError(400, 'Give the tiles valid text and finite numbers.') from None
        if result := display_of(content):
            return result
    raise ServiceError(400, 'Give self-contained HTML up to 1 MB or an object with tiles.')


class Sessions:
    def _init_sessions(self):
        self.questions = threading.Condition(self.lock)
        self._draining = False
        self.db.executescript(SCHEMA)
        columns = {row[1] for row in self.db.execute('PRAGMA table_info(sessions)')}
        for field, kind in [('reason', 'TEXT'), ('refresh_minutes', 'INTEGER NOT NULL DEFAULT 0'),
                            ('next_refresh', 'REAL'), ('repo', 'TEXT')]:
            if field not in columns:
                self.db.execute(f'ALTER TABLE sessions ADD COLUMN {field} {kind}')
        self._expire_questions(time.time())

    def _session(self, company: str, ident: str) -> dict:
        cursor = self.db.execute('SELECT * FROM sessions WHERE company=? AND id=?', (company, ident))
        row = cursor.fetchone()
        if not row:
            raise ServiceError(404, NO_SESSION)
        return dict(zip((field[0] for field in cursor.description), row))

    def _history(self, company, ident):
        return [{'question': question, 'answer': answer} for question, answer in self.db.execute(
            '''SELECT question, answer FROM questions WHERE company=? AND session=? AND answer IS NOT NULL
               ORDER BY rowid''', (company, ident))]

    def _request_display(self, company, member, data, repeat, ident=None):
        question = text(data, 'text', 16000)
        repo = data.get('repo')
        checked_key(repeat)
        with self.transaction():
            if repeat:
                saved = self.db.execute('''SELECT q.session, q.question, s.repo FROM questions q JOIN sessions s
                    ON s.company=q.company AND s.id=q.session WHERE q.company=? AND s.member=? AND q.repeat=?''',
                                        (company, member, repeat)).fetchone()
                if saved:
                    same_target = saved[2] == repo if ident is None else saved[0] == ident
                    if saved[1] != question or not same_target:
                        raise ServiceError(409, 'This request ID was already used.')
                    return self._bento_session(company, saved[0])
            if not self._team_live_agents(company):
                raise ServiceError(409, 'Add the agent to the company first.')
            if ident is None:
                if repo is not None and not org_repos.allowed(repo, self.github_owner(company)):
                    raise ServiceError(400, 'Choose a GitHub repository of this company as owner/name, or none.')
                ident = 'ask:' + token_hex(16)
                self._create_session(company, member, ident, question, repo)
            elif self._session(company, ident)['member'] != member:
                raise ServiceError(403, 'Only the member who asked can change this widget.')
            if self._working(company, ident):
                raise ServiceError(409, 'The agent is still working on this widget.')
            self.db.execute('INSERT INTO questions(id, company, session, question, repeat) VALUES (?,?,?,?,?)',
                            (uid(), company, ident, question, repeat or None))
            self.questions.notify_all()
            result = self._bento_session(company, ident)
        self._phones_tell(room=company)
        return result

    def _working(self, company, ident):
        return self.db.execute('SELECT id, started_at FROM questions WHERE company=? AND session=? AND answer IS NULL',
                               (company, ident)).fetchone()

    def _agent_company(self, data):
        from .service import checked_home
        agent = self._home_agent(checked_home(data.get('home')))
        wanted = data.get('company')
        choices = [row for row in self.team_store.rooms() if row['state'] == 'active'
                   and (wanted is None or wanted in (row['room'], row['name']))
                   and agent in self._team_live_agents(row['room'])]
        if len(choices) != 1:
            raise ServiceError(409, 'Name one company that has this agent.')
        return agent, choices[0]['room']

    def agent_spend(self, data):
        with self.lock:
            _, company = self._agent_company(data)
        return self._phone_spend(company, None, {'range': data.get('range', 'week')})

    def _waiting(self, company):
        row = self.db.execute('''SELECT id, session, question FROM questions
            WHERE company=? AND answer IS NULL AND started_at IS NULL ORDER BY rowid LIMIT 1''',
                              (company,)).fetchone()
        if row:
            return row, None
        due = self.db.execute('''SELECT id, question, title FROM sessions s WHERE company=?
            AND next_refresh<=? AND NOT EXISTS (SELECT 1 FROM questions WHERE company=s.company
            AND session=s.id AND answer IS NULL) AND (member IS NULL OR EXISTS
            (SELECT 1 FROM bentos b, json_each(b.sessions) j WHERE b.company=s.company AND j.value=s.id))
            ORDER BY next_refresh LIMIT 1''', (company, time.time())).fetchone()
        return None, due

    def waiting(self, companies):
        with self.lock:
            return any(any(self._waiting(company['room'])) for company in companies if company['state'] == 'active')

    def next_question(self, data):
        wait = data.get('wait', 25)
        if isinstance(wait, bool) or not isinstance(wait, (int, float)) or not 0 <= wait <= 25:
            raise ServiceError(400, 'Wait from 0 to 25 seconds.')
        deadline = time.monotonic() + wait
        with self.questions:
            while not self.stopping.is_set() and not self._draining:
                _, company = self._agent_company(data)
                with self.transaction():
                    row, due = self._waiting(company)
                    if row or due:
                        if data.get('peek'):
                            return {'ready': True}
                        if due:
                            row = uid(), due[0], due[1] or due[2]
                            self.db.execute('INSERT INTO questions(id,company,session,question,scheduled) VALUES (?,?,?,?,1)',
                                            (row[0], company, *row[1:]))
                        request, ident, question = row
                        self.db.execute('UPDATE questions SET started_at=? WHERE id=?', (time.time(), request))
                        item = self._session(company, ident)
                        view = self._bento_session(company, ident)
                        repo = item['repo']
                        if repo and not org_repos.allowed(repo, self.github_owner(company)):
                            repo = None
                        self._phones_tell(room=company)
                        return {'id': request, 'key': ident, 'session': item['title'], 'question': question,
                                'repository': repo,
                                'asked_by': view.get('by', {}).get('name'), 'original': item['question'],
                                'refresh': bool(due), 'refresh_minutes': item['refresh_minutes'],
                                'history': self._history(company, ident),
                                'display': json.loads(item['display']) if item['display'] else None,
                                'rules': f'Update this widget with save_widget using the key `{ident}`. '
                                         'Then call answer with the question id and a short line. '
                                         'On failure call answer with failed true and the reason.'}
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                self.questions.wait(min(left, 1))
        if self.stopping.is_set() or self._draining:
            raise ServiceError(503, 'The Mac is updating. Try again shortly.')
        return {'question': None}

    def _show(self, company, ident, fields, line):
        minutes = fields['refresh_minutes']
        self.db.execute('''UPDATE sessions SET title=?, display=?, shown_at=?, line=?, reason=NULL,
            refresh_minutes=?, next_refresh=? WHERE company=? AND id=?''',
                        (fields['title'], json.dumps(fields['display'], allow_nan=False), now(), line,
                         minutes, time.time() + minutes * 60 if minutes else None, company, ident))

    def save_display(self, data, place=None):
        with self.transaction():
            if place is None:
                agent, company = self._agent_company(data)
                member = self._widget_member(company, data['member']) if 'member' in data else None
            else:
                self._active_device(place)
                company, member = place
                if set(data) - SAVE_FIELDS:
                    raise ServiceError(400, 'Save a widget only as the paired member.')
                agent = next(iter(self._team_live_agents(company)), None)
                if not agent:
                    raise ServiceError(409, 'Add the agent to the company first.')
            if 'key' in data:
                ident = text(data, 'key', 100)
                if 'question' in data:
                    raise ServiceError(400, 'Give the original question only when making the widget.')
            else:
                if not member:
                    raise ServiceError(400, 'Name the member who is making this widget.')
                ident = 'ask:' + token_hex(16)
                title = text(data, 'title', 120)
                question = text(data, 'question', 16000) if 'question' in data else title
                self._create_session(company, member, ident, question)
            item = self._session(company, ident)
            if member is not None and item['member'] != member:
                raise ServiceError(403, 'Only the member who made this widget can refresh it.')
            state = self._save(company, ident, agent, item, data)
            shown = self._session(company, ident)['shown_at']
            cost = self.session_cost(company, ident)
        self._phones_tell(room=company)
        return {'id': ident, 'key': ident, 'member': item['member'], 'shown_at': shown, 'state': state, 'cost': cost}

    def _save(self, company, ident, agent, item, data):
        minutes = data.get('refresh_minutes', item['refresh_minutes'])
        if type(minutes) is not int or not 0 <= minutes <= 525600:
            raise ServiceError(400, 'Give refresh_minutes from 1 to 525600, or 0 to stop.')
        title = text(data, 'title', 120) if 'title' in data else item['title']
        active = self._working(company, ident)
        working = data.get('working', False)
        if type(working) is not bool:
            raise ServiceError(400, 'Give working as true or false.')
        if working:
            if active or data.keys() & {'content', 'line', 'usage', 'refresh_minutes', 'id'}:
                raise ServiceError(409, 'Start once with a title or key. Send content when ready.')
            self.db.execute('UPDATE sessions SET title=? WHERE company=? AND id=?', (title, company, ident))
            self.db.execute('INSERT INTO questions(id, company, session, question, started_at) VALUES (?,?,?,?,?)',
                            ('making:' + uid(), company, ident, item['question'], time.time()))
            return 'working'
        if active and active[0].startswith('making:') and 'content' in data:
            self.db.execute('DELETE FROM questions WHERE id=?', (active[0],))
            active = None
        if active or 'id' in data:
            if not active or not active[1] or data.get('id') != active[0]:
                raise ServiceError(409, NO_QUESTION)
            if 'usage' in data or 'line' in data:
                raise ServiceError(400, 'Give the line and usage to answer for this refresh.')
            fields = {'title': title, 'display': display(data), 'refresh_minutes': minutes}
            self.db.execute('UPDATE questions SET pending=? WHERE id=?', (json.dumps(fields, allow_nan=False), active[0]))
            return 'working'
        line = item['line'] if 'line' not in data else '' if data['line'] == '' else text(data, 'line', 500)
        if 'content' in data:
            self._show(company, ident, {'title': title, 'display': display(data), 'refresh_minutes': minutes}, line)
        else:
            if not item['display'] or not data.keys() & {'title', 'line', 'refresh_minutes'}:
                raise ServiceError(400, 'Give content for a new widget or the fields to change with a key.')
            due = item['next_refresh']
            if 'refresh_minutes' in data:
                due = time.time() + minutes * 60 if minutes else None
            self.db.execute('''UPDATE sessions SET title=?, line=?, refresh_minutes=?, next_refresh=?
                WHERE company=? AND id=?''', (title, line, minutes, due, company, ident))
        if 'content' in data or 'usage' in data:
            self.record_session_usage(agent, company, ident, uid(), time.time(), item['member'], data.get('usage'))
        return 'ready' if 'content' in data or not item['reason'] else 'failed'

    def answer_question(self, data):
        request, line = text(data, 'id', 100), text(data, 'text', 500)
        failed = data.get('failed', False)
        if not isinstance(failed, bool):
            raise ServiceError(400, 'Give failed as true or false.')
        with self.transaction():
            agent, company = self._agent_company(data)
            row = self.db.execute('''SELECT session, started_at, pending, scheduled FROM questions
                WHERE company=? AND id=? AND answer IS NULL AND started_at IS NOT NULL''', (company, request)).fetchone()
            if not row:
                raise ServiceError(409, NO_QUESTION)
            ident, started, pending, scheduled = row
            member = self._session(company, ident)['member']
            if failed:
                self._failed(company, ident, line)
            elif pending is None:
                raise ServiceError(409, 'Save the widget before answering.')
            else:
                self._show(company, ident, json.loads(pending), line)
            self.record_session_usage(agent, company, ident, request, started, member, data.get('usage'))
            self._finish(company, ident, request, line)
        self._phones_tell(room=company)
        if member and not scheduled:
            self._notify_session(company, member, ident, request)
        return {'answered': True}

    def _failed(self, company, ident, reason):
        self.db.execute('''UPDATE sessions SET reason=?, next_refresh=CASE WHEN refresh_minutes>0
            THEN ? + refresh_minutes*60 END WHERE company=? AND id=?''', (reason, time.time(), company, ident))

    def _finish(self, company, ident, request, line):
        self.db.execute('UPDATE questions SET answer=?, pending=NULL WHERE id=?', (line, request))
        self.db.execute('''DELETE FROM questions WHERE company=? AND session=? AND (scheduled OR rowid NOT IN
            (SELECT rowid FROM questions WHERE company=? AND session=? AND scheduled=0 ORDER BY rowid DESC LIMIT ?))''',
                        (company, ident, company, ident, LIMIT))

    def _expire_questions(self, before):
        with self.lock:
            rows = self.db.execute('''SELECT company, session, id FROM questions WHERE answer IS NULL AND started_at<=?''',
                                   (before,)).fetchall()
            if rows:
                with self.transaction():
                    for company, ident, request in rows:
                        self._failed(company, ident, NO_ANSWER)
                        self._finish(company, ident, request, NO_ANSWER)
                for company, _, _ in rows:
                    self._phones_tell(room=company)

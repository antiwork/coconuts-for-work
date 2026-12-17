from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import threading
import time
from secrets import token_hex

from . import org_repos
from .service_base import ServiceError, instant, now, require_text, uid
from .team_store import unicode_text
from .widgets import display_of
from .widget_data import SLOT, fill, webhook_base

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
NO_ANSWER = 'The agent could not finish. Try again in Claude Code or Codex.'
NO_QUESTION = 'This widget has no matching refresh in progress.'
SAVE_FIELDS = {'key', 'data', 'title', 'question', 'content', 'line', 'usage', 'refresh_minutes', 'data_minutes', 'working'}
TIMEOUT = 30 * 60


def text(data, name, limit):
    value = require_text(data, name, limit)
    if not unicode_text(value):
        raise ServiceError(400, f'Give valid text for {name}.')
    return value


def display(content) -> dict:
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


def prepared(data):
    content = data.get('content')
    try:
        template = json.dumps(content, allow_nan=False)
    except (ValueError, RecursionError):
        raise ServiceError(400, 'Give a valid display with finite numbers.') from None
    if 'data' not in data and not SLOT.search(template):
        return {'display': display(content)}
    filled, encoded = fill(content, data.get('data', {}))
    return {'display': display(filled), 'template': template, 'data': encoded}


def freshness(item):
    minutes, expected = item['refresh_minutes'], item['data_minutes']
    mode = 'ai' if minutes else 'data' if item['template'] else 'manual'
    due = item['next_refresh']
    if expected and (shown := instant(item['shown_at'])):
        due = shown.timestamp() + expected * 60
    return dict(refresh=mode, refresh_minutes=minutes, data_minutes=expected,
                due_at=datetime.fromtimestamp(due, timezone.utc).isoformat() if due is not None else None,
                overdue=due is not None and (due <= time.time() or bool(item['reason'])),
                **({'update_cost_usd': 0} if mode == 'data' else {}))


class Sessions:
    def _init_sessions(self):
        self.questions = threading.Condition(self.lock)
        self._draining = False
        self.db.executescript(SCHEMA)
        columns = {row[1] for row in self.db.execute('PRAGMA table_info(sessions)')}
        for field, kind in [('reason', 'TEXT'), ('refresh_minutes', 'INTEGER NOT NULL DEFAULT 0'),
                            ('data_minutes', 'INTEGER NOT NULL DEFAULT 0'),
                            ('next_refresh', 'REAL'), ('repo', 'TEXT'), ('template', 'TEXT'), ('data', 'TEXT'), ('webhook', 'TEXT')]:
            if field not in columns:
                self.db.execute(f'ALTER TABLE sessions ADD COLUMN {field} {kind}')
        self.db.execute('CREATE UNIQUE INDEX IF NOT EXISTS one_webhook ON sessions(webhook) WHERE webhook IS NOT NULL')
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
        return self._phone_spend(company, None, {'range': data.get('range', 'week'), 'tz': data.get('tz')})

    def _waiting(self, company, scheduled=False):
        return self.db.execute('''SELECT id, question, title FROM sessions s WHERE company=? AND refresh_minutes>0
            AND (? OR (next_refresh<=? AND NOT EXISTS (SELECT 1 FROM questions WHERE company=s.company
            AND session=s.id AND answer IS NULL))) AND (member IS NULL OR EXISTS
            (SELECT 1 FROM bentos b, json_each(b.sessions) j WHERE b.company=s.company AND j.value=s.id))
            ORDER BY next_refresh LIMIT 1''', (company, scheduled, time.time())).fetchone()

    def answering(self):
        try:
            with open(self.root / 'answer.lock', 'rb') as job:
                os.lockf(job.fileno(), os.F_TEST, 0)
        except BlockingIOError:
            return True
        except OSError:
            pass
        return False

    def refresh_status(self, companies):
        active = [company['room'] for company in companies if company['state'] == 'active']
        with self.lock:
            return dict(waiting=any(self._waiting(c) for c in active), answering=self.answering(),
                        scheduled=any(self._waiting(c, scheduled=True) for c in active))

    def next_question(self, data):
        wait = data.get('wait', 25)
        if isinstance(wait, bool) or not isinstance(wait, (int, float)) or not 0 <= wait <= 25:
            raise ServiceError(400, 'Wait from 0 to 25 seconds.')
        deadline = time.monotonic() + wait
        with self.questions:
            while not self.stopping.is_set() and not self._draining:
                _, company = self._agent_company(data)
                with self.transaction():
                    due = self._waiting(company)
                    if due:
                        if data.get('peek'):
                            return {'ready': True}
                        request, ident, question = uid(), due[0], due[1] or due[2]
                        self.db.execute('''INSERT INTO questions(id,company,session,question,scheduled,started_at)
                                         VALUES (?,?,?,?,1,?)''', (request, company, ident, question, time.time()))
                        item = self._session(company, ident)
                        view = self._bento_session(company, ident)
                        repo = item['repo']
                        if repo and not org_repos.of_owner(repo, self.github_owner(company)):
                            repo = None
                        self._phones_tell(room=company)
                        return {'id': request, 'key': ident, 'session': item['title'], 'question': question,
                                'repository': repo,
                                'asked_by': view.get('by', {}).get('name'), 'original': item['question'],
                                'refresh': True, 'refresh_minutes': item['refresh_minutes'],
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
            refresh_minutes=?, next_refresh=?, data_minutes=?, template=?, data=?, webhook=CASE WHEN ? THEN webhook END
            WHERE company=? AND id=?''',
                        (fields['title'], json.dumps(fields['display'], allow_nan=False), now(), line,
                         minutes, time.time() + minutes * 60 if minutes else None, fields.get('data_minutes', 0),
                         fields.get('template'), fields.get('data'), 'template' in fields, company, ident))

    def _editable_widget(self, data, place, company, fields):
        if place is None and company is None:
            _, company = self._agent_company(data)
            member = self._widget_member(company, data.get('member'))
            fields = fields | {'home', 'member', 'company'}
        elif place is not None:
            self._active_device(place)
            company, member = place
        else:
            member = None
            if not (row := self.team_store.room(company)) or row['state'] != 'active':
                raise ServiceError(404, NO_SESSION)
        if data.keys() - {'key'} - fields:
            raise ServiceError(400, 'Give only the requested fields for this widget.')
        item = self._session(company, text(data, 'key', 100))
        if member is not None and item['member'] != member:
            raise ServiceError(403, 'Only the member who made this widget can refresh it.')
        return item

    def _set_data(self, item, data):
        company, ident = item['company'], item['id']
        if not item['template']:
            raise ServiceError(400, 'Save a display with {{name}} and initial data first.')
        if self._working(company, ident):
            raise ServiceError(409, 'This widget is being edited. Try again when it is ready.')
        content, encoded = fill(json.loads(item['template']), data)
        shown = now()
        self.db.execute("""UPDATE sessions SET display=?, data=?, shown_at=?, reason=NULL
                          WHERE company=? AND id=?""", (json.dumps(display(content)), encoded, shown, company, ident))
        return {'key': ident, 'shown_at': shown, 'cost_usd': 0, 'message': 'Data updated for free. No AI used.'}

    def set_data(self, data, place=None, company=None):
        with self.transaction():
            item = self._editable_widget(data, place, company, {'data'})
            result = self._set_data(item, data.get('data'))
        self._widgets_changed(item['company'], session=item['id'])
        return result

    def webhook(self, data, place=None, company=None):
        rotate, off = data.get('rotate', False), data.get('off', False)
        if type(rotate) is not bool or type(off) is not bool or rotate and off:
            raise ServiceError(400, 'Choose rotate or off, each true or false.')
        with self.transaction():
            item = self._editable_widget(data, place, company, {'rotate', 'off'})
            if not off and not item['template']:
                raise ServiceError(400, 'Save a display with {{name}} and initial data first.')
            secret = None if off else token_hex(32) if rotate or not item['webhook'] else item['webhook']
            url = f'{webhook_base(self.root)}/{secret}' if secret else None
            self.db.execute('UPDATE sessions SET webhook=? WHERE company=? AND id=?', (secret, item['company'], item['id']))
        return {'key': item['id'], 'url': url}

    def post_data(self, secret, values):
        with self.transaction():
            row = self.db.execute('''SELECT company, id FROM sessions WHERE webhook=? AND (member IS NULL OR EXISTS
                (SELECT 1 FROM team_phones WHERE room=sessions.company AND member=sessions.member))''', (secret,)).fetchone()
            if not row or not (room := self.team_store.room(row[0])) or room['state'] != 'active':
                raise ServiceError(404, 'This webhook is not active.')
            result = self._set_data(self._session(*row), values)
        self._widgets_changed(row[0], session=row[1])
        del result['key']
        return result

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
            saved = self._session(company, ident)
            cost = self.session_cost(company, ident)
        if state == 'working':
            self._phones_tell(room=company)
        else:
            self._widgets_changed(company, session=ident)
        result = dict(id=ident, key=ident, member=item['member'], shown_at=saved['shown_at'], state=state, cost=cost,
                      **freshness(saved))
        if saved['refresh_minutes'] and not self.answering():
            result['warning'] = 'Scheduled AI refreshes are off. On the company’s Mac, run coconuts agent on. Each refresh can cost money.'
        return result

    def _save(self, company, ident, agent, item, data):
        bound = 'data' in data if 'content' in data else bool(item['template'])
        minutes = data.get('refresh_minutes', 0 if bound and not item['template'] else item['refresh_minutes'])
        expected = data.get('data_minutes', item['data_minutes'] if bound and not minutes else 0)
        for name, value in [('refresh_minutes', minutes), ('data_minutes', expected)]:
            if type(value) is not int or not 0 <= value <= 525600:
                raise ServiceError(400, f'Give {name} from 1 to 525600, or 0 to stop.')
        if expected and (not bound or minutes):
            raise ServiceError(400, 'Use data_minutes with named values and no AI schedule.')
        title = text(data, 'title', 120) if 'title' in data else item['title']
        active = self._working(company, ident)
        working = data.get('working', False)
        if type(working) is not bool:
            raise ServiceError(400, 'Give working as true or false.')
        if 'data' in data and 'content' not in data:
            raise ServiceError(400, 'Use set_data to update values without changing the display.')
        if working:
            if active or data.keys() & {'content', 'line', 'usage', 'refresh_minutes', 'data_minutes', 'id'}:
                raise ServiceError(409, 'Start once with a title or key. Send content when ready.')
            self.db.execute('UPDATE sessions SET title=? WHERE company=? AND id=?', (title, company, ident))
            self.db.execute('INSERT INTO questions(id, company, session, question, started_at) VALUES (?,?,?,?,?)',
                            ('making:' + uid(), company, ident, item['question'], time.time()))
            return 'working'
        if active and active[0].startswith('making:') and 'content' in data:
            self.db.execute('DELETE FROM questions WHERE id=?', (active[0],))
            active = None
        fields = {'title': title, 'refresh_minutes': minutes, 'data_minutes': expected}
        if active or 'id' in data:
            if not active or not active[1] or data.get('id') != active[0]:
                raise ServiceError(409, NO_QUESTION)
            if 'usage' in data or 'line' in data:
                raise ServiceError(400, 'Give the line and usage to answer for this refresh.')
            fields.update(prepared(data))
            self.db.execute('UPDATE questions SET pending=? WHERE id=?', (json.dumps(fields, allow_nan=False), active[0]))
            return 'working'
        line = item['line'] if 'line' not in data else '' if data['line'] == '' else text(data, 'line', 500)
        if 'content' in data:
            self._show(company, ident, {**fields, **prepared(data)}, line)
        else:
            if not item['display'] or not data.keys() & {'title', 'line', 'refresh_minutes', 'data_minutes'}:
                raise ServiceError(400, 'Give content for a new widget or the fields to change with a key.')
            due = item['next_refresh']
            if 'refresh_minutes' in data:
                due = time.time() + minutes * 60 if minutes else None
            self.db.execute('''UPDATE sessions SET title=?, line=?, refresh_minutes=?, next_refresh=?, data_minutes=?
                             WHERE company=? AND id=?''', (title, line, minutes, due, expected, company, ident))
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
            row = self.db.execute('''SELECT session, started_at, pending FROM questions
                WHERE company=? AND id=? AND scheduled=1 AND answer IS NULL AND started_at IS NOT NULL''', (company, request)).fetchone()
            if not row:
                raise ServiceError(409, NO_QUESTION)
            ident, started, pending = row
            member = self._session(company, ident)['member']
            if failed:
                self._failed(company, ident, line)
            elif pending is None:
                raise ServiceError(409, 'Save the widget before answering.')
            else:
                self._show(company, ident, json.loads(pending), line)
            self.record_session_usage(agent, company, ident, request, started, member, data.get('usage'))
            cost = self.session_cost(company, ident, request)
            self.db.execute('DELETE FROM questions WHERE id=?', (request,))
        self._widgets_changed(company, session=ident)
        return {'answered': True, 'cost': cost}

    def _failed(self, company, ident, reason):
        self.db.execute('''UPDATE sessions SET reason=?, next_refresh=CASE WHEN refresh_minutes>0
            THEN ? + refresh_minutes*60 END WHERE company=? AND id=?''', (reason, time.time(), company, ident))

    def _expire_questions(self, before):
        with self.lock:
            rows = self.db.execute('''SELECT company, session, id, scheduled FROM questions
                                   WHERE answer IS NULL AND (started_at IS NULL OR started_at<=?)''',
                                   (before,)).fetchall()
            if rows:
                with self.transaction():
                    for company, ident, request, scheduled in rows:
                        self._failed(company, ident, NO_ANSWER)
                        if scheduled or request.startswith('making:'):
                            self.db.execute('DELETE FROM questions WHERE id=?', (request,))
                        else:
                            self.db.execute('UPDATE questions SET answer=?, pending=NULL WHERE id=?', (NO_ANSWER, request))
                for company, ident, _, _ in rows:
                    self._widgets_changed(company, session=ident)

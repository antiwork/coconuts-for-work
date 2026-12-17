from __future__ import annotations

from datetime import date, datetime, timedelta
import json
import logging
import os
from pathlib import Path
from stat import S_ISREG
import time
import unicodedata
from urllib.parse import unquote

from .service_base import ServiceError
from .team_store import unicode_text

MODEL_CALLS = ('decide', 'title')

TOKEN_FIELDS = ('input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens')
TURN_USAGE = '''
CREATE TABLE IF NOT EXISTS turn_usage (turn_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    harness TEXT NOT NULL, model TEXT NOT NULL, provider TEXT NOT NULL, input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL,
    reasoning_tokens INTEGER NOT NULL, cost_usd REAL, started_at REAL NOT NULL, ended_at REAL NOT NULL, session TEXT,
    totals TEXT, starter TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS usage_by_session ON turn_usage (chat_id);
CREATE INDEX IF NOT EXISTS turn_usage_bot ON turn_usage (bot_id, started_at);
CREATE INDEX IF NOT EXISTS turn_usage_session ON turn_usage (harness, session) WHERE totals IS NOT NULL;
'''
LOG = logging.getLogger(__name__)
PRICES = Path(__file__).with_name('prices.json')
PRICE_NAMES = dict(input_tokens='input', output_tokens='output', cache_read_tokens='cache_read',
                   cache_write_tokens='cache_write')
_PRICES: dict = {}


def _rate(value) -> float:
    """A price of a million tokens: a number from 0 to 1,000,000. Anything else makes the file invalid."""
    rate = float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None
    if rate is None or not 0 <= rate <= 1_000_000:
        raise ValueError(f'Not a price: {value!r}')
    return rate


def _price_file(path: Path) -> dict:
    """The prices of each (model, provider) of a price file, read once for each change of the file. A missing file, a
    placeholder file and a file that cannot be read (a link, a special file, more than 1 MiB, a bad price) have no
    prices."""
    try:
        stat = path.stat(follow_symlinks=False)
    except OSError:
        return {}
    key, hit = (stat.st_ino, stat.st_mtime_ns, stat.st_size), _PRICES.get(path)
    if hit and hit[0] == key:
        return hit[1]
    try:
        if not S_ISREG(stat.st_mode) or stat.st_size > 1024 * 1024:
            raise ValueError()
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW), 'rb') as handle:
            if not S_ISREG(os.fstat(handle.fileno()).st_mode):
                raise ValueError()
            raw = handle.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise ValueError()
        data = json.loads(raw)
        prices = {} if data.get('placeholder') else {
            (str(entry['model']), str(entry['provider'])): dict(
                {field: _rate(entry[name]) for field, name in PRICE_NAMES.items()},
                reasoning_tokens=_rate(entry.get('reasoning', entry['output']))) for entry in data['models']}
    except (OSError, ValueError, OverflowError, KeyError, TypeError, AttributeError):
        LOG.warning('The price file %s cannot be read. Coconuts uses the prices of the default file.', path)
        prices = {}
    _PRICES[path] = (key, prices)
    return prices


def _prices(root) -> dict:
    """The prices of the default file, with those of the file of the data folder over them."""
    return {**_price_file(PRICES), **_price_file(Path(root) / PRICES.name)}


def _price_of(prices: dict, run: dict) -> dict | None:
    return prices.get((run['model'], run['provider'])) or prices.get((run['model'], '*'))


def named(runs: list[dict]) -> list[dict]:
    sessions: dict = {}
    for run in sorted(runs, key=lambda run: run['started_at']):
        sessions.setdefault((run.get('chat_id'), run.get('harness')), []).append(run)
    for rows in sessions.values():
        known = None
        for run in rows:
            if run['model']:
                known = run
            elif known:
                run['model'], run['provider'] = known['model'], run['provider'] or known['provider']
        after = None
        for run in reversed(rows):
            if run['model']:
                after = run
            elif after:
                run['model'], run['provider'] = after['model'], run['provider'] or after['provider']
    return runs


def priced(runs: list[dict], root) -> list[dict]:
    prices = _prices(root)
    for run in named(runs):
        price = _price_of(prices, run)
        if run['cost_usd'] is None and price and any(run[field] for field in TOKEN_FIELDS):
            run['estimated'] = True
            run['cost_usd'] = sum(run[field] * price[field] for field in TOKEN_FIELDS) / 1_000_000
    return runs


def session_costs(runs: list[dict], root) -> dict:
    costs = [run['cost_usd'] for run in priced(runs, root) if run['cost_usd'] is not None]
    return dict(cost_usd=round(sum(costs), 8), cost_known=bool(costs), cost_estimated=any(run.get('estimated') for run in runs),
                turns=len(runs), no_price_turns=len(runs) - len(costs),
                tokens=sum(run[field] for run in runs for field in TOKEN_FIELDS if field != 'reasoning_tokens'))


def _columns(db, table):
    return {row[1] for row in db.execute(f'PRAGMA table_info({table})')}


def open_turn_usage(db) -> None:
    """Make TURN_USAGE, and add `starter` to the table of an older build."""
    db.executescript(TURN_USAGE)
    if 'starter' not in _columns(db, 'turn_usage'):
        db.execute("ALTER TABLE turn_usage ADD COLUMN starter TEXT NOT NULL DEFAULT ''")


def member_names(db) -> dict:
    """The name of each member ID that the spaces of this Mac show (team_names), and of each phone member (team_phones,
    only on a Mac with the phones of the members). A member ID with two names, in two spaces, gets one of them. Two
    member IDs of one person stay two."""
    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN "
                                           "('team_names', 'team_phones')")}
    names = dict(db.execute('SELECT member, name FROM team_phones')) if 'team_phones' in tables else {}
    if 'team_names' in tables:
        names.update(db.execute("SELECT member, name FROM team_names WHERE kind='member'"))
    return names


MAX_TOKENS, MAX_COST = 10 ** 12, 1_000_000


def checked_usage(data, known: set) -> dict:
    """The token counts of a usage report from outside Coconuts, with only the fields `known`. Each name is null or
    has at most 200 characters, a cost is null or a number from 0 to MAX_COST, and a token count is a whole number
    from 0 to MAX_TOKENS. Raises ValueError with the reason."""
    if not isinstance(data, dict) or set(data) - known:
        raise ValueError('Send only ' + ', '.join(sorted(known)) + '.')
    tokens = {field: data.get(field, 0) for field in TOKEN_FIELDS}
    if any(isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_TOKENS
           for value in tokens.values()):
        raise ValueError(f'Each token count must be a whole number from 0 to {MAX_TOKENS:,}.')
    if any(data.get(name) is not None and not (unicode_text(data[name]) and len(data[name]) <= 200)
           for name in ('run', 'harness', 'model', 'provider', 'session')):
        raise ValueError('Run ID, client, model, provider and session must each be text of at most 200 characters.')
    if not isinstance(data.get('total', False), bool) or (
            data.get('total') and not data.get('session')):
        raise ValueError('total must be true or false, and total true needs a session.')
    cost = data.get('cost_usd')
    if cost is not None and (isinstance(cost, bool) or not isinstance(cost, (int, float)) or not 0 <= cost <= MAX_COST):
        raise ValueError(f'cost_usd must be a number from 0 to {MAX_COST:,}.')
    return tokens


class Usage:
    def record_session_usage(self, agent, company, ident, request, started, member, data):
        data = {} if data is None else data
        try:
            counts = checked_usage(data, {'model', 'provider', 'harness', 'cost_usd', *TOKEN_FIELDS})
        except ValueError as error:
            raise ServiceError(400, str(error)) from None
        self.db.execute('''INSERT INTO turn_usage (turn_id, bot_id, chat_id, harness, model, provider,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, cost_usd,
            started_at, ended_at, starter) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                        (request, agent, f'session:{company}:{ident}', data.get('harness') or 'mcp',
                         data.get('model') or '', data.get('provider') or '', *counts.values(), data.get('cost_usd'),
                         started, time.time(), member or 'system'))
        self.usage_wrote()

    def session_cost(self, company, ident, turn=None):
        cursor = self.db.execute('SELECT * FROM turn_usage WHERE chat_id=? AND (? IS NULL OR turn_id=?)',
                                 (f'session:{company}:{ident}', turn, turn))
        names = [column[0] for column in cursor.description]
        runs = [dict(zip(names, row)) for row in cursor]
        return session_costs(runs, self.root) if runs else None

    def usage_wrote(self) -> None:
        with self.lock:
            self._usage_writes = getattr(self, '_usage_writes', 0) + 1

    def _usage_agent(self, ref: str) -> tuple[str, str]:
        """The ID and the name of the agent that a path names: by ID, else by name, as `coconuts company` shows it (case and
        canonical form of the text do not matter). Several agents can have one name, for example a deleted one and a
        new one: the tool does not guess, it asks for the ID. An archived agent counts."""

        def same(text):
            return unicodedata.normalize('NFC', unicodedata.normalize('NFC', text).casefold())
        with self.lock:
            try:
                bot = self._get('bots', ref)
            except ServiceError:
                bot = None
            if bot and not (bot.get('_deleted') or bot.get('chat_of')):
                return bot['id'], bot['name']
            found = [(bot['id'], bot['name']) for bot in self._all('bots') if not bot.get('_deleted') and not bot.get('chat_of')
                     and same(bot['name']) == same(ref)]
        if len(found) > 1:
            raise ServiceError(409, f'More than one agent of this Mac has the name {ref}. Nothing changed. Run '
                               'coconuts usage record --agent <ID> with one of these IDs: '
                               + ', '.join(agent[0] for agent in found) + '.')
        if not found:
            raise ServiceError(404, f'No agent of this Mac has the name or ID {ref}. Run coconuts company --json (field '
                               'mac_bots) to see them.')
        return found[0]

    def agent_record_usage(self, data):
        with self.lock:
            agent, company = self._agent_company(data)
            report = {k: v for k, v in data.items() if k not in ('home', 'company', 'client')}
            return self._record_outside_run(agent, company, dict(report, harness=data.get('client')))

    def record_outside_run(self, ref: str, data) -> dict:
        with self.lock:
            bot_id, name = self._usage_agent(unquote(ref))
            wanted = data.get('company')
            choices = self.team_store.rooms_of(bot_id)
            if wanted is not None:
                choices = [key for key in choices if wanted in (key, self.team_store.room(key)['name'])]
            if len(choices) > 1 or (wanted is not None and not choices):
                raise ServiceError(409, 'Give --company with the name or ID of one company that has this agent.')
            report = {k: v for k, v in data.items() if k != 'company'}
            result = self._record_outside_run(bot_id, choices[0] if choices else '', report)
            return dict(result, agent=bot_id, name=name)

    def _record_outside_run(self, bot_id, company, data):
        try:
            tokens = checked_usage(data, {'harness', 'model', 'provider', 'run', 'session', 'total', 'started_at',
                                          'ended_at', 'cost_usd', *TOKEN_FIELDS})
        except ValueError as error:
            raise ServiceError(400, str(error)) from None
        run, harness, model = (data.get(name) for name in ('run', 'harness', 'model'))
        if not all(isinstance(value, str) and value.strip() for value in (run, harness, model)):
            raise ServiceError(400, 'Give a run ID, client and model of 1 to 200 characters each.')
        times = [data.get('started_at'), data.get('ended_at')]
        # From 2001 to a day from now: a time in milliseconds, or far ahead, would break the days of the report.
        if any(isinstance(value, bool) or not isinstance(value, (int, float))
               or not 1e9 <= value <= time.time() + 86400 for value in times) or times[1] < times[0]:
            raise ServiceError(400, 'started_at and ended_at must be Unix seconds (not milliseconds), not in the '
                               'future, and the end not before the start.')
        cost = data.get('cost_usd')
        if cost is None and not any(tokens.values()):
            raise ServiceError(400, 'Give the measured cost in dollars or the token counts of the run.')
        if cost is not None and data.get('total'):
            raise ServiceError(400, 'Give a cost only for a single run, without cumulative totals.')
        turn_id = 'outside:' + run
        place = data.get('session') if data.get('total') else run
        reference = f'work:{company}:{bot_id}:{place}'
        earlier = f'{bot_id}:work:helper-{place}'
        with self.transaction():
            counts, totals = tokens, None
            if data.get('total'):
                totals = json.dumps(tokens)
                prior = self.db.execute('''SELECT totals FROM turn_usage WHERE harness=? AND session=? AND bot_id=?
                    AND chat_id IN (?,?) AND totals IS NOT NULL''', (harness, place, bot_id, reference, earlier))
                previous = max((json.loads(value) for value, in prior),
                               key=lambda row: sum(row.get(field, 0) for field in TOKEN_FIELDS), default={})
                counts = {field: max(0, tokens[field] - previous.get(field, 0)) for field in TOKEN_FIELDS}
            added = self.db.execute('''INSERT OR IGNORE INTO turn_usage (turn_id,bot_id,chat_id,harness,model,provider,
                input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,started_at,ended_at,
                session,totals,cost_usd,starter) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'system')''',
                (turn_id, bot_id, reference, harness, model, data.get('provider') or '', *counts.values(),
                 *times, data.get('session'), totals, cost))
        if added.rowcount:
            self.usage_wrote()
            if company:
                self._phones_tell(room=company)
            return dict(recorded=True, run=run)
        cursor = self.db.execute('SELECT * FROM turn_usage WHERE turn_id=?', (turn_id,))
        row = cursor.fetchone()
        if row is None:
            raise ServiceError(503, 'Coconuts could not keep the usage of this run. Try again with the same run.')
        saved = dict(zip((col[0] for col in cursor.description), row))
        expected = dict(bot_id=bot_id, harness=harness, model=model, provider=data.get('provider') or '',
                        started_at=times[0], ended_at=times[1], session=data.get('session'), cost_usd=cost)
        prior = json.loads(saved['totals']) if saved['totals'] else saved
        if (saved['chat_id'] not in (reference, earlier) or bool(saved['totals']) != bool(data.get('total'))
                or any(saved[key] != value for key, value in expected.items())
                or any(prior.get(key, 0) != value for key, value in tokens.items())):
            raise ServiceError(409, f'The run {run} is recorded already with other details. Give each run its own ID.')
        return dict(recorded=False, run=run)

    def usage_summary(self, days=7) -> dict:
        try:
            days = max(1, min(int(days or 7), 42))
        except (TypeError, ValueError):
            raise ServiceError(400, 'days must be a whole number.') from None
        last = date.today()
        first = last - timedelta(days=days - 1)
        since = datetime.combine(first - timedelta(days=days), datetime.min.time()).timestamp()
        with self.lock:
            names = {bot['id']: bot['name'] for bot in self._all('bots') if not bot.get('chat_of')}
            people = member_names(self.db)
        runs = priced(self._spend_rows(since), self.root)
        agents, models, harnesses, starters, daily = {}, {}, {}, {}, {}
        current, before = [], []
        for run in runs:
            day = date.fromtimestamp(run['started_at'])
            if day > last:
                continue
            agent = run['bot_id']
            periods = agents.setdefault(agent, ([], []))
            if day < first:
                periods[1].append(run)
                before.append(run)
                continue
            periods[0].append(run)
            current.append(run)
            daily.setdefault((agent, day), []).append(run)
            models.setdefault(run['model'] or 'unknown model', []).append(run)
            harnesses.setdefault(run['harness'], []).append(run)
            starters.setdefault(run['starter'], []).append(run)

        def total(rows):
            costs = [row['cost_usd'] for row in rows if row['cost_usd'] is not None]
            unknown = len(rows) - len(costs)
            status = ('unknown' if rows and not costs else 'partial' if unknown else
                      'estimate' if any(row.get('estimated') for row in rows) else 'exact')
            return dict(cost=status, cost_usd=None if status == 'unknown' else round(sum(costs), 8),
                        turns=len(rows), no_cost_turns=unknown,
                        tokens=sum(tokens(row) for row in rows),
                        no_cost_tokens=sum(tokens(row) for row in rows if row['cost_usd'] is None))

        def tokens(row):
            return sum(row[field] for field in TOKEN_FIELDS if field != 'reasoning_tokens')

        def compare(rows, earlier):
            result, prior = total(rows), total(earlier)
            then = prior['cost_usd']
            complete = not result['no_cost_turns'] and not prior['no_cost_turns']
            return dict(result, before_usd=then,
                        change=round(100 * (result['cost_usd'] - then) / then) if then and complete else None)

        def average(item):
            count = item['turns'] - item['no_cost_turns']
            item['turn_cost_usd'] = round(item['cost_usd'] / count, 8) if count else None
            return item

        def ranked(items):
            return sorted(items, key=lambda item: (-(item['cost_usd'] or 0), -item['tokens']))

        result = compare(current, before)
        result['no_cost_share'] = 100 * result['no_cost_tokens'] // result['tokens'] if result['tokens'] else None
        by_agent, by_day = [], []
        for agent, periods in agents.items():
            name = names.get(agent, agent)
            by_agent.append(dict(average(compare(*periods)), agent=name))
            for offset in range(days):
                day = first + timedelta(days=offset)
                cost = total(daily.get((agent, day), ()))['cost_usd']
                by_day.append(dict(day=day.isoformat(), agent=name, cost_usd=cost))
        by_model = [dict(total(rows), model=model) for model, rows in models.items()]
        for item in by_agent + by_model:
            item['small'] = (item['cost_usd'] is not None and item['cost_usd'] < 0.01
                             and item['tokens'] < result['tokens'] / 100)
        by_client = []
        for client, rows in harnesses.items():
            seconds = sum(max(0, row['ended_at'] - row['started_at']) for row in rows)
            item = average(total(rows))
            by_client.append(dict(item, harness=client, turn_seconds=round(seconds / len(rows)),
                                  turn_tokens=round(item['tokens'] / len(rows)),
                                  **{field: sum(row[field] for row in rows) for field in TOKEN_FIELDS}))
        by_member = [dict(total(rows), starter=member, name=people.get(member)) for member, rows in starters.items()]
        return dict(start=first.isoformat(), end=last.isoformat(), total=result, agents=ranked(by_agent),
                    models=ranked(by_model), daily=by_day, harnesses=sorted(by_client, key=lambda item: -item['turns']),
                    starters=ranked(by_member),
                    **({'price_file': str(Path(self.root) / PRICES.name)} if result['no_cost_turns'] else {}))

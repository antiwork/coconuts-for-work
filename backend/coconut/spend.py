from __future__ import annotations

import contextlib
import heapq
import math
import sqlite3
import time
from pathlib import Path

from .service_base import ServiceError
from .usage import MODEL_CALLS, TOKEN_FIELDS, member_names, _price_of, _prices, priced

# The step of a bucket in seconds and the number of buckets of each range. A day is the hours of today, a week the
# last 7 days with today, a month the last 30 days with today.
RANGES = {'day': (3600, 24), 'week': (86400, 7), 'month': (86400, 30)}
# The columns that a report needs. `totals`, the counters of a harness session, stays in the table.
COLUMNS = ('turn_id, bot_id, chat_id, harness, model, provider, ' + ', '.join(TOKEN_FIELDS)
           + ', cost_usd, started_at, ended_at, starter')
# The dearest turns, the sessions and the models of one answer.
TOP_TURNS, MAX_SESSIONS, MAX_MODELS = 12, 30, 20
# An answer is kept this long, or until the next turn is recorded (Usage.usage_wrote): a screen that opens twice in a
# minute reads the table once, and the read after a turn has that turn.
CACHE_SECONDS = 60
# The kinds of token that have a price of their own. Reasoning tokens are in the output of each provider of the price file.
KINDS = tuple(field for field in TOKEN_FIELDS if field != 'reasoning_tokens')
MAX_OFFSET = 14 * 60


def checked(range_name, offset) -> tuple[str, int | None]:
    """The range and the offset of a request: `range` is day, week or month (day when it is not given), and `tz` is
    the minutes that the clock of the reader is east of UTC, from -840 to 840 (None: the zone of this Mac)."""
    name = 'day' if range_name in (None, '') else range_name
    if not isinstance(name, str) or name not in RANGES:
        raise ServiceError(400, 'range must be day, week or month.')
    if offset in (None, ''):
        return name, None
    try:
        minutes = int(offset)
    except (TypeError, ValueError):
        minutes = None
    if minutes is None or not -MAX_OFFSET <= minutes <= MAX_OFFSET:
        raise ServiceError(400, 'tz must be the minutes east of UTC, from -840 to 840.')
    return name, minutes


def mac_offset(now: float) -> int:
    """The minutes that the clock of this Mac is east of UTC at `now`."""
    return int((time.localtime(now).tm_gmtoff or 0) // 60)


def window(range_name: str, now: float, offset: int) -> tuple[float, float, int, int]:
    """The start and the end of the range in Unix seconds, the step of a bucket and the number of buckets. A day starts
    at midnight of the clock that is `offset` minutes east of UTC. The offset is one number for the whole range, so
    in a week with a change of the clocks the days before the change start one hour off."""
    step, count = RANGES[range_name]
    midnight = math.floor((now + offset * 60) / 86400) * 86400 - offset * 60
    end = midnight + 86400
    return end - step * count, end, step, count


def rows_since(db, since: float) -> list[dict]:
    """The rows of turn_usage that started at `since` or later, with the columns of a report."""
    cursor = db.execute(f'SELECT {COLUMNS} FROM turn_usage WHERE started_at>=?', (since,))
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in cursor]


def _sum() -> dict:
    return dict(cost_usd=0.0, before_usd=0.0, turns=0, tokens=0, no_price_turns=0, estimated=False)


def _add(into: dict, run: dict, tokens: int) -> None:
    into['turns'] += 1
    into['tokens'] += tokens
    if run['cost_usd'] is None:
        into['no_price_turns'] += 1
    else:
        into['cost_usd'] += run['cost_usd']
        into['estimated'] = into['estimated'] or run['estimated']


def _rounded(item: dict, total: float) -> dict:
    item['cost_usd'], item['before_usd'] = round(item['cost_usd'], 8), round(item['before_usd'], 8)
    item['share'] = round(100 * item['cost_usd'] / total) if total > 0 and item['no_price_turns'] < item['turns'] else None
    if item.get('split'):
        item['split'] = {field: round(value, 8) for field, value in item['split'].items()}
    return item


def _ranked(items, total: float, limit: int | None = None) -> list[dict]:
    rows = sorted(items, key=lambda item: (-item['cost_usd'], -item['tokens'], str(item.get('key', item.get('model', '')))))
    rows = [row for row in rows if row['turns'] or row['before_usd']]
    return [_rounded(row, total) for row in rows[:limit]]


def spend(runs: list[dict], root, range_name: str, now: float, offset: int, place) -> dict:
    start, end, step, count = window(range_name, now, offset)
    span = end - start
    prices = _prices(root)
    runs = priced(runs, root)
    total = dict(_sum(), known_usd=0.0, estimated_usd=0.0, before_to_now_usd=0.0, no_price_tokens=0)
    buckets = [dict(start=start + index * step, cost_usd=0.0, before_usd=0.0, turns=0, no_price_turns=0)
               for index in range(count)]
    agents, sessions, models, work = {}, {}, {}, {}
    kinds = {field: dict(kind=field[:-len('_tokens')], tokens=0, cost_usd=0.0) for field in KINDS}
    top, first = [], None
    prior_complete = True
    for run in runs:
        at = run['started_at']
        if not start - span <= at < end:
            continue
        seen = place(run)
        if seen is None:
            continue
        first = at if first is None else min(first, at)
        cost, model = run['cost_usd'], run['model'] or ''
        run.setdefault('estimated', False)
        agent = agents.setdefault(seen['agent'], dict(_sum(), id=seen['agent'], name=seen['agent_name']))
        session = sessions.get(seen['key'])
        if session is None:
            session = sessions[seen['key']] = dict(_sum(), **{name: value for name, value in seen.items()
                                                        if name not in ('agent', 'agent_name')},
                                             agent=seen['agent_name'],
                                             split={field: 0.0 for field in KINDS})
        by_model = models.setdefault(model, dict(_sum(), model=model, output_tokens=0))
        kind = work.setdefault(seen['kind'], dict(_sum(), kind=seen['kind']))
        if at < start:
            if cost is None:
                prior_complete = False
            else:
                for item in (total, agent, session, by_model, kind, buckets[int((at - (start - span)) // step)]):
                    item['before_usd'] += cost
                if at < now - span:
                    total['before_to_now_usd'] += cost
            continue
        tokens = sum(run[field] or 0 for field in KINDS)
        for item in (total, agent, session, by_model, kind):
            _add(item, run, tokens)
        by_model['output_tokens'] += run['output_tokens'] or 0
        bucket = buckets[min(count - 1, int((at - start) // step))]
        bucket['turns'] += 1
        # What each kind of token paid, at the prices of today and in the measure of the cost of the turn, as the
        # cost of a session has it (usage.session_costs).
        price = _price_of(prices, run)
        parts = {field: (run[field] or 0) * price[field] / 1_000_000 for field in KINDS} if price else {}
        scale = cost / sum(parts.values()) if cost and sum(parts.values()) > 0 else None
        split = None if scale is None else {field: part * scale for field, part in parts.items()}
        if not split and cost != 0:
            session['split'] = None
        for field in KINDS:
            kinds[field]['tokens'] += run[field] or 0
            if split:
                kinds[field]['cost_usd'] += split[field]
                if session['split'] is not None:
                    session['split'][field] += split[field]
        if cost is None:
            bucket['no_price_turns'] += 1
            total['no_price_tokens'] += tokens
            continue
        bucket['cost_usd'] += cost
        total['estimated_usd' if run['estimated'] else 'known_usd'] += cost
        item = (cost, run['turn_id'], run, seen, split)
        if len(top) < TOP_TURNS:
            heapq.heappush(top, item[:2] + (item,))
        elif item[:2] > top[0][:2]:
            heapq.heapreplace(top, item[:2] + (item,))
    cost = total['cost_usd']
    # The pace counts only the time that has a record: from the first recorded turn, when that is inside the range.
    since = max(start, first) if first is not None else start
    passed = min(now, end) - since
    if range_name == 'day':
        pace = dict(usd=round(cost / (now - start) * span, 8), days=1) if now - start >= 3 * 3600 and cost else None
    else:
        pace = dict(usd=round(cost / passed * 30 * 86400, 8), days=30) if passed >= 86400 and cost else None
    before = total['before_to_now_usd']
    turns = []
    for _, _, (cost_usd, _, run, seen, split) in sorted(top, reverse=True):
        turns.append(dict(
            session=seen['key'], kind=seen['kind'], agent=seen['agent_name'],
            **{name: seen[name] for name in ('title', 'member', 'member_name') if name in seen},
            cost_usd=round(cost_usd, 8), estimated=run['estimated'], model=run['model'] or '',
            seconds=round(max(0.0, run['ended_at'] - run['started_at'])), started_at=run['started_at'],
            **{field: run[field] or 0 for field in TOKEN_FIELDS},
            split=None if split is None else {field: round(value, 8) for field, value in split.items()}))
    listed = _ranked(sessions.values(), cost, MAX_SESSIONS)
    return dict(
        range=range_name, bucket='hour' if step == 3600 else 'day', utc_offset_minutes=offset, start=start, end=end,
        now=now,
        total=dict(cost_usd=round(cost, 8), known_usd=round(total['known_usd'], 8),
                   estimated_usd=round(total['estimated_usd'], 8), turns=total['turns'], tokens=total['tokens'],
                   no_price_turns=total['no_price_turns'], no_price_tokens=total['no_price_tokens'],
                   before_usd=round(total['before_usd'], 8), before_to_now_usd=round(before, 8),
                   change=round(100 * (cost - before) / before) if before > 0 and prior_complete and not total['no_price_turns'] else None,
                   pace=None if total['no_price_turns'] else pace),
        buckets=[dict(bucket, cost_usd=round(bucket['cost_usd'], 8), before_usd=round(bucket['before_usd'], 8))
                 for bucket in buckets],
        agents=_ranked(agents.values(), cost), sessions=listed, session_count=len(sessions),
        models=_ranked(models.values(), cost, MAX_MODELS),
        kinds=[dict(kind, cost_usd=round(kind['cost_usd'], 8),
                    share=round(100 * kind['cost_usd'] / cost) if cost > 0 else None) for kind in kinds.values()],
        work=_ranked(work.values(), cost), turns=turns)


class Spend:
    """The spend routes of Service."""

    def _spend_rows(self, since: float) -> list[dict]:
        """The rows from `since` on, read on a connection of its own: a month of turns is a long read, and it must not
        hold the service lock (CONTRIBUTING.md)."""
        path = Path(self.root) / 'coconut.sqlite3'
        with contextlib.closing(sqlite3.connect(f'{path.resolve().as_uri()}?mode=ro', uri=True, timeout=10)) as db:
            return rows_since(db, since)

    def _spend(self, key: tuple, range_name, offset, place, now: float | None = None) -> dict:
        range_name, offset = checked(range_name, offset)
        current = time.time() if now is None else now
        offset = mac_offset(current) if offset is None else offset
        key = (*key, range_name, offset)
        with self.lock:
            cache = self.__dict__.setdefault('_spend_cache', {})
            # The number of usage rows that this service wrote (Usage.usage_wrote). An answer of before a row is old.
            writes = getattr(self, '_usage_writes', 0)
            kept = cache.get(key)
            if kept and now is None and kept[2] == writes and 0 <= current - kept[0] < CACHE_SECONDS:
                return kept[1]
        start, end, _, _ = window(range_name, current, offset)
        answer = spend(self._spend_rows(start - (end - start)), self.root, range_name, current, offset, place)
        if now is None:
            with self.lock:
                for old in [old for old, (at, _, wrote) in cache.items()
                            if current - at >= CACHE_SECONDS or wrote != writes]:
                    del cache[old]
                # A row that came while this read ran may not be in the answer, so the answer is not kept.
                if getattr(self, '_usage_writes', 0) == writes:
                    cache[key] = (current, answer, writes)
        return answer

    def _place(self, company=None):
        from .company_agents import team_id
        with self.lock:
            names = {bot['id']: bot['name'] for bot in self._all('bots') if not bot.get('chat_of')}
            people = member_names(self.db)
            shares = self.team_store.shares(company) if company else {}
            members = {p['member'] for p in (*self.team_store.members(company), *self._team_phone_members(company))} if company else set()
            titles = dict(self.db.execute('SELECT id, title FROM sessions WHERE company=?', (company,))) if company else {}

        def place(run):
            agent, owner, key = run['bot_id'], run['starter'], run['chat_id']
            if agent in MODEL_CALLS:
                if company and owner not in members:
                    return None
                return dict(key=f'coconuts:{agent}', kind='coconuts', agent='coconuts', agent_name='Coconuts', title=agent)
            if company and agent not in shares:
                return None
            if company and key.startswith('work:') and not key.startswith(f'work:{company}:'):
                return None
            who = team_id(company, shares[agent]) if company else agent
            base = dict(agent=who, agent_name=names.get(agent) or 'Agent')
            if key.startswith('session:') and key.count(':') >= 2:
                _, scope, ident = key.split(':', 2)
                if company and scope != company:
                    return None
                return dict(base, key=ident if company else key, kind='session', member=owner,
                            member_name=people.get(owner), title=titles.get(ident))
            if key.startswith(f'{agent}:team:'):
                parts = key.split(':')
                if company and parts[2] != company:
                    return None
                return dict(base, key=key, kind='session', member=owner, member_name=people.get(owner))
            return dict(base, key=f'work:{who}', kind='work')
        return place

    def spend_report(self, range_name=None, offset=None, now: float | None = None) -> dict:
        return self._spend(('mac',), range_name, offset, self._place(), now)

    def _phone_spend(self, space: str, member: str | None, data: dict, now: float | None = None) -> dict:
        return dict(room=space, **self._spend(('company', space), data.get('range'), data.get('tz'), self._place(space), now))

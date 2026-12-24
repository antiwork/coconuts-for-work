import list from '../../backend/coconut/prices.json';
import { Refused } from './access';
import { tileOf, type Display } from './tiles';

// The rules of backend/coconut/usage.py and spend.py. tests/spend.json holds both to one answer.
const KINDS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'] as const; // Reasoning is in the output.
const TOKENS = [...KINDS, 'reasoning_tokens'] as const;
type Token = typeof TOKENS[number];
type Split = Partial<Record<Token, number>>;
interface Counts extends Record<Token, number> { harness: string; model: string; provider: string; cost_usd: number | null }
export interface Run extends Counts { turn_id: string; chat_id: string; starter: string; started_at: number; ended_at: number }
interface Priced extends Run { estimated: boolean }
interface Sum { cost_usd: number; before_usd: number; turns: number; tokens: number; no_price_turns: number; estimated: boolean }
interface Row extends Sum { key: string; kind: string; agent: string; title?: string | null; member?: string; member_name?: string | null; split: Split | null }
type Report = ReturnType<typeof spend>;
export interface Names { people: Record<string, string>; titles: Record<string, string> }

const RANGES = { day: [3600, 24], week: [86400, 7], month: [86400, 30] } as const;
const DAY = 86400, HOURS = 14 * 60, TOP = 12, SESSIONS = 30, MODELS = 20, MOST_TOKENS = 1e12, MOST_COST = 1e6;
const NAMES = 'Run ID, client, model, provider and session must each be text of at most 200 characters.';

const prices = new Map(list.models.map(({ model, provider, input, output, cache_read, cache_write, reasoning = output }) =>
  [model + '\n' + provider, { input_tokens: input, output_tokens: output, cache_read_tokens: cache_read, cache_write_tokens: cache_write, reasoning_tokens: reasoning }]));
const priceOf = ({ model, provider }: Run) => prices.get(model + '\n' + provider) ?? prices.get(model + '\n*');
const sum = (values: Iterable<number>) => { let total = 0; for (const value of values) total += value; return total; };
const cents = (value: number) => Number(value.toFixed(8));
const whole = (value: number) => { const up = Math.round(value); return Math.abs(value % 1) === 0.5 && up % 2 ? up - 1 : up; }; // As Python rounds.
const count = (run: Run) => sum(KINDS.map((field) => run[field]));

// The measured usage that a client sends for one run.
export function measured(data: unknown, more: string[] = []): Counts {
  const known = ['model', 'provider', 'cost_usd', ...TOKENS, ...more].sort(), given = (data ?? {}) as Record<string, unknown>;
  if (typeof given !== 'object' || Array.isArray(given) || Object.keys(given).some((name) => !known.includes(name)))
    throw new Refused(`Send only ${known.join(', ')}.`);
  const tokens = Object.fromEntries(TOKENS.map((field) => [field, given[field] ?? 0])) as Record<Token, number>;
  if (TOKENS.some((field) => given[field] === null || !Number.isInteger(tokens[field]) || tokens[field] < 0 || tokens[field] > MOST_TOKENS))
    throw new Refused(`Each token count must be a whole number from 0 to ${MOST_TOKENS.toLocaleString('en-US')}.`);
  const words = (name: string) => {
    const value = given[name] ?? '';
    if (typeof value !== 'string' || !value.isWellFormed() || [...value].length > 200) throw new Refused(NAMES);
    return value;
  };
  words('run'); words('client');
  const cost = given.cost_usd ?? null;
  if (cost !== null && !(typeof cost === 'number' && cost >= 0 && cost <= MOST_COST)) throw new Refused(`cost_usd must be a number from 0 to ${MOST_COST.toLocaleString('en-US')}.`);
  return { harness: words('harness') || 'mcp', model: words('model'), provider: words('provider'), ...tokens, cost_usd: cost as number | null };
}

// A run outside a widget, as `record_usage` reports it.
export function outside(data: Record<string, unknown>, member: string): Run {
  const { client, ...rest } = data, { run, model, started_at, ended_at } = rest;
  const counts = measured(data, ['client', 'run', 'started_at', 'ended_at']);
  if (![run, client, model].every((value) => typeof value === 'string' && value.trim())) throw new Refused('Give a run ID, client and model of 1 to 200 characters each.');
  const times = [started_at, ended_at] as number[];
  if (!times.every((value) => typeof value === 'number' && value >= 1e9 && value <= Date.now() / 1000 + DAY) || times[1] < times[0])
    throw new Refused('started_at and ended_at must be Unix seconds (not milliseconds), not in the future, and the end not before the start.');
  if (counts.cost_usd === null && !TOKENS.some((field) => counts[field])) throw new Refused('Give the measured cost in dollars or the token counts of the run.');
  return { ...counts, harness: client as string, turn_id: 'outside:' + run, chat_id: 'work:' + member, starter: member, started_at: times[0], ended_at: times[1] };
}

// The runs with an estimate for each one that has tokens and no cost. A run with no model takes the one of the run before or after it.
function priced(runs: Run[]): Priced[] {
  const all = runs.map((run) => ({ ...run, estimated: false })), groups = Object.values(Object.groupBy(
    [...all].sort((a, b) => a.started_at - b.started_at), (run) => JSON.stringify([run.chat_id, run.harness])));
  for (const group of groups) for (const rows of [group!, [...group!].reverse()]) {
    let known: Run | undefined;
    for (const run of rows) {
      if (run.model) known = run;
      else if (known) Object.assign(run, { model: known.model, provider: run.provider || known.provider });
    }
  }
  for (const run of all) {
    const price = priceOf(run);
    if (run.cost_usd === null && price && TOKENS.some((field) => run[field]))
      Object.assign(run, { estimated: true, cost_usd: sum(TOKENS.map((field) => run[field] * price[field])) / 1e6 });
  }
  return all;
}

// What the runs of one widget cost.
export function sessionCost(runs: Run[]) {
  if (!runs.length) return null;
  const all = priced(runs), costs = all.flatMap(({ cost_usd }) => cost_usd ?? []);
  return { cost_usd: cents(sum(costs)), cost_known: !!costs.length, cost_estimated: all.some((run) => run.estimated),
    turns: all.length, no_price_turns: all.length - costs.length, tokens: sum(all.map(count)) };
}

const empty = (): Sum => ({ cost_usd: 0, before_usd: 0, turns: 0, tokens: 0, no_price_turns: 0, estimated: false });

function ranked<T extends Sum>(items: Map<string, T>, total: number, limit = Infinity) {
  const nameOf = (item: T) => 'key' in item ? String(item.key) : 'model' in item ? String(item.model) : '';
  return [...items.values()].filter((item) => item.turns || item.before_usd)
    .sort((a, b) => b.cost_usd - a.cost_usd || b.tokens - a.tokens || (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0)).slice(0, limit)
    .map((item) => ({ ...item, cost_usd: cents(item.cost_usd), before_usd: cents(item.before_usd),
      share: total > 0 && item.no_price_turns < item.turns ? whole(100 * item.cost_usd / total) : null, ...('split' in item && { split: splitOf(item.split as Split) }) }));
}

const splitOf = (split: Split | null) => split && Object.fromEntries(Object.entries(split).map(([field, value]) => [field, cents(value!)]));

// The spend of one range, with the same range before it. `offset` is the minutes that the reader is east of UTC.
export function spend(runs: Run[], range: string, now: number, offset: number, { people, titles }: Names) {
  if (!Object.hasOwn(RANGES, range)) throw new Refused('range must be day, week or month.');
  if (!Number.isInteger(offset) || Math.abs(offset) > HOURS) throw new Refused('tz must be the minutes east of UTC, from -840 to 840.');
  const [step, steps] = RANGES[range as keyof typeof RANGES], midnight = Math.floor((now + offset * 60) / DAY) * DAY - offset * 60;
  const end = midnight + DAY, start = end - step * steps, span = end - start;
  const total = { ...empty(), known_usd: 0, estimated_usd: 0, before_to_now_usd: 0, no_price_tokens: 0 };
  const buckets = Array.from({ length: steps }, (_, i) => ({ start: start + i * step, cost_usd: 0, before_usd: 0, turns: 0, no_price_turns: 0 }));
  const agents = new Map<string, Sum & { id: string; name: string }>(), sessions = new Map<string, Row>();
  const models = new Map<string, Sum & { model: string; output_tokens: number }>(), work = new Map<string, Sum & { kind: string }>();
  const kinds = KINDS.map((field) => ({ field, tokens: 0, cost_usd: 0 }));
  const take = <T>(from: Map<string, T>, name: string, make: () => T) => { if (!from.has(name)) from.set(name, make()); return from.get(name)!; };
  const top: { run: Priced; row: Row; cost: number; split: Split | null }[] = [];
  let first = Infinity, complete = true;
  for (const run of priced(runs.filter((run) => run.started_at >= start - span))) {
    const at = run.started_at, cost = run.cost_usd, member = run.starter, name = people[member] ?? 'Former member';
    if (at >= end) continue;
    first = Math.min(first, at);
    const agent = take(agents, member, () => ({ ...empty(), id: member, name }));
    const session = take(sessions, run.chat_id, () => ({ ...empty(), agent: name, key: run.chat_id, split: Object.fromEntries(KINDS.map((field) => [field, 0])),
      ...(run.chat_id.startsWith('work:') ? { kind: 'work' } : { kind: 'session', member, member_name: name, title: titles[run.chat_id] ?? null }) }));
    const model = take(models, run.model, () => ({ ...empty(), model: run.model, output_tokens: 0 }));
    const all = [total, agent, session, model, take(work, session.kind, () => ({ ...empty(), kind: session.kind }))];
    if (at < start) {
      if (cost === null) { complete = false; continue; }
      for (const item of [...all, buckets[Math.floor((at - (start - span)) / step)]]) item.before_usd += cost;
      if (at < now - span) total.before_to_now_usd += cost;
      continue;
    }
    const tokens = count(run), bucket = buckets[Math.min(steps - 1, Math.floor((at - start) / step))];
    for (const item of all) {
      item.turns += 1;
      item.tokens += tokens;
      if (cost === null) item.no_price_turns += 1;
      else { item.cost_usd += cost; item.estimated ||= run.estimated; }
    }
    model.output_tokens += run.output_tokens;
    bucket.turns += 1;
    // What each kind of token paid, at the prices of today and in the measure of the cost of the run.
    const price = priceOf(run), parts = KINDS.map((field) => price ? run[field] * price[field] / 1e6 : 0), scale = cost && sum(parts) > 0 ? cost / sum(parts) : 0;
    const split = scale ? Object.fromEntries(KINDS.map((field, i) => [field, parts[i] * scale])) : null;
    if (!split && cost !== 0) session.split = null;
    for (const kind of kinds) {
      kind.tokens += run[kind.field];
      if (!split) continue;
      kind.cost_usd += split[kind.field];
      if (session.split) session.split[kind.field]! += split[kind.field];
    }
    if (cost === null) {
      bucket.no_price_turns += 1;
      total.no_price_tokens += tokens;
      continue;
    }
    bucket.cost_usd += cost;
    total[run.estimated ? 'estimated_usd' : 'known_usd'] += cost;
    top.push({ run, row: session, cost, split });
  }
  const cost = total.cost_usd, before = total.before_to_now_usd, passed = Math.min(now, end) - Math.max(start, first);
  const pace = !cost || total.no_price_turns ? null : range === 'day' ? now - start >= 3 * 3600 ? { usd: cents(cost / (now - start) * span), days: 1 } : null
    : passed >= DAY ? { usd: cents(cost / passed * 30 * DAY), days: 30 } : null;
  top.sort((a, b) => b.cost - a.cost || (a.run.turn_id < b.run.turn_id ? 1 : -1));
  return {
    range, bucket: step === 3600 ? 'hour' : 'day', utc_offset_minutes: offset, start, end, now,
    total: { cost_usd: cents(cost), known_usd: cents(total.known_usd), estimated_usd: cents(total.estimated_usd), turns: total.turns, tokens: total.tokens,
      no_price_turns: total.no_price_turns, no_price_tokens: total.no_price_tokens, before_usd: cents(total.before_usd), before_to_now_usd: cents(before),
      change: before > 0 && complete && !total.no_price_turns ? whole(100 * (cost - before) / before) : null, pace },
    buckets: buckets.map((bucket) => ({ ...bucket, cost_usd: cents(bucket.cost_usd), before_usd: cents(bucket.before_usd) })),
    agents: ranked(agents, cost), sessions: ranked(sessions, cost, SESSIONS), session_count: sessions.size, models: ranked(models, cost, MODELS),
    kinds: kinds.map(({ field, tokens, cost_usd }) => ({ kind: field.slice(0, -'_tokens'.length), tokens, cost_usd: cents(cost_usd), share: cost > 0 ? whole(100 * cost_usd / cost) : null })),
    work: ranked(work, cost),
    turns: top.slice(0, TOP).map(({ run, row: { key, kind, agent, title, member, member_name }, cost, split }) => ({
      session: key, kind, agent, ...(kind === 'session' && { title, member, member_name }), cost_usd: cents(cost), estimated: run.estimated, model: run.model,
      seconds: whole(Math.max(0, run.ended_at - run.started_at)), started_at: run.started_at,
      ...Object.fromEntries(TOKENS.map((field) => [field, run[field]])), split: splitOf(split) })),
  };
}

const money = (cost: number) => cost <= 0 ? '$0' : cost < 0.005 ? '<$0.01'
  : '$' + (cost < 1000 ? cost.toFixed(2) : Math.floor(cost + 0.5).toLocaleString('en-US'));

// The tiles of the AI spend widget, from the reports of today and of the last 7 days.
export function spendTiles({ total: day }: Report, { total: seven, buckets, sessions }: Report): Display {
  type Total = Pick<Sum, 'cost_usd' | 'turns' | 'no_price_turns'>;
  const amount = (total: Total, about: unknown) => total.turns && total.no_price_turns === total.turns ? 'no price' : (about ? '≈' : '') + money(total.cost_usd);
  const turns = ({ turns, no_price_turns: free }: Total) => `${turns} turn${turns === 1 ? '' : 's'}` + (free > 0 && free < turns ? `, ${free} with no price` : '');
  // More spend is not good, and the arrow points where the spend went.
  const change = (percent: number | null, label: string) => percent ? { text: `${Math.min(Math.abs(percent), 999)}%`, up: percent < 0, rise: percent > 0, label } : null;
  return { accent: '', tiles: [
    tileOf('today', { kind: 'hero', label: 'AI spend today', value: amount(day, day.estimated_usd), note: turns(day),
      delta: change(day.change, 'vs yesterday at this hour'), bars: buckets.map(({ cost_usd }) => cost_usd) }),
    tileOf('week', { kind: 'stat', label: 'Last 7 days', value: amount(seven, seven.estimated_usd), note: turns(seven), delta: change(seven.change, 'vs the 7 days before') }),
    tileOf('sessions', { kind: 'list', label: 'Where it went, 7 days', empty: { title: 'No turn yet' }, rows: sessions.filter((one) => one.turns).map((one) => ({
      title: one.kind === 'work' ? `${one.agent}: work outside a session` : one.title || `${one.agent} with ${one.member_name}`,
      detail: amount(one, one.estimated) + ' · ' + turns(one) })) }),
  ] };
}

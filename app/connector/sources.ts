// The values that the server reads itself, with no agent and no AI. Each comes from one tool of an MCP server that a
// person connected (docs/mcp.md, "Sources"). The server uses only a tool that says it changes nothing.
import { Refused } from './access';
import type { Proof } from './github';
import type { Grant } from './oauth';
import { sooner } from './tiles';

// `tool` of the connected server `from`. `value` is the path to the value in its answer. With `row`, the value is a list,
// and `row` names the path of each field of a row. `url`: the address of `from` when the widget was saved. Another server
// can get that name later, and it never fills this widget.
export interface Source { from: string; url?: string; tool: string; arguments: Fields; value: string; row?: Record<string, string | string[]>; limit?: number }
export type Sources = Record<string, Source>;
// `by`: the person whose access this is. `installation`: of the GitHub App. The server makes a key for it at each read, so
// it keeps no token. `proof`: what the person can open there. `grant`: the person allowed it on a page of the service, and
// this renews `token` (connector/oauth.ts).
// `rest`: no read before this time. `later`: no daily check before this time.
export interface Server { url: string; by: string; token?: string; installation?: number; proof?: Proof; grant?: Grant; rest?: number; later?: number }
// The address and the token for one read of the source `name`. `renew`: gives another token when this one ended early.
export type Enter = (name: string, server: Server, signal: AbortSignal) => Promise<{ url: string; token: string; renew?: () => Promise<string> }>;
type Fields = Record<string, unknown>;
interface Tool { name: string; annotations?: { readOnlyHint?: boolean } }
interface Message { id?: unknown; result?: Fields; error?: { message?: unknown } }

export const CALLS = 20; // Different ones in one company.
// A value keeps this much text: one letter more than a note shows, so that a note that was cut ends with “…”.
const TEXT = 241, LINK = 500, DEEP = 3, FIT = 15 * 1024; // A widget takes 16 KiB of values.
const SORTED = 1000; // Rows of one answer.
const ANSWER = 1024 ** 2, VERSION = '2025-06-18';
const ROW = ['title', 'detail', 'note', 'url', 'due'];
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const path = (value: unknown): value is string => typeof value === 'string' && value.length <= 200 && value.split('.').every((step) => /^[^\s=]+(=[^\p{Cc}]+)?$/u.test(step));
// Two values can come from one call.
export const call = ({ from, url, tool, arguments: given }: Source) => JSON.stringify([from, url, tool, given]);

export function named(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value)) throw new Refused('Give name as 1 to 40 small letters, numbers and hyphens, like github.');
  return value;
}

// The address of an MCP server. The person sees it before they give a token. No name inside a network, and no number.
export function address(value: unknown) {
  const url = typeof value === 'string' && value.length <= 300 && URL.canParse(value) ? new URL(value) : undefined;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash
    || !/\.[a-z][a-z0-9-]*$/.test(url.hostname) || /\.(local|localhost|internal|lan|home|arpa)$/.test(url.hostname))
    throw new Refused('Give url as the public https address of an MCP server, with no port, no query and no password.');
  return url.href;
}

export function sourced(given: unknown): Sources {
  if (!object(given) || !Object.keys(given).length) throw new Refused('Give sources as an object with a source for each named value.');
  return Object.fromEntries(Object.entries(given).map(([name, one]) => {
    const wrong = (why: string) => new Refused(`The source of ${name}: ${why}`);
    if (!object(one) || Object.keys(one).some((key) => !['from', 'tool', 'arguments', 'value', 'row', 'limit'].includes(key))) throw wrong('give from, tool, arguments and value, and row and limit for a list.');
    const { from, tool, arguments: args = {}, value, row, limit } = one;
    if (typeof tool !== 'string' || !tool || tool.length > 128) throw wrong('give the name of a tool.');
    if (!object(args) || JSON.stringify(args).length > 2000) throw wrong('give arguments as an object of at most 2,000 characters.');
    if (!path(value)) throw wrong('give value as the path in the answer, like total_count or items.0.name.');
    if (row !== undefined && (!object(row) || !('title' in row) || !Object.entries(row).every(([key, at]) => ROW.includes(key) && (path(at) || (key === 'detail' && Array.isArray(at) && at.length > 0 && at.length < 4 && at.every(path)))))) throw wrong(`give row as paths for title and optional ${ROW.slice(1).join(', ')}.`);
    if (limit !== undefined && (!row || !Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 20)) throw wrong('give limit from 1 to 20, with row.');
    return [name, { from: named(from), tool, arguments: args, value, ...(row !== undefined && { row: row as Source['row'], limit: Number(limit ?? 5) }) }];
  }));
}

// A server that says to wait, and until when: from a minute to an hour. It can say so with a 403.
const minute = 60_000;
export const REST = 15 * minute; // For what hangs or fails.
export class Busy extends Error {
  readonly until?: number;
  constructor(why: string, headers?: Headers) {
    super(why);
    if (!headers) return;
    const now = Date.now(), wait = Number(headers.get('retry-after')) * 1000 || Number(headers.get('x-ratelimit-reset')) * 1000 - now;
    this.until = now + Math.min(Math.max(wait > 0 ? wait : REST, minute), 60 * minute);
  }
}
export const limited = ({ ok, headers }: Response) => !ok && (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0');

// What another server says, short enough for one line.
const quoted = (value: unknown) => String(value).replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 200).toWellFormed();
// A limit passes with time. A person can change the rest.
const no = (name: string, why: unknown) => /rate limit/i.test(String(why)) ? new Busy(`${name} has no answer until later`) : new Refused(`${name} says: ${quoted(why)}`);

// The message with this ID. A server answers with JSON or with a stream of events, which it can leave open.
export async function message(answer: Response, id: number): Promise<Message> {
  const events = answer.headers.get('content-type')?.startsWith('text/event-stream'), reader = answer.body?.getReader(), decoder = new TextDecoder();
  if (!reader) throw new Error('No answer');
  let text = '', size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      size += value?.length ?? 0;
      if (size > ANSWER) throw new Refused('The answer is larger than 1 MB. Ask for less.');
      text += decoder.decode(value, { stream: !done });
      if (events) {
        const parts = text.split(/\r?\n\r?\n/);
        text = done ? '' : parts.pop()!;
        for (const part of parts) {
          const data = part.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5)).join('\n');
          const found = data.trim() && JSON.parse(data) as Message;
          if (found && found.id === id) return found;
        }
      }
      if (!done) continue;
      if (events) throw new Error('No answer');
      return JSON.parse(text);
    }
  } finally { await reader.cancel().catch(() => undefined); }
}

// Opens an MCP server and learns which of its tools change nothing.
export async function open(name: string, { url, token, renew }: Awaited<ReturnType<Enter>>, signal: AbortSignal) {
  let session: string | null = null, version = '', id = 0, fresh: Promise<string> | undefined;
  const headers = () => ({ Authorization: 'Bearer ' + token, 'User-Agent': 'coconuts', 'X-MCP-Readonly': 'true', // GitHub then has no tool that changes something.
    ...(session && { 'Mcp-Session-Id': session }), ...(version && { 'MCP-Protocol-Version': version }) });
  const send = async (body: Fields, again = false): Promise<Response> => {
    // The token goes to this address and to no other.
    const answer = await fetch(url, { method: 'POST', redirect: 'manual', signal, body: JSON.stringify({ jsonrpc: '2.0', ...body }),
      headers: { ...headers(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' } });
    if (limited(answer) || answer.status === 429) throw new Busy(`${name} answered ${answer.status}`, answer.headers);
    if (answer.status === 401 && renew && !again) {
      await answer.body?.cancel();
      token = await (fresh ??= renew());
      return send(body, true);
    }
    if (answer.status === 401 || answer.status === 403) throw new Refused(`${name} does not give access any more. Connect it again.`, 409);
    if (!answer.ok) throw new Error(`${name} answered ${answer.status}`);
    return answer;
  };
  const ask = async (method: string, params: Fields) => {
    const mine = ++id, answer = await send({ id: mine, method, params }); // Another question can go out before this answer.
    session ??= answer.headers.get('mcp-session-id');
    const { result, error } = await message(answer, mine);
    if (error) throw no(name, error.message);
    if (!object(result)) throw new Error(`${name} gave no result`);
    return result;
  };
  version = String((await ask('initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'coconuts', version: '1' } })).protocolVersion ?? VERSION);
  await (await send({ method: 'notifications/initialized' })).body?.cancel();
  const tools: string[] = [];
  for (let page = 0, cursor: unknown; page < 10 && (!page || cursor); page++) {
    const some = await ask('tools/list', cursor ? { cursor } : {});
    tools.push(...(some.tools as Tool[]).filter(({ annotations }) => annotations?.readOnlyHint === true).map((one) => one.name));
    cursor = some.nextCursor;
  }
  return {
    tools,
    async call(tool: string, given: Fields): Promise<unknown> {
      if (!tools.includes(tool)) throw new Refused(`${name} has no tool ${quoted(tool)} that is marked as read-only. ${tools.length ? 'It has: ' + quoted(tools.join(', ')) : 'It has none.'}`);
      const { structuredContent, content, isError } = await ask('tools/call', { name: tool, arguments: given });
      const text = (Array.isArray(content) ? content : []).filter((one) => one?.type === 'text').map((one) => one.text).join('\n');
      if (isError) throw no(name, text);
      if (structuredContent !== undefined) return structuredContent;
      try { return JSON.parse(text); } catch { throw new Refused(`${quoted(tool)} of ${name} answers with text and not with fields, so it gives no value.`); }
    },
    close: async () => { if (session) await fetch(url, { method: 'DELETE', redirect: 'manual', signal, headers: headers() }).then((one) => one.body?.cancel()).catch(() => undefined); },
  };
}

// In a list, a step `key=value` is the first entry with that field. A value can have spaces, as the name of a label does.
function at(from: unknown, given: string) {
  let value = from;
  for (const key of given.split('.')) {
    const [, field, wanted] = Array.isArray(value) && /^([^=]+)=(.+)$/.exec(key) || [];
    if (field) {
      value = (value as unknown[]).find((one) => object(one) && Object.hasOwn(one, field) && String(one[field]) === wanted);
      if (value === undefined) throw new Refused(`No entry of the list has ${quoted(key)}.`);
      continue;
    }
    if (value === null || value === undefined || !Object.hasOwn(Object(value), key))
      throw new Refused(`The answer has no ${quoted(given)}.${object(value) ? ` It has: ${quoted(Object.keys(value).join(', '))}` : ''}`);
    value = (value as Fields)[key];
  }
  if (value === null) throw new Refused(`${quoted(given)} is empty in the answer.`);
  return value;
}

// Other people write what a source gives. So long text, a control character or a deep value must not stop a widget, and the
// company keeps little more than what a widget shows.
function kept(value: unknown, most = TEXT, deep = 0): unknown {
  if (typeof value === 'string') return /^https:\/\/[\x21-\x7e]+$/.test(value) ? value.length <= LINK ? value : ''
    : [...value.slice(0, 2 * most)].slice(0, most).join('').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ' ').toWellFormed();
  if (!value || typeof value !== 'object') return value;
  if (deep === DEEP) throw new Refused('This value has too many levels. Give value as the path to one field, or row for a list.');
  return Array.isArray(value) ? value.map((one) => kept(one, most, deep + 1)) : Object.fromEntries(Object.entries(value).map(([key, one]) => [key, kept(one, most, deep + 1)]));
}

// All values of one widget, with shorter texts when they are together too large.
export function fitted(values: Fields): Fields {
  for (const most of [81, 41, 21]) if (new TextEncoder().encode(JSON.stringify(values)).length > FIT) values = kept(values, most, -1) as Fields;
  return values;
}

// A time from a source, as a day. No widget has room for more, and the server does not know the clock of the person.
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const plain = (field: unknown) => typeof field === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(field) && !Number.isNaN(Date.parse(field)) ? DAY.format(new Date(field)) : field;

function picked({ value, row, limit }: Source, answer: unknown) {
  // Some servers leave an empty list out, so an answer with nothing in it is an empty list.
  const none = object(answer) && !Object.keys(answer).length;
  if (none && (row || /\.length$/.test(value))) return row ? [] : 0;
  const found = at(answer, value);
  if (!row) return kept(found);
  if (!Array.isArray(found)) throw new Refused(`${quoted(value)} is no list.`);
  const one = (from: unknown, name: string) => { try { return at(from, name); } catch { return null; } };
  const has = (from: unknown, name: string | string[]) => Array.isArray(name) ? name.map((each) => plain(one(from, each))).filter((each) => each !== null && each !== '' && typeof each !== 'object').join(' · ') : one(from, name);
  // The nearest dates stay. A server can send a list of any length, and nobody gets an answer during a long sort.
  const rows = (row.due ? found.slice(0, SORTED).map((one) => ({ one, due: String(has(one, row.due) ?? '').slice(0, 10) })).sort((a, b) => sooner(a.due, b.due)).map(({ one }) => one) : found).slice(0, limit);
  if (rows.length && rows.every((one) => has(one, row.title) === null)) at(rows[0], String(row.title)); // It says what a row has.
  return rows.map((one) => Object.fromEntries(Object.entries(row).map(([key, name]) => [key, has(one, name)] as const)
    .filter(([key, field]) => key === 'title' || (field !== null && field !== '')).map(([key, field]) => [key, field === null || typeof field === 'object' ? '' : key === 'due' ? String(field).slice(0, 10) : kept(String(key === 'url' ? field : plain(field)))])
    .map(([key, text]) => [key, key === 'title' && !String(text).trim() ? 'No title' : text])));
}

// A Worker has six connections at one time. So a slow server never takes the places of the others.
export async function few<T>(all: T[], work: (one: T) => Promise<unknown>, most = 2) {
  const left = [...all];
  await Promise.all(Array.from({ length: most }, async () => { while (left.length) await work(left.shift()!); }));
}

// What each source gives now: its value, or the `Refused` that says what a person can change. A source that is
// missing here got no answer, which passes with time. With `signal`, somebody waits. Without it, each server has a minute,
// and `rests` gets the time until which a server that says to wait, or that hangs, is left alone.
export async function found(sources: Source[], servers: Record<string, Server>, enter: Enter, signal?: AbortSignal, rests = new Map<string, number>()) {
  const values = new Map<Source, unknown>();
  const each = async (some: Source[], work: () => Promise<unknown>) => { try { await work(); } catch (error) {
    if (error instanceof Refused) for (const one of some) values.set(one, error);
  } };
  await few([...Map.groupBy(sources, ({ from, url }) => JSON.stringify([from, url])).values()], (some) => each(some, async () => {
    const [{ from, url }] = some;
    if (!Object.hasOwn(servers, from) || servers[from].url !== url) throw new Refused(`${from} is not connected${url ? ` to ${url}` : ''}. Connect it with connect_source.`, 409);
    if (!signal && servers[from].rest! > Date.now()) return;
    const until = signal ?? AbortSignal.timeout(minute);
    const failed = (error: unknown) => {
      const rest = error instanceof Busy ? error.until : until.aborted ? Date.now() + REST : undefined;
      if (rest) rests.set(from, Math.max(rest, rests.get(from) ?? 0)); // Another call can fail in another way.
      throw error;
    };
    const server = await enter(from, servers[from], until).then((way) => open(from, way, until)).catch(failed);
    const full = new Set<string>(); // A tool that says to wait gets no more calls in this read.
    await few([...Map.groupBy(some, call).values()], (same) => each(same, async () => {
      const [{ tool, arguments: given }] = same;
      if (full.has(tool) || rests.has(from)) return;
      const answer = await server.call(tool, given).catch((error) => { if (error instanceof Busy) full.add(tool); return failed(error); });
      for (const one of same) await each([one], async () => values.set(one, picked(one, answer)));
    }));
    await server.close();
  }));
  return values;
}

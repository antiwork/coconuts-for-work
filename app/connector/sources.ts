// The values that the server reads itself, with no agent and no AI. Each comes from one tool of an MCP server that a
// person connected (docs/mcp.md, "Sources"). The server uses only a tool that says it changes nothing.
import { Refused } from './access';
import type { Installation } from './github';

// `tool` of the connected server `from`. `value` is the path to the value in its answer. With `row`, the value is a list,
// and `row` names the path of each field of a row.
export interface Source { from: string; tool: string; arguments: Fields; value: string; row?: Record<string, string>; limit?: number }
export type Sources = Record<string, Source>;
// GitHub has an installation of the GitHub App of the server, and each other one has a token.
export type Way = { token: string } | { installation: Installation };
export type Server = Way & { url: string; by: string };
type Fields = Record<string, unknown>;
interface Tool { name: string; annotations?: { readOnlyHint?: boolean } }
interface Message { id?: unknown; result?: Fields; error?: { message?: unknown } }

export const CALLS = 20; // Different ones in one company.
const ANSWER = 1024 ** 2, VERSION = '2025-06-18';
const ROW = ['title', 'detail', 'note', 'url', 'due'];
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const path = (value: unknown): value is string => typeof value === 'string' && value.length <= 200 && /^[^\s.]+(\.[^\s.]+)*$/.test(value);
// Two values can come from one call.
export const call = ({ from, tool, arguments: given }: Source) => JSON.stringify([from, tool, given]);
export const whole = ({ value, row, limit, ...one }: Source) => JSON.stringify([call(one as Source), value, row, limit]);

export function named(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value)) throw new Refused('Give name as 1 to 40 small letters, numbers and hyphens, like github.');
  return value;
}

// The address of an MCP server. The person sees its host before they give a token. No name inside a network, and no number.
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
    if (row !== undefined && (!object(row) || !('title' in row) || !Object.entries(row).every(([key, at]) => ROW.includes(key) && path(at)))) throw wrong(`give row as paths for title and optional ${ROW.slice(1).join(', ')}.`);
    if (limit !== undefined && (!row || !Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 20)) throw wrong('give limit from 1 to 20, with row.');
    return [name, { from: named(from), tool, arguments: args, value, ...(row !== undefined && { row: row as Record<string, string>, limit: Number(limit ?? 5) }) }];
  }));
}

// What another server says, short enough for one line.
const quoted = (value: unknown) => String(value).replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 200).toWellFormed();

// The message with this ID. A server answers with JSON or with a stream of events, which it can leave open.
async function message(answer: Response, id: number): Promise<Message> {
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
export async function open(name: string, url: string, token: string) {
  const signal = AbortSignal.timeout(20_000);
  let session: string | null = null, version = '', id = 0;
  const headers = () => ({ Authorization: 'Bearer ' + token, 'User-Agent': 'coconuts', 'X-MCP-Readonly': 'true', // GitHub then has no tool that changes something.
    ...(session && { 'Mcp-Session-Id': session }), ...(version && { 'MCP-Protocol-Version': version }) });
  const send = async (body: Fields) => {
    // The token goes to this address and to no other.
    const answer = await fetch(url, { method: 'POST', redirect: 'manual', signal, body: JSON.stringify({ jsonrpc: '2.0', ...body }),
      headers: { ...headers(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' } });
    if (answer.status === 401 || answer.status === 403) throw new Refused(`${name} does not accept its token. Connect it again with a new one.`, 409);
    if (!answer.ok) throw new Error(`${name} answered ${answer.status}`);
    return answer;
  };
  const ask = async (method: string, params: Fields) => {
    const answer = await send({ id: ++id, method, params });
    session ??= answer.headers.get('mcp-session-id');
    const { result, error } = await message(answer, id);
    if (error) throw new Refused(`${name} says: ${quoted(error.message)}`);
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
      if (isError) throw new Refused(`${name} says: ${quoted(text)}`);
      if (structuredContent !== undefined) return structuredContent;
      try { return JSON.parse(text); } catch { throw new Refused(`${quoted(tool)} of ${name} answers with text and not with fields, so it gives no value.`); }
    },
    close: async () => { if (session) await fetch(url, { method: 'DELETE', redirect: 'manual', signal, headers: headers() }).then((one) => one.body?.cancel()).catch(() => undefined); },
  };
}

function at(from: unknown, given: string) {
  let value = from;
  for (const key of given.split('.')) {
    if (value === null || value === undefined || !Object.hasOwn(Object(value), key))
      throw new Refused(`The answer has no ${quoted(given)}.${object(value) ? ` It has: ${quoted(Object.keys(value).join(', '))}` : ''}`);
    value = (value as Fields)[key];
  }
  return value;
}

function picked({ value, row, limit }: Source, answer: unknown) {
  const found = at(answer, value);
  if (!row) return found;
  if (!Array.isArray(found)) throw new Refused(`${quoted(value)} is no list.`);
  return found.slice(0, limit).map((one) => Object.fromEntries(Object.entries(row).map(([key, name]) => [key, at(one, name)] as const)
    .filter(([key, field]) => key === 'title' || (field !== null && field !== '')).map(([key, field]) => [key, object(field) || Array.isArray(field) ? '' : String(field)])));
}

const groups = <T>(all: T[], key: (one: T) => string) => {
  const made = new Map<string, T[]>();
  for (const one of all) made.set(key(one), [...made.get(key(one)) ?? [], one]);
  return [...made];
};

// What each source gives now, by `whole`: its value, or the `Refused` that says what a person can change. A source that is
// missing here got no answer, which passes with time.
export async function found(sources: Source[], servers: Record<string, Server>, token: (server: Server) => string | Promise<string>) {
  const values = new Map<string, unknown>();
  const each = async (some: Source[], work: () => Promise<unknown>) => { try { await work(); } catch (error) {
    if (error instanceof Refused) for (const one of some) values.set(whole(one), error);
  } };
  await Promise.all(groups(sources, ({ from }) => from).map(([from, some]) => each(some, async () => {
    if (!Object.hasOwn(servers, from)) throw new Refused(`${from} is not connected. Connect it with connect_source.`, 409);
    const server = await open(from, servers[from].url, await token(servers[from]));
    await Promise.all(groups(some, call).map(([, same]) => each(same, async () => {
      const answer = await server.call(same[0].tool, same[0].arguments);
      for (const one of same) await each([one], async () => values.set(whole(one), picked(one, answer)));
    })));
    await server.close();
  })));
  return values;
}

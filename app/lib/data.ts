import type { Mac } from './mac';

export interface Tile {
  id: string; kind: 'hero' | 'stat' | 'list'; label: string; value?: string; unit?: string; note?: string; aside?: string;
  tone?: string; delta?: { text: string; up: boolean; rise: boolean }; bars?: number[]; count?: number; empty?: string;
  rows?: { title: string; detail: string; urgent: boolean }[];
}

export interface Session {
  id: string;
  kind: 'chat' | 'display' | 'priority' | 'running';
  title: string;
  body: string;
  tiles: Tile[];
  page: string | null;
  active?: Session[];
  hasGroups?: boolean;
  working: boolean;
  failed: boolean;
  pinned: boolean;
  cost: number | null;
  at: string;
  thread: string | null;
  chat: string | null;
  owner: string | null;
  by: string;
  url: string | null;
}

export interface Person { id: string; name: string }

export interface Bento {
  viewUntil?: number;
  idle?: Session;
  room: string; company: string; agent: Person | null; me: Person; people: Person[]; of: Person; sessions: Session[]; repos: string[]; kept: boolean;
}

export interface Message { id: string; mine: boolean; text: string; at: string; cost: number | null }

interface Room {
  room: string; name: string; state: string; member: string; member_name: string;
  bots: { id: string; name: string; direct: boolean }[];
}
interface Thread { id: string; title: string | null; typing: number | null; last_message: { this_mac: boolean; text: string; created_at: string } }
interface Widget {
  id: string; kind: 'sessions' | 'top_priority' | 'spend' | 'display' | 'asked'; title: string; as_of: string; page?: string | null; picture?: boolean; pinned?: boolean;
  state?: 'working' | 'ready' | 'failed'; reason?: string; line?: string; display?: { tiles: Tile[] } | null; by?: { member: string; name: string };
  cost?: { cost_usd: number; turns: number } | null; open?: { chat?: string; thread?: string; member?: string };
}
export interface Widgets {
  view_seconds?: number;
  widgets: Widget[];
  sessions: { items: { title?: string; state?: string; chat?: string; thread?: string; member?: string }[] };
  top_priority: { state: string; as_of: string | null; title?: string; url?: string };
  displays: { key: string; title: string; updated_at: string; tiles: Tile[] }[];
}

const enc = encodeURIComponent;
const session = (fields: Partial<Session> & Pick<Session, 'id' | 'kind' | 'title'>): Session =>
  ({ body: '', tiles: [], page: null, working: false, failed: false, pinned: true, cost: null, at: '', thread: null, chat: null, owner: null, by: '', url: null, ...fields });

export const fromWidgets = (found: Widgets, me: Person, of = me): Session[] => {
  const out: Session[] = [];
  for (const widget of found.widgets) {
    if (widget.kind === 'asked') {
      out.push(session({
        id: widget.id, kind: 'chat', title: widget.title, body: widget.state === 'failed' ? widget.reason ?? '' : widget.line ?? '', tiles: widget.display?.tiles ?? [], page: widget.picture === true && widget.page ? widget.page : null,
        working: widget.state === 'working', failed: widget.state === 'failed', pinned: widget.pinned === true, cost: widget.cost && widget.cost.turns > 0 ? widget.cost.cost_usd : null,
        at: widget.as_of, thread: widget.open?.thread ?? null, chat: widget.open?.chat ?? null, owner: widget.open?.member ?? null, by: widget.by && widget.by.member !== me.id ? widget.by.name : '',
      }));
    } else if (widget.kind === 'top_priority' && found.top_priority.state === 'ok' && found.top_priority.title) {
      const top = found.top_priority;
      out.push(session({ id: widget.id, kind: 'priority', title: 'Top priority', body: top.title ?? '', url: top.url ?? null, at: top.as_of ?? '' }));
    } else if (widget.kind === 'spend' && (widget.display?.tiles ?? []).length > 0) {
      // What the agents spend: the service gives it as tiles, as a display has them.
      out.push(session({ id: widget.id, kind: 'display', title: widget.title, tiles: widget.display?.tiles ?? [], at: widget.as_of }));
    } else if (widget.kind === 'display') {
      const display = found.displays.find((d) => d.key === widget.page);
      if (display && display.tiles.length > 0) out.push(session({ id: widget.id, kind: 'display', title: display.title, tiles: display.tiles, at: display.updated_at }));
      else if (widget.picture === true && widget.page) out.push(session({ id: widget.id, kind: 'display', title: display?.title ?? widget.title, page: widget.page, at: display?.updated_at ?? widget.as_of }));
    } else if (widget.kind === 'sessions' && found.sessions.items.length > 0) {
      const active = found.sessions.items.flatMap(({ chat, thread, member, title, state }) => {
        if (!chat || !thread) return [];
        return [session({ id: thread === 'main' ? `main:${chat}:${member ?? of.id}` : 'ask:' + thread, kind: 'chat', chat, thread, owner: member ?? of.id,
          title: title || 'A session', working: state === 'working' })];
      });
      const lines = found.sessions.items.map((item) => (item.title || 'A session') + (item.state === 'waiting' ? ' (waiting)' : ''));
      out.push(session({ id: widget.id, kind: 'running', title: 'Active sessions', active, hasGroups: active.length < lines.length,
        body: lines.join('\n') || 'No active sessions', at: widget.as_of }));
    }
  }
  return out;
};

const missing = (error: unknown): boolean => {
  const { status, code } = error as { status?: number; code?: string };
  return status === 404 || status === 405 || (status === 503 && code === 'team_only');
};

type Company = Pick<Bento, 'room' | 'company' | 'me' | 'people' | 'agent' | 'repos'>;

const loadCompany = async (mac: Mac): Promise<Company> => {
  const rooms = (await mac.get<{ rooms: Room[] }>('/v1/team/rooms', { 'X-Coconut-Team': 'direct' })).rooms;
  const room = rooms.find((r) => r.state === 'active');
  if (!room) throw new Error('Your Mac is in no company yet.');
  const base = `/v1/team/rooms/${enc(room.room)}`;
  const me: Person = { id: room.member, name: room.member_name };
  // Rooms can list a linked Mac ID. Widgets take the phone IDs from prefs.
  const { members } = await mac.get<{ members: { member: string; name: string }[] }>(`${base}/prefs`).catch((error) => {
    if (missing(error)) return { members: [] };
    throw error;
  });
  const people = members.filter((m) => m.member !== me.id).map((m) => ({ id: m.member, name: m.name }));
  const bot = room.bots.find((b) => b.direct) ?? null;
  const agent = bot && { id: bot.id, name: bot.name };
  // The GitHub repositories of the company that a new question may start in (`owner/name`), none on an older Mac.
  const listed = await mac.get<{ repos?: { repo: string }[] }>(`${base}/repos`).catch(() => null);
  return { room: room.room, company: room.name, agent, me, people, repos: (listed?.repos ?? []).map((item) => item.repo) };
};

export const loadBento = async (mac: Mac, member: string | null, known?: Company): Promise<Bento> => {
  const { room, company, agent, me, people, repos } = known ?? await loadCompany(mac);
  const base = `/v1/team/rooms/${enc(room)}`;
  const of = people.find((p) => p.id === member) ?? me;
  const bento = { room, company, agent, me, people, of, repos };
  // Count the round trip against the time left in the view that the Mac recorded.
  const start = Date.now();
  const found = await mac.get<Widgets>(`${base}/widgets${of === me ? '' : `?member=${enc(of.id)}`}`).catch((error) => {
    if (of === me && missing(error)) return null;
    throw error;
  });
  if (found) {
    // The grid hides an idle agent. A pinned Home Screen widget must keep its selection.
    const card = found.sessions.items.length === 0 && found.widgets.find((w) => w.kind === 'sessions');
    const idle = card ? session({ id: card.id, kind: 'running', title: 'Active sessions', active: [],
      body: 'No active sessions', at: card.as_of }) : undefined;
    const viewUntil = start + (found.view_seconds ?? 0) * 1000;
    return { ...bento, sessions: fromWidgets(found, me, of), idle, kept: true, viewUntil };
  }
  const threads = agent ? (await mac.get<{ threads: Thread[] }>(`${base}/directs/${enc(agent.id)}/threads`)).threads : [];
  const sessions = threads.map((t) => session({
    id: `ask:${t.id}`, kind: 'chat', thread: t.id, chat: agent?.id ?? null, owner: me.id, pinned: true, working: t.typing !== null, at: t.last_message.created_at,
    title: t.title ?? (t.id === 'main' ? agent?.name ?? 'Agent' : t.last_message.text), body: t.last_message.this_mac ? '' : t.last_message.text,
  }));
  return { ...bento, sessions, kept: false };
};

interface Sent { id: string; this_mac: boolean; text: string; created_at: string }

export const loadMessages = async (mac: Mac, bento: Bento, s: Session): Promise<Message[]> => {
  if (s.thread === null || s.chat === null) return [];
  const own = s.owner === null || s.owner === bento.me.id;
  const base = `/v1/team/rooms/${enc(bento.room)}/${own ? '' : `view-as/${enc(s.owner as string)}/`}directs/${enc(s.chat)}`;
  const [page, usage] = await Promise.all([
    mac.get<{ messages: Sent[] }>(`${base}/messages?limit=60&thread=${enc(s.thread)}`),
    mac.get<{ turns: { message: string; cost_usd: number | null }[] }>(`${base}/usage?thread=${enc(s.thread)}`).catch(() => null),
  ]);
  const paid = new Map((usage?.turns ?? []).map((t) => [t.message, t.cost_usd]));
  if (own) mac.send('POST', `${base}/read`, { first: Number.MAX_SAFE_INTEGER, thread: s.thread }).catch(() => undefined);
  return page.messages.map((m) => ({ id: m.id, mine: own ? m.this_mac : false, text: m.text, at: m.created_at, cost: paid.get(m.id) ?? null }))
    .sort((a, b) => a.at.localeCompare(b.at));
};

export const ask = async (mac: Mac, bento: Bento, words: string, repo: string | null): Promise<Session> => {
  if (!bento.agent) throw new Error('This company has no agent yet.');
  const base = `/v1/team/rooms/${enc(bento.room)}`;
  const fresh = { kind: 'chat' as const, title: words, working: true, pinned: false, at: new Date().toISOString(), chat: bento.agent.id, owner: bento.me.id };
  try {
    const made = (await mac.send<{ widget: Widget }>('POST', `${base}/widgets`, { text: words, ...(repo ? { repo } : {}) })).widget;
    return session({ ...fresh, id: made.id, thread: made.open?.thread ?? null, chat: made.open?.chat ?? bento.agent.id });
  } catch (error) {
    if (!missing(error)) throw error;
    const sent = await mac.send<{ thread: string }>('POST', `${base}/directs/${enc(bento.agent.id)}/messages`, { text: words, thread: 'new' });
    return session({ ...fresh, id: `ask:${sent.thread}`, thread: sent.thread });
  }
};

export const reply = (mac: Mac, bento: Bento, s: Session, words: string): Promise<unknown> =>
  mac.send('POST', `/v1/team/rooms/${enc(bento.room)}/directs/${enc(s.chat as string)}/messages`, { text: words, thread: s.thread });

export const add = (mac: Mac, bento: Bento, id: string): Promise<unknown> => mac.send('POST', `/v1/team/rooms/${enc(bento.room)}/widgets`, { add: id });
export const remove = (mac: Mac, bento: Bento, id: string): Promise<unknown> => mac.send('DELETE', `/v1/team/rooms/${enc(bento.room)}/widgets/${id}`, {});
// The order after a session moves to the place of another: down, it comes after that one; up, before it.
export const moved = (order: string[], id: string, to: string): string[] => {
  const at = order.indexOf(to);
  if (id === to || at < 0 || !order.includes(id)) return order;
  const rest = order.filter((other) => other !== id);
  rest.splice(at, 0, id);
  return rest;
};

export const putOrder = (mac: Mac, bento: Bento, order: string[]): Promise<unknown> =>
  mac.send('PUT', `/v1/team/rooms/${enc(bento.room)}/widgets`, { order });

export const toTop = (mac: Mac, bento: Bento, id: string): Promise<unknown> =>
  putOrder(mac, bento, [id, ...bento.sessions.map((s) => s.id).filter((other) => other !== id)]);

export const dollars = (cost: number | null): string => (cost === null ? '' : cost < 0.01 ? '<$0.01' : `$${cost.toFixed(2)}`);

export const ago = (at: string): string => {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
};

export const pictureOf = (mac: Mac, bento: Bento, page: string, size: 'medium' | 'large', dark: boolean): Promise<string> =>
  mac.picture(`/v1/team/rooms/${enc(bento.room)}/widgets/picture?${bento.of.id === bento.me.id ? '' : `member=${enc(bento.of.id)}&`}page=${enc(page)}&size=${size}&appearance=${dark ? 'dark' : 'light'}&scale=2`);

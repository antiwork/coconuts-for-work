import type { Mac } from './mac';

export interface Tile {
  id: string; kind: 'hero' | 'stat' | 'list'; label: string; value?: string; unit?: string; note?: string; aside?: string;
  tone?: string; delta?: { text: string; up: boolean; rise: boolean }; bars?: number[]; count?: number; empty?: string;
  rows?: { title: string; detail: string; urgent: boolean }[];
}

export interface Session {
  id: string;
  kind: 'chat' | 'display' | 'priority' | 'private';
  title: string;
  body: string;
  tiles: Tile[];
  working: boolean;
  unread: number;
  cost: number | null;
  at: string;
  thread: string | null;
  url: string | null;
}

export interface Person { id: string; name: string }

export interface Bento {
  room: string; company: string; agent: Person | null; me: Person; people: Person[]; of: Person; sessions: Session[];
}

export interface Message { id: string; mine: boolean; text: string; at: string; cost: number | null }

interface Room {
  room: string; name: string; state: string; member: string; member_name: string;
  members: { member: string; name: string; bot_only: boolean }[]; bots: { id: string; name: string; direct: boolean }[];
}
interface Thread { id: string; title: string | null; unread: number; typing: number | null; last_message: { this_mac: boolean; text: string; created_at: string } }
interface Widget {
  id: string; kind: 'sessions' | 'top_priority' | 'display'; title: string; as_of: string; page?: string;
}
interface Widgets {
  widgets: Widget[];
  sessions: { items: { title?: string; private?: boolean; state?: string; agent?: string; chat?: string; thread?: string; at?: string }[] };
  top_priority: { state: string; as_of: string | null; title?: string; url?: string };
  displays: { key: string; title: string; updated_at: string; tiles: Tile[] }[];
}
interface Spend { chats?: { kind: string; thread?: string; cost_usd: number }[] }

const enc = encodeURIComponent;
const session = (fields: Partial<Session> & Pick<Session, 'id' | 'kind' | 'title'>): Session =>
  ({ body: '', tiles: [], working: false, unread: 0, cost: null, at: '', thread: null, url: null, ...fields });

const fromWidgets = (found: Widgets, own: boolean): Session[] => {
  const out: Session[] = [];
  for (const widget of found.widgets) {
    if (widget.kind === 'top_priority' && found.top_priority.state === 'ok' && found.top_priority.title) {
      const top = found.top_priority;
      out.push(session({ id: widget.id, kind: 'priority', title: 'Top priority', body: top.title ?? '', url: top.url ?? null, at: top.as_of ?? '' }));
    } else if (widget.kind === 'display') {
      const display = found.displays.find((d) => d.key === widget.page);
      if (display && display.tiles.length > 0) out.push(session({ id: widget.id, kind: 'display', title: display.title, tiles: display.tiles, at: display.updated_at }));
    } else if (widget.kind === 'sessions' && !own) {
      found.sessions.items.forEach((item, i) => out.push(session({
        id: `session:${i}`, kind: 'private', title: item.private ? 'A private session' : item.title ?? item.agent ?? 'A session', working: item.state !== 'waiting', at: item.at ?? '',
      })));
    }
  }
  return out;
};

export const loadBento = async (mac: Mac, member: string | null): Promise<Bento> => {
  const rooms = (await mac.get<{ rooms: Room[] }>('/v1/team/rooms', { 'X-Coconut-Team': 'direct' })).rooms;
  const room = rooms.find((r) => r.state === 'active');
  if (!room) throw new Error('Your Mac is in no company yet.');
  const base = `/v1/team/rooms/${enc(room.room)}`;
  const me: Person = { id: room.member, name: room.member_name };
  const people = room.members.filter((m) => !m.bot_only).map((m) => ({ id: m.member, name: m.name }));
  const bot = room.bots.find((b) => b.direct) ?? null;
  const agent = bot && { id: bot.id, name: bot.name };
  const bento = { room: room.room, company: room.name, agent, me, people };
  const other = member !== null && member !== me.id ? people.find((p) => p.id === member) : undefined;
  if (other) {
    await mac.send('POST', `${base}/view-as`, { member: other.id });
    const found = await mac.get<Widgets>(`${base}/widgets?member=${enc(other.id)}`);
    return { ...bento, of: other, sessions: fromWidgets(found, false) };
  }
  const [threads, widgets, spend] = await Promise.all([
    agent ? mac.get<{ threads: Thread[] }>(`${base}/directs/${enc(agent.id)}/threads`).then((t) => t.threads) : Promise.resolve([]),
    mac.get<Widgets>(`${base}/widgets`).catch(() => null),
    mac.get<Spend>(`${base}/spend?range=month&tz=${-new Date().getTimezoneOffset()}`).catch(() => null),
  ]);
  const costs = new Map((spend?.chats ?? []).filter((c) => c.kind === 'direct' && c.thread).map((c) => [c.thread as string, c.cost_usd]));
  const chats = threads.map((t) => session({
    id: `chat:${t.id}`, kind: 'chat', thread: t.id, title: t.title ?? (t.id === 'main' ? agent?.name ?? 'Agent' : t.last_message.text),
    body: t.last_message.this_mac ? '' : t.last_message.text, working: t.typing !== null, unread: t.unread, cost: costs.get(t.id) ?? null, at: t.last_message.created_at,
  }));
  const fixed = widgets ? fromWidgets(widgets, true) : [];
  const busy = chats.filter((c) => c.working || c.unread > 0);
  return { ...bento, of: me, sessions: [...busy, ...fixed, ...chats.filter((c) => !busy.includes(c))] };
};

interface Sent { id: string; this_mac: boolean; text: string; created_at: string }

export const loadMessages = async (mac: Mac, bento: Bento, thread: string): Promise<{ messages: Message[]; cost: number | null; working: boolean }> => {
  if (!bento.agent) return { messages: [], cost: null, working: false };
  const base = `/v1/team/rooms/${enc(bento.room)}/directs/${enc(bento.agent.id)}`;
  const [page, usage, threads] = await Promise.all([
    mac.get<{ messages: Sent[] }>(`${base}/messages?limit=60&thread=${enc(thread)}`),
    mac.get<{ cost_usd: number; cost_known: boolean; turns: { message: string; cost_usd: number | null }[] }>(`${base}/usage?thread=${enc(thread)}`).catch(() => null),
    mac.get<{ threads: Thread[] }>(`${base}/threads`).catch(() => null),
  ]);
  const paid = new Map((usage?.turns ?? []).map((t) => [t.message, t.cost_usd]));
  const messages = page.messages.map((m) => ({ id: m.id, mine: m.this_mac, text: m.text, at: m.created_at, cost: paid.get(m.id) ?? null }))
    .sort((a, b) => a.at.localeCompare(b.at));
  mac.send('POST', `${base}/read`, { first: Number.MAX_SAFE_INTEGER, thread }).catch(() => undefined);
  return { messages, cost: usage && usage.turns.length > 0 ? usage.cost_usd : null, working: (threads?.threads.find((t) => t.id === thread)?.typing ?? null) !== null };
};

export const say = async (mac: Mac, bento: Bento, thread: string | null, words: string): Promise<string> => {
  if (!bento.agent) throw new Error('This company has no agent yet.');
  const sent = await mac.send<{ thread?: string }>('POST', `/v1/team/rooms/${enc(bento.room)}/directs/${enc(bento.agent.id)}/messages`, { text: words, thread: thread ?? 'new' });
  return sent.thread ?? thread ?? 'main';
};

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

import type { Mac } from './mac';

export interface Tile {
  id: string; kind: 'hero' | 'stat' | 'list'; label: string; value?: string; unit?: string; note?: string; aside?: string;
  tone?: string; delta?: { text: string; up: boolean; rise: boolean }; bars?: number[]; count?: number; empty?: string;
  rows?: { title: string; detail: string; urgent: boolean }[];
}

export interface Person { id: string; name: string }

export interface Session {
  id: string;
  title: string;
  question?: string;
  repo?: string | null;
  line?: string;
  display?: { tiles: Tile[] } | null;
  picture?: boolean;
  state: 'working' | 'ready' | 'failed';
  waiting?: boolean;
  reason?: string;
  pinned: boolean;
  cost?: { cost_usd: number; turns: number; cost_known?: boolean; cost_estimated?: boolean; no_price_turns?: number } | null;
  as_of: string;
  shown_at?: string | null;
  by?: { member: string; name: string };
  url?: string;
  active?: { id: string; title: string }[];
  history?: { question: string; answer: string }[];
}

export interface Bento {
  viewUntil?: number;
  idle?: Session;
  companyId: string; company: string; agent: Person | null; me: Person; people: Person[]; of: Person; sessions: Session[];
}

interface Snapshot {
  room: string; name: string; agent: Person | null; me: Person; people: Person[]; member: string; member_name: string;
  view_seconds?: number; widgets: Session[];
}

const enc = encodeURIComponent;
const pathOf = (id: string) => `/v1/sessions/${enc(id)}`;

// What a widget says while its request is open: no agent has taken it yet, or one works on it.
export const busyText = (s: Session): string => s.waiting ? 'Waiting for the agent…' : 'Working…';

export const loadBento = async (mac: Mac, member: string | null): Promise<Bento> => {
  const start = Date.now();
  const found = await mac.get<Snapshot>(`/v1/bento${member ? `?member=${enc(member)}` : ''}`);
  const { me, agent, people, widgets } = found;
  const idle = widgets.find((s) => s.active?.length === 0);
  return {
    companyId: found.room, company: found.name, of: { id: found.member, name: found.member_name }, agent, me, people, idle,
    sessions: widgets.filter((s) => s !== idle && (s.id !== 'top-priority' || s.line)),
    viewUntil: start + (found.view_seconds ?? 0) * 1000,
  };
};

export const loadSession = (mac: Mac, id: string): Promise<Session> => mac.get(pathOf(id));

export const loadRepos = async (mac: Mac, companyId: string): Promise<string[]> => {
  const listed = await mac.get<{ repos: { repo: string }[] }>(`/v1/team/rooms/${enc(companyId)}/repos`);
  return listed.repos.map((item) => item.repo);
};

export const ask = async (mac: Mac, words: string, repo: string | null = null): Promise<Session> =>
  (await mac.send<{ widget: Session }>('POST', '/v1/bento', { text: words, ...(repo ? { repo } : {}) })).widget;

export const changeSession = (mac: Mac, id: string, words: string): Promise<Session> =>
  mac.send('POST', pathOf(id), { text: words });

export const add = (mac: Mac, id: string): Promise<unknown> => mac.send('POST', '/v1/bento', { add: id });
export const remove = (mac: Mac, id: string): Promise<unknown> => mac.send('DELETE', `/v1/bento/${enc(id)}`, {});

export const moved = (order: string[], id: string, to: string): string[] => {
  const at = order.indexOf(to);
  if (id === to || at < 0 || !order.includes(id)) return order;
  const rest = order.filter((other) => other !== id);
  rest.splice(at, 0, id);
  return rest;
};

export const putOrder = (mac: Mac, order: string[]): Promise<unknown> => mac.send('PUT', '/v1/bento', { order });

export const toTop = (mac: Mac, bento: Bento, id: string): Promise<unknown> =>
  putOrder(mac, [id, ...bento.sessions.map((s) => s.id).filter((other) => other !== id)]);

export const dollars = (cost: Session['cost']): string => {
  if (!cost?.turns || cost.cost_known === false) return '';
  const value = cost.cost_usd;
  const amount = value === 0 ? '$0.00' : value < 0.01 ? '<$0.01' : `$${value.toFixed(2)}`;
  const shown = cost.cost_estimated ? `≈${amount}` : amount;
  return cost.no_price_turns ? `${shown} (partial)` : shown;
};

export const ago = (at: string): string => {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
};

export const pictureOf = (mac: Mac, id: string, size: 'small' | 'medium' | 'large', dark: boolean, scale = 2): Promise<string> =>
  mac.picture(`${pathOf(id)}/picture?size=${size}&appearance=${dark ? 'dark' : 'light'}&scale=${scale}`);

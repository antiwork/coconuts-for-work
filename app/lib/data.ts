import type { Mac } from './mac';

export interface Tile {
  id: string; kind: 'hero' | 'stat' | 'list'; label: string; value?: string; unit?: string; note?: string; aside?: string;
  tone?: string; note_tone?: string; delta?: { text: string; up: boolean; rise: boolean; label?: string }; bars?: number[];
  count?: number; empty?: string;
  rows?: { title: string; detail: string; urgent: boolean; note?: string; url?: string }[];
}

export interface Display { accent?: string; tiles: Tile[] }

// `signed_in` is false for a member with no device that has the app. An older server does not send it.
export interface Person { id: string; name: string; signed_in?: boolean }

export type Size = 'small' | 'medium' | 'large';

export interface Session {
  size?: Size;
  id: string;
  title: string;
  question?: string;
  line?: string;
  display?: Display | null;
  picture?: boolean;
  first_view?: Display; // What the list shows in place of the page.
  state: 'working' | 'ready' | 'failed';
  reason?: string;
  pinned: boolean;
  as_of: string;
  shown_at?: string | null;
  by?: { member: string; name: string };
  history?: { question: string; answer: string }[];
}

export interface Bento {
  vision?: string; values?: string;
  companyId: string; company: string; agent: Person | null; me: Person; people: Person[]; sessions: Session[];
}

interface Snapshot {
  vision?: string; values?: string;
  room: string; name: string; agent: Person | null; me: Person; people?: Person[]; widgets: Session[];
}

const enc = encodeURIComponent;
const pathOf = (id: string) => `/v1/sessions/${enc(id)}`;

// The member's own list, or the list of another member of the company. `people` is everybody else who has a list.
export const loadBento = async (mac: Mac, member?: string): Promise<Bento> => {
  const found = await mac.get<Snapshot>('/v1/bento' + (member ? `?member=${enc(member)}` : ''));
  const { me, agent, widgets, people = [] } = found;
  return {
    vision: found.vision, values: found.values,
    companyId: found.room, company: found.name, agent, me, people, sessions: widgets,
  };
};

// The widgets of a list that are on the Home Screen. A choice there with no id shows the first of the list.
export const onHomeScreen = (sessions: Session[], choices: { id: string }[]): Session[] =>
  sessions.filter((s, i) => choices.some(({ id }) => (id ? id === s.id : i === 0)));

// Whether this person has connected an agent. Only their own entry lists its devices.
export const hasAgent = async (mac: Mac): Promise<boolean> => {
  const { people } = await mac.get<{ people: { paired?: { agent: boolean }[] }[] }>('/v1/people');
  return people.some(({ paired = [] }) => paired.some(({ agent }) => agent));
};

export const loadSession = (mac: Mac, id: string): Promise<Session> => mac.get(pathOf(id));

export const add = (mac: Mac, id: string): Promise<unknown> => mac.send('POST', '/v1/bento', { add: id });
export const remove = (mac: Mac, id: string): Promise<unknown> => mac.send('DELETE', `/v1/bento/${enc(id)}`, {});

export const resize = (mac: Mac, id: string, size: Size): Promise<unknown> => mac.send('PUT', `/v1/bento/${enc(id)}`, { size });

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

export const ago = (at: string): string => {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
};

// When a widget last refreshed, for the list.
export const updated = (s: Session): string => {
  const when = ago((s.shown_at === undefined ? s.as_of : s.shown_at) ?? '');
  return !when ? 'No update yet' : when === 'now' ? 'Updated just now' : `Updated ${when} ago`;
};

const drawing = new WeakMap<Mac, Map<string, Promise<string>>>();

export const pageOf = async (mac: Mac, id: string): Promise<string> => (await mac.get<{ html: string }>(pathOf(id) + '/html')).html;

export const pictureOf = (mac: Mac, session: Session, size: Size, dark: boolean, scale = 2): Promise<string> => {
  const path = `${pathOf(session.id)}/picture?size=${size}&appearance=${dark ? 'dark' : 'light'}&scale=${scale}`;
  const key = path + session.as_of;
  const pending = drawing.get(mac) ?? new Map<string, Promise<string>>();
  drawing.set(mac, pending);
  const existing = pending.get(key);
  if (existing) return existing;
  const image = mac.picture(path).finally(() => pending.delete(key));
  pending.set(key, image);
  return image;
};

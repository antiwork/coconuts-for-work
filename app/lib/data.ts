import type { Mac } from './mac';

interface Figure {
  value?: string; unit?: string; note?: string; note_tone?: string; bars?: number[]; before?: number[];
  delta?: { text: string; up: boolean; rise: boolean; label?: string };
}
// `due` is a day.
export interface Row { title: string; detail: string; urgent: boolean; note?: string; url?: string; due?: string }
// One part of a number. `level`, from 0 to 1, is how full its bar is.
export interface Part { label: string; value?: string; level?: number; state?: keyof typeof STATES }
// The word for the state of a part, on the widget and for a person who hears it. Shapes.swift and strings.xml have the same words.
export const STATES = { good: 'Up', bad: 'Failed', done: 'Done', now: 'Doing', todo: 'To do' };
// The parts for a place that has room for some of them. A problem is never the one that is left out.
export const partsIn = (parts: Part[], most: number): Part[] => {
  const rank = ({ state }: Part) => state === 'bad' ? 0 : state === 'now' ? 1 : state === 'todo' ? 2 : state === 'done' ? 4 : 3;
  return parts.length <= most ? parts : [...parts].sort((a, b) => rank(a) - rank(b)).slice(0, most);
};
// The rows for a place of this height. An urgent one gets its room first, and those that are shown keep their order.
export const rowsIn = <T extends { urgent?: boolean }>(rows: T[], space: number, need: (row: T, shown: T[]) => number): T[] => {
  const shown: T[] = [];
  for (const row of [...rows].sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent))) {
    const high = need(row, shown);
    if (high > space) break;
    space -= high;
    shown.push(row);
  }
  return rows.filter((row) => shown.includes(row));
};
// `tasks`: the rows are things to do. `periods`: the same number over other times. `squares`: one square is one thing.
export interface Tile extends Figure {
  id: string; kind: 'hero' | 'stat' | 'list'; label: string; aside?: string; tone?: string;
  periods?: (Figure & { label: string })[]; squares?: { label: string; value: number }[];
  text?: boolean; level?: number; parts?: Part[]; // `text`: the value is a sentence.
  count?: number; empty?: string; tasks?: boolean; rows?: Row[];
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
  home_view?: Display; // What the Home Screen shows of a page with no `first_view`: its words as rows.
  accent?: string; // Its color. An older server does not send it.
  still?: boolean; // Nothing keeps it current.
  state: 'working' | 'ready' | 'failed';
  reason?: string;
  pinned: boolean;
  as_of: string;
  shown_at?: string | null;
  by?: { member: string; name: string }; // Who asked for it.
  author?: { member: string; name: string }; // Who keeps it current, when that is another one.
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

// The rows of a list, and how many things it counts: the server sends up to 25 rows.
export const listOf = ({ rows = [], count = rows.length }: Tile) => ({ rows, count });

const DAY = 86_400_000;
// Who draws for a person in another time zone sets this clock to theirs (connector/pictures.tsx).
export const clock = { now: () => new Date() };
// A due day beside today where the phone is. "Due soon" is today or tomorrow, and a day before today is "Late".
export const dueOf = (due = '', now = clock.now()) => {
  const at = /^\d{4}-\d\d-\d\d$/.test(due) ? Date.parse(due) : NaN;
  if (Number.isNaN(at)) return null;
  const days = Math.round((at - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
  const [week, day, month] = new Date(at).toUTCString().split(/[, ]+/), number = String(Number(day));
  // Below the number of a day in another month stands the month, because a weekday alone could mean this month.
  return { word: days < 0 ? 'Late' : days < 2 ? 'Due soon' : '', date: `${week}, ${month} ${number}`, number, below: days < 0 || days > 27 ? month : week };
};

const COLORS = ['green', 'teal', 'blue', 'violet', 'pink', 'orange'] as const, STEADY = ['blue', 'orange', 'violet', 'teal', 'pink'] as const;
export type ColorName = (typeof COLORS)[number] | 'gray';

// The color of a widget. A task list is gray. Any other widget has the color
// that the server keeps for it, or one that its ID always gives. What a widget says never changes its color.
export const colorOf = ({ id, accent, display, first_view = display ?? undefined }: Pick<Session, 'id' | 'accent' | 'display' | 'first_view'>): ColorName => {
  const lead = first_view?.tiles[0], named = accent ?? first_view?.accent;
  if (lead?.tasks) return 'gray';
  return COLORS.find((color) => color === named)
    ?? STEADY[Array.from(id).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7) % STEADY.length];
};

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

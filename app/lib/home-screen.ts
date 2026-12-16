// Home Screen widgets (docs/app.md, Home Screen widgets). A widget on the Home Screen cannot reach the Mac: the tunnel
// and its keys live in the app. So each time the app reads the own bento, it gives the native widgets what each thing
// of the bento shows: its title, a line of text, the time, and for a page of any HTML the pictures that the Mac draws
// (`GET .../widgets/picture`) in each pinned size and both appearances. The native side keeps them in the App Group of the app
// (iPhone) or in its files (Android) and asks the system to draw the widgets again. The person picks which thing of
// the bento a widget shows when adding it; a tap opens it in the app (`coconut://widget/<id>`).
import type { Choice, Shelf } from '../modules/coconut-widgets';
import type { Bento, Session, Tile } from './data';
import type { Mac } from './mac';

export const SIZES = ['small', 'medium', 'large'] as const;
export const APPEARANCES = ['light', 'dark'] as const;
type Size = (typeof SIZES)[number];
type Appearance = (typeof APPEARANCES)[number];

export interface Item {
  id: string;
  kind: Session['kind'];
  title: string;
  line: string;
  at: string;
  url: string;
  // `<size>-<appearance>` -> the file of the picture, for a page that shows as a picture.
  pictures: Record<string, string>;
}

const LINE = 280;
const LINK = /^coconut:\/\/widget\/([^/?#]+)/;

export const linkOf = (id: string): string => `coconut://widget/${encodeURIComponent(id)}`;
export const idOfLink = (url: string): string | null => {
  const found = LINK.exec(url);
  if (!found) return null;
  try {
    return decodeURIComponent(found[1]);
  } catch {
    return null;
  }
};

const tileLine = (tile: Tile): string => {
  if (tile.kind === 'list') return [tile.label, ...(tile.rows ?? []).slice(0, 3).map((row) => row.title)].join('\n');
  return [tile.label, [tile.value, tile.unit].filter(Boolean).join(' '), tile.note ?? ''].filter((part) => part !== '').join(': ');
};

// What a widget shows of a session when it has no picture: the words of the answer, or the first tiles.
export const lineOf = (s: Session): string => {
  const text = s.tiles.length > 0 ? s.tiles.slice(0, 3).map(tileLine).join('\n') : s.body;
  const flat = text.replace(/[ \t]+/g, ' ').trim();
  return flat.length > LINE ? `${flat.slice(0, LINE - 1)}…` : flat;
};

// A name for a file that a picture can take: the id, safe for a file system, and a hash of the id and its time, so a
// new version of the page is a new file and an unchanged one is not fetched again.
const hash = (text: string): string => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
};
export const pictureName = (s: Session, size: Size, appearance: Appearance): string =>
  `${s.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)}-${hash(`${s.id}\n${s.page}\n${s.at}`)}-${size}-${appearance}.png`;

export const widgetSessions = (bento: Bento): Session[] => bento.idle ? [...bento.sessions, bento.idle] : bento.sessions;

export const itemsOf = (bento: Bento): Item[] => widgetSessions(bento).map((s) => ({
  id: s.id,
  kind: s.kind,
  title: s.kind === 'priority' ? s.body || s.title : s.title,
  line: s.kind === 'priority' ? 'Top priority' : lineOf(s),
  at: s.at,
  url: linkOf(s.id),
  pictures: s.page === null ? {} : Object.fromEntries(SIZES.flatMap((size) => APPEARANCES.map((appearance) => [`${size}-${appearance}`, pictureName(s, size, appearance)]))),
}));

const pictureOf = (mac: Mac, bento: Bento, page: string, size: Size, appearance: Appearance, scale: number): Promise<string> =>
  mac.picture(`/v1/team/rooms/${encodeURIComponent(bento.room)}/widgets/picture?page=${encodeURIComponent(page)}&size=${size}&appearance=${appearance}&scale=${scale}`);

// Gives the native widgets the own bento. Only the own bento: a widget shows what the member chose for themself.
// A picture that the Mac cannot draw leaves that widget with its line of text. `shelf` is the native side
// (modules/coconut-widgets), null on the web; `scale` the pixels of a point of the screen (1 to 3).
// A refresh can finish after the next one, or after an unpair. Only the latest can write.
let revision = 0;
export const widgetRevision = () => revision;
let writing = Promise.resolve();
let lastShown = '';

const write = (shelf: Shelf, json: string, pictures: Record<string, string>): Promise<void> => {
  const next = writing.then(() => shelf.save(json, pictures));
  writing = next.catch(() => undefined);
  return next;
};

export const clearWidgets = async (shelf: Shelf | null): Promise<void> => {
  revision++;
  lastShown = '';
  // An empty snapshot also removes the old PNGs and redraws every widget.
  if (shelf) await write(shelf, JSON.stringify({ company: '', as_of: '', items: [] }), {});
};
export const publish = async (mac: Mac, bento: Bento, shelf: Shelf | null, scale: number, choices?: Choice[]): Promise<void> => {
  if (shelf === null || bento.of.id !== bento.me.id || !bento.kept) return;
  const current = ++revision;
  await writing; // A pending clear can remove a cached picture.
  if (current !== revision) return;
  // A failed system lookup must not block text updates or evict cached images.
  const pinned = choices ?? await shelf.configured?.().catch(() => null);
  const items = itemsOf(bento);
  const pictures: Record<string, string> = {};
  for (const [i, s] of bento.sessions.entries()) {
    if (s.page === null) continue;
    const item = items[i];
    for (const [key, name] of Object.entries(item.pictures)) {
      if (current !== revision) return;
      const [size, appearance] = key.split('-') as [Size, Appearance];
      if (pinned && !pinned.some((widget) => widget.size === size && (widget.id ? widget.id === s.id : i === 0))) {
        delete item.pictures[key];
        continue;
      }
      if (shelf.has(name)) continue;
      if (pinned === null) {
        delete item.pictures[key];
        continue;
      }
      try {
        pictures[name] = (await pictureOf(mac, bento, s.page, size, appearance, scale)).replace(/^data:image\/png;base64,/, '');
      } catch {
        delete item.pictures[key];
      }
    }
  }
  // The app reads the bento on each change; the widgets are drawn again only when what they show changed.
  if (current !== revision) return;
  const shown = JSON.stringify({ company: bento.company, items });
  if (shown === lastShown && Object.keys(pictures).length === 0) return;
  lastShown = '';
  await write(shelf, JSON.stringify({ company: bento.company, as_of: new Date().toISOString(), items }), pictures);
  if (current === revision) lastShown = shown;
};

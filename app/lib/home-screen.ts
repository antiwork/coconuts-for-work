import type { Choice, Shelf } from '../modules/coconut-widgets';
import { dueOf, listOf, partsIn, pictureOf, STATES, type Bento, type Session, type Tile } from './data';
import { Unpaired, appAddress, type Mac } from './mac';

export const SIZES = ['small', 'medium', 'large'] as const;
export const APPEARANCES = ['light', 'dark'] as const;
type Size = (typeof SIZES)[number];
type Appearance = (typeof APPEARANCES)[number];

export interface Item {
  id: string;
  kind: 'session';
  size: Size;
  title: string;
  line: string;
  at: string;
  caption: string;
  url: string;
  // What the widget of the phone draws, as `Face` of lib/tiles.tsx does.
  accent?: string;
  tiles?: Tile[];
  // `<size>-<appearance>` -> the file of the picture, for an HTML display.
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

// Leave room for counts. A long word without spaces or hyphens needs a tighter limit.
const countTitle = (title: string, rows: NonNullable<Tile['rows']>): string => {
  const chars = Array.from(title);
  const canWrap = /[\s-]/.test(title);
  if (chars.length <= (canWrap ? 18 : 12)) return title;
  const first = chars.slice(0, canWrap ? 8 : 3).join('');
  const last = chars.slice(canWrap ? -5 : -3).join('');
  const peers = rows.filter((row) => row.title !== title && row.title.startsWith(first) && row.title.endsWith(last));
  if (!peers.length) return `${first}…${last}`;
  // Keep a short part around the first difference when both ends match.
  const middle = Array.from(title.slice(first.length, -last.length));
  const difference = middle.findIndex((_, i) => {
    const prefix = first + middle.slice(0, i + 1).join('');
    return peers.every((row) => !row.title.startsWith(prefix));
  });
  const start = Math.max(0, Math.min(middle.length - 10, difference - 2));
  return `…${middle.slice(start, start + 10).join('')}…`;
};

const tileLine = (tile: Tile): string => {
  if (tile.tasks) {
    // The date itself, because these words can stay on a Home Screen past midnight, and "Due soon" would then be wrong.
    const { rows, count } = listOf(tile), dated = rows.slice(0, 3).map((row) => [dueOf(row.due)?.date, row.title].filter(Boolean).join(': '));
    return count > 0 ? [`${count} need${count === 1 ? 's' : ''} you`, ...dated].join('\n') : tile.empty ?? 'Nothing to do';
  }
  if (tile.kind === 'list') {
    const rows = (tile.rows ?? []).slice(0, 3).map((row) => row.title);
    return [tile.label, ...(rows.length ? rows : [tile.empty ?? 'Nothing yet'])].join('\n');
  }
  const value = [tile.value, tile.unit].filter(Boolean).join(' ');
  const label = [tile.label, tile.periods?.[0]?.label].filter(Boolean).join(', '), groups = tile.squares ?? [];
  // One group is the number itself.
  return [[label, value].filter(Boolean).join(': '), tile.note, groups.length > 1 && groups.map((one) => `${one.label} ${one.value}`).join(', '),
    partsIn(tile.parts ?? [], 3).map(({ label: name, value: is, state }) => [name, (state === 'bad' || !is) && state && STATES[state] !== is && STATES[state], is].filter(Boolean).join(' ')).join(', ')].filter(Boolean).join('\n');
};

const countOf = (text = ''): number =>
  /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) ? Number(text.replace(/,/g, '')) : NaN;

// A bare issue number can match the total. Require a "By …" label for a breakdown.
const breakdownLine = (total: Tile, list?: Tile): string | undefined => {
  if (total.kind === 'list' || list?.kind !== 'list' || !/^by\s+\S/i.test(list.label)) return;
  const rows = list.rows ?? [];
  const value = countOf(total.value);
  const sum = rows.reduce((n, row) => n + countOf(row.detail), 0);
  if (!rows.length || !Number.isSafeInteger(value) || !Number.isSafeInteger(sum)) return;
  // The service sends up to 25 rows and counts all of them.
  const partial = (list.count ?? rows.length) > rows.length;
  if (sum > value || (!partial && sum !== value)) return;

  const separator = '\u2009·\u2009';
  const heading = [tileLine(total), list.label].filter(Boolean).join(separator);
  // Put the count first so the widget can wrap a full name without hiding the count.
  if (rows.length === 1) return `${heading}\n${rows[0].detail}${separator}${rows[0].title}`;
  const visible = rows.slice(0, 3);
  const counts = visible.map(({ title, detail }) => `${countTitle(title, visible)}:\u202f${detail}`).join(', ');
  return heading + separator + counts;
};

// What a widget shows of a session when it has no picture: the words of the answer, or the first tiles.
export const lineOf = (s: Session): string => {
  const tiles = (s.first_view ?? s.display)?.tiles ?? [];
  const limit = s.size === 'small' ? 1 : s.size === 'large' ? 4 : 3;
  const lines: string[] = [];
  for (let i = 0; i < tiles.length && i < limit; i++) {
    // The bento and Home Screen sizes can differ. Keep a total and its counts together.
    const breakdown = breakdownLine(tiles[i], tiles[i + 1]);
    lines.push(breakdown ?? tileLine(tiles[i]));
    if (breakdown) i++;
  }
  const text = lines.length ? lines.join('\n') : s.reason || s.line || (s.state === 'working' ? 'Working…' : '');
  const flat = text.replace(/[ \t]+/g, ' ').trim();
  return flat.length > LINE ? `${flat.slice(0, LINE - 1)}…` : flat;
};

// A name for a file that a picture can take: the id, safe for a file system, and a hash of the id and its time, so a
// new version of the display is a new file and an unchanged one is not fetched again.
const hash = (text: string): string => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
};
export const pictureName = (s: Session, size: Size, appearance: Appearance): string =>
  `${s.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)}-${hash(`${s.id}\n${s.as_of}`)}-${size}-${appearance}.png`;

// The first view without what no size of a widget shows. An address that is not https opens nothing. A list keeps all its rows,
// because a person goes through them on the Home Screen.
const tilesOf = (s: Session): Pick<Item, 'accent' | 'tiles'> => {
  const first = s.first_view ?? s.display ?? s.home_view;
  return !first?.tiles.length ? {} : { accent: s.accent ?? first.accent, tiles: first.tiles.map(({ aside, rows, ...tile }) => !rows ? tile : {
    ...tile, count: tile.count ?? rows.length,
    rows: rows.map(({ title, detail, urgent, url, due }) => ({ title, detail, urgent, ...(url?.startsWith('https://') && { url }), ...(due && { due }) })),
  }) };
};

export const itemsOf = (bento: Bento): Item[] => bento.sessions.map((s) => ({
  id: s.id,
  kind: 'session',
  size: s.size ?? 'medium',
  title: s.title,
  line: lineOf(s),
  at: s.shown_at === undefined ? s.as_of : s.shown_at ?? '',
  caption: (s.shown_at && (s.state === 'working' ? 'Refreshing…' : s.state === 'failed' ? 'Update failed' : '')) || '',
  url: linkOf(s.id),
  ...tilesOf(s),
  pictures: !s.picture ? {} : Object.fromEntries(SIZES.flatMap((size) => APPEARANCES.map((appearance) => [`${size}-${appearance}`, pictureName(s, size, appearance)]))),
}));

// Gives the native widgets the member's list: a widget shows what the member chose for themself.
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

// The iPhone widgets read a hosted company with a key that opens only this list, and never with the key of the pairing.
// The part after `#` stays on the phone: another member of the same company needs another key.
let reader = '', asked = '';
const giveKey = async (mac: Mac, bento: Bento, shelf: Shelf): Promise<void> => {
  const address = reader = mac.hosted ? `${appAddress}/company/${bento.companyId}/v1/home-screen#${bento.me.id}` : '';
  if (shelf.key?.(address) !== false || !address || asked === address) return;
  asked = address;
  try {
    const { key } = await mac.send<{ key: string }>('POST', '/v1/device/widget-key', {});
    if (reader !== address || shelf.key(address, key)) asked = ''; // A phone that cannot keep a key is not asked again until the next start.
  } catch (error) {
    if ((error as { status?: number }).status !== 404) asked = ''; // An older server has no such key.
  }
};

export const clearWidgets = async (shelf: Shelf | null): Promise<void> => {
  revision++;
  lastShown = reader = '';
  shelf?.key?.('');
  // An empty snapshot also removes the old PNGs and redraws every widget.
  if (shelf) await write(shelf, JSON.stringify({ company: '', as_of: '', items: [] }), {});
};
export const publish = async (mac: Mac, bento: Bento, shelf: Shelf | null, scale: number, choices?: Choice[]): Promise<void> => {
  if (shelf === null) return;
  const current = ++revision;
  void giveKey(mac, bento, shelf);
  await writing; // A pending clear can remove a cached picture.
  if (current !== revision) return;
  // A failed system lookup must not block text updates or evict cached images.
  const pinned = choices ?? await shelf.configured?.().catch(() => null);
  const items = itemsOf(bento);
  const queue: (() => Promise<void>)[] = [];
  const pictures: Record<string, string> = {};
  for (const [i, s] of bento.sessions.entries()) {
    if (!s.picture) continue;
    const item = items[i];
    if (mac.hosted) item.pictures = {}; // No Mac draws the page for the Home Screen, so it shows `home_view`.
    for (const [key, name] of Object.entries(item.pictures)) {
      if (current !== revision) return;
      const [size, appearance] = key.split('-') as [Size, Appearance];
      if (pinned && !pinned.some((widget) => (widget.size || item.size) === size && (widget.id ? widget.id === s.id : i === 0))) {
        delete item.pictures[key];
        continue;
      }
      if (shelf.has(name)) continue;
      if (pinned === null) {
        delete item.pictures[key];
        continue;
      }
      queue.push(async () => {
        try {
          pictures[name] = (await pictureOf(mac, s, size, appearance === 'dark', scale)).replace(/^data:image\/png;base64,/, '');
        } catch {
          delete item.pictures[key];
        }
      });
    }
  }
  const save = async () => {
    if (current !== revision) return;
    const shown = JSON.stringify([bento.companyId, bento.company, items.map((item, i) =>
      bento.sessions[i].pinned && bento.sessions[i].shown_at === undefined ? { ...item, at: '' } : item)]);
    if (shown === lastShown && !Object.keys(pictures).length) return;
    lastShown = '';
    await write(shelf, JSON.stringify({ company: bento.company, as_of: new Date().toISOString(), items }), { ...pictures });
    if (current === revision) lastShown = shown;
  };
  if (queue.length) {
    if (pinned) await save();
    const draw = async () => {
      while (current === revision && queue.length) await queue.shift()!();
    };
    await Promise.all([draw(), draw()]);
  }
  await save();
};

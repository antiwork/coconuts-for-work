import { digest, Refused } from './access';

type Row = Record<string, unknown>;
export interface Display { accent: string; tiles: Row[] }
// `first`: the tiles of `first_view`, which stand for a page in the list.
export interface Content { display?: Display; html?: string; first?: Display }

// The rules of a widget's tiles and named values. tests/tiles.json holds the cases. The retired Mac service kept the same rules.
const TILES = 12, BARS = 30, SQUARES = 30, PARTS = 8, ROWS = 25, TEXT = 80, NOTE = 240, LINK = 500, SLOTS = 128, LIMIT = 16 * 1024, PAGE = 1024 * 1024;
// The colors of a widget, in the order that a new one takes a free one.
export const ACCENTS = ['green', 'teal', 'blue', 'violet', 'pink', 'orange'];
const STEADY = ['blue', 'orange', 'violet', 'teal', 'pink'];
// The color that the apps give a widget with none, always the same for its ID. `colorOf` of lib/data.ts has the same sum.
export const steady = (id: string) => STEADY[Array.from(id).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7) % STEADY.length];
const slot = /^\{\{([A-Za-z_][A-Za-z_0-9]{0,63})\}\}$/;
const slots = /\{\{([A-Za-z_][A-Za-z_0-9]{0,63})\}\}/g;
// Comments, styles and tags. Each part also ends with the page, so a page that leaves one open takes no more time.
const markup = /<!--[^]*?(?:-->|$)|<style\b[^]*?(?:<\/style\s*>|$)|<[!?/a-z](?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^"'>]+)*(?:>|$)/gi;
const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;', '-': '&#45;' };

const record = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function line(value: unknown, most = TEXT) {
  const clean = typeof value === 'string' || number(value) ? String(value).split(/\s+/).filter(Boolean).join(' ') : '';
  const letters = [...clean];
  return letters.length <= most ? clean : letters.slice(0, most - 1).join('').trimEnd() + '…';
}

// What an app from before December 28, 2026 does not know. One named value gives each of WHOLE as a whole.
const WHOLE = ['periods', 'squares', 'before', 'parts'], NEW = [...WHOLE, 'tasks', 'text', 'level'];

// The day of a row. A phone counts the days to it, so a date that does not exist must not reach one.
function day(given: unknown) {
  if (given === undefined || given === '') return;
  const at = typeof given === 'string' && /^\d{4}-\d\d-\d\d$/.test(given) ? Date.parse(given + 'T00:00:00Z') : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== given)
    throw new Refused('Give due as a real date like 2027-03-04, or leave it out when there is no date.');
  return given as string;
}

// The nearest date first, no date last.
export const sooner = (a?: unknown, b?: unknown) => a === b ? 0 : !b || (!!a && String(a) < String(b)) ? -1 : 1;

// An address that a tap can open.
export const opens = (url: unknown): url is string => typeof url === 'string' && [...url].length <= LINK && /^https:\/\/[A-Za-z0-9.:[\]-]+(?:[/?#][\x21-\x7e]*)?$/.test(url);

// One row of a list. The note shows in the expanded widget only. The address also goes to the Home Screen, and only an
// https address is kept.
function row(given: Row) {
  const out: Row = { title: line(given.title), detail: line(given.detail), urgent: !!(given.urgent || given.late) };
  const note = line(given.note, NOTE), url = given.url, due = day(given.due);
  if (note) out.note = note;
  if (due) out.due = due;
  if (opens(url)) out.url = url;
  return out;
}

const bar = (value: unknown): value is number => number(value) && Math.abs(value) <= 1e308;

function bars(tile: Row) {
  const values = Array.isArray(tile.bars) ? tile.bars.map((one) => record(one) ? one.v : one)
    : Array.isArray(tile.series) ? tile.series.filter((point) => Array.isArray(point) && point.length === 2).map((point) => point[1]) : [];
  return values.filter(bar);
}

// The number of a tile, or of one of its periods, with what stands beside it.
function figure(tile: Row) {
  const out: Row = {};
  for (const name of ['value', 'unit', 'note']) if (line(tile[name])) out[name] = line(tile[name]);
  if (['good', 'bad'].includes(tile.note_tone as string)) out.note_tone = tile.note_tone;
  if (record(tile.delta) && line(tile.delta.text)) {
    const { text, up, rise = up, label } = tile.delta;
    out.delta = { text: line(text), up: !!up, rise: !!rise, label: line(label) };
  }
  const found = bars(tile);
  if (found.length) out.bars = found.slice(-BARS);
  return out;
}

function period(given: unknown) {
  if (!record(given)) return false;
  const { delta, bars, ...rest } = given;
  return shaped(rest, 'label', 'value', [], ['unit', 'note', 'note_tone']) && !!line(rest.value)
    && (delta === undefined || shaped(delta, 'text', 'label', ['up', 'rise'])) && (bars === undefined || (Array.isArray(bars) && bars.every(number)));
}

const square = (given: unknown) => shaped(given, 'label', 'value', []) && Number.isInteger((given as Row).value)
  && Number((given as Row).value) >= 0 && Number((given as Row).value) <= SQUARES;

const share = (given: unknown) => number(given) && given >= 0 && given <= 1;

function part(given: unknown) {
  if (!record(given)) return false;
  const { level, state, ...rest } = given;
  return shaped(rest, 'label', 'value', []) && (level === undefined || share(level)) && (!state || ['good', 'bad', 'done', 'now', 'todo'].includes(state as string));
}

// A tile draws only one of two such fields. So the agent hears it here, and the person does not get half of a tile.
const APART: Record<string, string[]> = { periods: ['squares', 'before'], parts: ['bars', 'squares', 'periods'], level: ['bars', 'squares', 'periods'],
  text: ['unit', 'bars', 'before', 'squares', 'periods', 'level', 'parts'] };

function tileOf(id: string, tile: Row): Row {
  const kind = ['hero', 'stat', 'list'].includes(String(tile.kind)) ? tile.kind : 'stat', { periods, squares, tasks = false, text = false, before, level, parts } = tile;
  if (typeof tasks !== 'boolean' || (tasks && kind !== 'list')) throw new Refused('Give tasks as true, and only to a list tile.');
  const given = (name: string) => ![undefined, null, false, ''].includes(tile[name] as string);
  const wrong = kind === 'list' && NEW.find((name) => name !== 'tasks' && given(name));
  if (wrong) throw new Refused(`Give ${wrong} to a hero or stat tile, not to a list.`);
  for (const [one, others] of Object.entries(APART)) {
    const other = given(one) && others.find(given);
    if (other) throw new Refused(`Give a tile ${one} or ${other}, not both.`);
  }
  if (periods !== undefined && !(Array.isArray(periods) && [2, 3].includes(periods.length) && periods.every(period)))
    throw new Refused('Give periods as 2 or 3 objects, each with label and value, and optional unit, note, note_tone, delta and bars.');
  if (squares !== undefined && !(Array.isArray(squares) && squares.length <= 4 && squares.every(square)))
    throw new Refused(`Give squares as up to 4 objects, each with a label and a value that is a whole number from 0 to ${SQUARES}.`);
  if (typeof text !== 'boolean' || (text && !line(tile.value))) throw new Refused('Give text as true when the value is a sentence, and give that value.');
  if (before !== undefined && !(Array.isArray(before) && before.every(bar) && before.length === bars(tile).length))
    throw new Refused('Give before as a list of numbers, exactly as many as bars.');
  if (level !== undefined && !share(level)) throw new Refused('Give level as a number from 0 to 1.');
  if (parts !== undefined && !(Array.isArray(parts) && parts.length <= PARTS && parts.every(part)))
    throw new Refused(`Give parts as up to ${PARTS} objects, each with a label, and optional value, level from 0 to 1, and state of good, bad, done, now or todo.`);
  const all = (periods as Row[] | undefined)?.map((one) => ({ label: line(one.label), ...figure(one) }));
  // An app that does not know the periods shows the first one.
  const out: Row = { ...(all ? { ...all[0], periods: all } : figure(tile)), id, kind, label: line(tile.label) };
  if (line(tile.aside)) out.aside = line(tile.aside);
  if (['good', 'bad', 'calm', 'alt', 'warm'].includes(tile.tone as string)) out.tone = tile.tone;
  if (text) out.text = true;
  if ((before as number[] | undefined)?.length) out.before = (before as number[]).slice(-BARS);
  if (level !== undefined) out.level = level;
  if ((parts as Row[] | undefined)?.length) out.parts = (parts as Row[]).map((one) => ({ label: line(one.label), ...(line(one.value) && { value: line(one.value) }),
    ...(one.level !== undefined && { level: one.level }), ...(!!one.state && { state: one.state }) }));
  if (squares) {
    delete out.bars; // A tile has room for one of them.
    delete out.before;
    if ((squares as Row[]).length) out.squares = (squares as Row[]).map((one) => ({ label: line(one.label), value: one.value }));
  }
  if (kind !== 'list') return out;
  const rows = (Array.isArray(tile.rows) ? tile.rows.filter(record) : []).map(row);
  if (tasks) {
    out.tasks = true;
    rows.sort((a, b) => sooner(a.due, b.due));
  }
  out.count = rows.length;
  out.rows = rows.slice(0, ROWS);
  const empty = line(record(tile.empty) ? tile.empty.title : tile.empty);
  if (empty) out.empty = empty;
  return out;
}

// The app draws the page in a frame with no script and no network.
function page(html: string): string {
  if (!html.trim() || !html.isWellFormed() || new TextEncoder().encode(html).length > PAGE)
    throw new Refused('Give self-contained HTML up to 1 MB or an object with tiles.');
  // A browser connects to the address of a frame before it reads the policy that forbids the frame. With http-equiv a page can leave or ask for names.
  if (/<(?:script|link|i?frame|fencedframe|portal|object|embed)|http-equiv/i.test(html))
    throw new Refused('Draw with HTML, CSS and SVG in one page. Scripts, links, frames and http-equiv do not work in a widget of this company.');
  return html;
}

export function display(content: unknown): Display {
  const tiles = record(content) && Array.isArray(content.tiles) && content.tiles.length && content.tiles.every(record)
    ? content.tiles.slice(0, TILES).map((tile, i) => tileOf(String(i + 1), tile)) : null;
  if (!tiles || tiles.some((tile) => !(tile.label || tile.value || (tile.rows as Row[] | undefined)?.length || tile.empty)))
    throw new Refused('Give 1 or more tiles, each with a label, a value or rows.');
  const accent = String((content as Row).accent);
  return { accent: ACCENTS.includes(accent) ? accent : '', tiles };
}

const scalar = (value: unknown) => number(value) || (typeof value === 'string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value));

const shaped = (value: unknown, required: string, extra: string, flags: string[], more: string[] = []) => record(value)
  && Object.keys(value).every((key) => [required, extra, ...flags, ...more].includes(key))
  && scalar(value[required]) && String(value[required]).trim() !== '' && [extra, ...more].every((key) => value[key] === undefined || scalar(value[key]))
  && flags.every((key) => value[key] === undefined || typeof value[key] === 'boolean');

const first = (view: unknown, content: unknown) => {
  if (!record(view) || typeof content !== 'string') throw new Refused('Send first_view with HTML content, as an object with tiles.');
  return view;
};

// `kept`: the values that the widget had. Its display can be from before a field had a meaning, so a wrong one there is left out.
export function fill(content: unknown, data: unknown, view?: unknown, kept?: Row): Content {
  if (!record(data)) throw new Refused('Send one JSON object with the named values.');
  if (new TextEncoder().encode(JSON.stringify(data)).length > LIMIT) throw new Refused('Send at most 16 KiB of widget data.', 413);
  const names = new Set<string>();
  const value = (name: string, key: string) => {
    names.add(name);
    const item = Object.hasOwn(data, name) ? data[name] : undefined;
    if (key === 'rows') {
      if (!Array.isArray(item) || !item.every((row) => shaped(row, 'title', 'detail', ['urgent', 'late'], ['note', 'url', 'due'])))
        throw new Refused(`Expected ${name} to be a list of rows with title and optional detail, note, url, due and urgent flag.`);
    } else if (key === 'delta') {
      if (!shaped(item, 'text', 'label', ['up', 'rise'])) throw new Refused(`Expected ${name} to have text and optional label, up and rise flags.`);
    } else if (key === 'bars') {
      if (!Array.isArray(item) || !item.every(number)) throw new Refused(`Expected ${name} to be a list of numbers.`);
    } else if (!NEW.includes(key) && !scalar(item)) throw new Refused(`Expected ${name} to be text or a number.`);
    return item;
  };
  const found = { ...drawn(content, value, kept), ...(view !== undefined && { first: drawn(first(view, content), value, kept).display }) };
  if (!names.size) throw new Refused('Name a value with {{name}} in a tile or HTML text before setting data.');
  if (Object.keys(data).length !== names.size || Object.keys(data).some((name) => !names.has(name)))
    throw new Refused('Expected exactly these data fields: ' + [...names].sort().join(', ') + '.');
  return found;
}

// The person who asked for a widget changes its layout, and its author still sends the same values. So a tile that shows one keeps its
// fields, and only its fixed words change. `page`: the layout before is a page, and it stays one.
const WORDS = ['label', 'unit', 'note', 'tone', 'note_tone', 'aside', 'empty'];
export const valued = (layout: unknown[]) => layout.flatMap((one) => record(one) && Array.isArray(one.tiles) ? one.tiles.filter(record) : [])
  .filter((tile) => JSON.stringify(tile).match(slots));
export function takes(page: boolean, before: unknown[], next: unknown[]) {
  const words = (tile: Row, key: string) => line(key === 'empty' && record(tile.empty) ? tile.empty.title : tile[key]), slotted = (value: unknown) => typeof value === 'string' && slot.test(value);
  const same = (old: Row, tile: Row) => Object.keys({ ...old, ...tile }).every((key) => key === 'kind' ? (old.kind === 'list') === (tile.kind === 'list')
    : WORDS.includes(key) && !slotted(old[key]) && !slotted(tile[key]) ? !words(old, key) || words(tile, key) : JSON.stringify(old[key]) === JSON.stringify(tile[key]));
  const [content] = next, [was, now] = [valued(before), valued(next)];
  return (typeof content === 'string' ? page && !!content.replace(slots, '').trim() : !page)
    && now.every((tile) => was.some((old) => same(old, tile))) && was.every((old) => now.some((tile) => same(old, tile)));
}

function drawn(content: unknown, value: (name: string, key: string) => unknown, kept?: Row): Content {
  if (typeof content === 'string') {
    const all = page(content).match(slots) ?? [];
    if (all.length !== (content.replace(markup, ' ').match(slots) ?? []).length)
      throw new Refused('Place {{name}} in HTML text only, outside tags, scripts and styles.');
    if (all.length > SLOTS) throw new Refused(`Use at most ${SLOTS} placeholders.`);
    return { html: page(content.replace(slots, (_, name) => String(value(name, 'text')).replace(/[&<>"']|-(?=equiv)/gi, (one) => escapes[one]))) };
  }
  if (!record(content) || !Array.isArray(content.tiles) || content.tiles.length > TILES || !content.tiles.every(record))
    throw new Refused(`Give HTML or up to ${TILES} tiles with named values.`);
  const tiles = content.tiles.map((given: Row) => {
    const tile = { ...given }, own = new Set<string>(); // `own`: the fields that the data gives.
    for (const key of ['value', 'label', 'unit', 'note', 'tone', 'note_tone', 'delta', 'rows', 'bars', 'level', ...WHOLE]) {
      const found = typeof tile[key] === 'string' && slot.exec(tile[key])?.[1], name = found && (!kept || Object.hasOwn(kept, found)) && found;
      if (!name && !kept && WHOLE.includes(key) && JSON.stringify(tile[key])?.match(slots))
        throw new Refused(`Name the whole list, as in "${key}": "{{${key}}}".`);
      if (!name) continue;
      if (key === 'rows' && tile.kind !== 'list') throw new Refused('Give rows to a list tile.');
      tile[key] = value(name, key);
      own.add(key);
    }
    if (kept) try { tileOf('', tile); } catch {
      for (const key of NEW) if (!own.has(key)) delete tile[key];
      if (!own.has('rows') && Array.isArray(tile.rows)) tile.rows = tile.rows.filter(record).map(({ due, ...row }) => row);
    }
    return tile;
  });
  return { display: display({ ...content, tiles }) };
}

// `template` and `data` stay with a widget that takes new values.
export function prepared({ content, first_view: view, data }: Row): Content & { template?: unknown; first_template?: unknown; data?: Row } {
  if (data === undefined && !JSON.stringify([content, view]).match(slots))
    return { ...(typeof content === 'string' ? { html: page(content) } : { display: display(content) }), ...(view !== undefined && { first: display(first(view, content)) }) };
  return { ...fill(content, data ?? {}, view), template: content, first_template: view, data: (data ?? {}) as Row };
}

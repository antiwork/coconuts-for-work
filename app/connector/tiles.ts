import { Refused } from './access';

type Row = Record<string, unknown>;
export interface Display { accent: string; tiles: Row[] }
// `first`: the tiles of `first_view`, which stand for a page in the list.
export interface Content { display?: Display; html?: string; first?: Display }

// The rules of a widget's tiles and named values. tests/tiles.json holds the cases. The retired Mac service kept the same rules.
const TILES = 12, BARS = 30, ROWS = 25, TEXT = 80, NOTE = 240, LINK = 500, SLOTS = 128, LIMIT = 16 * 1024, PAGE = 1024 * 1024;
const ACCENTS = ['green', 'blue', 'violet', 'orange', 'teal', 'pink'];
const slot = /^\{\{([A-Za-z_][A-Za-z_0-9]{0,63})\}\}$/;
const slots = /\{\{([A-Za-z_][A-Za-z_0-9]{0,63})\}\}/g;
// Comments, styles and tags. Each part also ends with the page, so a page that leaves one open takes no more time.
const markup = /<!--[^]*?(?:-->|$)|<style\b[^]*?(?:<\/style\s*>|$)|<[!?/a-z](?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^"'>]+)*(?:>|$)/gi;
const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };

const record = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function line(value: unknown, most = TEXT) {
  const clean = typeof value === 'string' || number(value) ? String(value).split(/\s+/).filter(Boolean).join(' ') : '';
  const letters = [...clean];
  return letters.length <= most ? clean : letters.slice(0, most - 1).join('').trimEnd() + '…';
}

// One row of a list. The note shows in the expanded widget only. The address also goes to the Home Screen, and only an
// https address is kept.
function row(given: Row) {
  const out: Row = { title: line(given.title), detail: line(given.detail), urgent: !!(given.urgent || given.late) };
  const note = line(given.note, NOTE), url = given.url;
  if (note) out.note = note;
  if (typeof url === 'string' && [...url].length <= LINK && /^https:\/\/[A-Za-z0-9.:[\]-]+(?:[/?#][\x21-\x7e]*)?$/.test(url)) out.url = url;
  return out;
}

function bars(tile: Row) {
  const values = Array.isArray(tile.bars) ? tile.bars.map((bar) => record(bar) ? bar.v : bar)
    : Array.isArray(tile.series) ? tile.series.filter((point) => Array.isArray(point) && point.length === 2).map((point) => point[1]) : [];
  return values.filter((value) => number(value) && Math.abs(value) <= 1e308).slice(-BARS);
}

function tileOf(id: string, tile: Row): Row {
  const kind = ['hero', 'stat', 'list'].includes(String(tile.kind)) ? tile.kind : 'stat';
  const out: Row = { id, kind, label: line(tile.label) };
  for (const name of ['aside', 'value', 'unit', 'note']) if (line(tile[name])) out[name] = line(tile[name]);
  if (['good', 'bad', 'calm', 'alt', 'warm'].includes(tile.tone as string)) out.tone = tile.tone;
  if (['good', 'bad'].includes(tile.note_tone as string)) out.note_tone = tile.note_tone;
  if (record(tile.delta) && line(tile.delta.text)) {
    const { text, up, rise = up, label } = tile.delta;
    out.delta = { text: line(text), up: !!up, rise: !!rise, label: line(label) };
  }
  const found = bars(tile);
  if (found.length) out.bars = found;
  if (kind !== 'list') return out;
  const rows = Array.isArray(tile.rows) ? tile.rows.filter(record) : [];
  out.count = rows.length;
  out.rows = rows.slice(0, ROWS).map(row);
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

function display(content: unknown): Display {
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

export function fill(content: unknown, data: unknown, view?: unknown): Content {
  if (!record(data)) throw new Refused('Send one JSON object with the named values.');
  if (new TextEncoder().encode(JSON.stringify(data)).length > LIMIT) throw new Refused('Send at most 16 KiB of widget data.', 413);
  const names = new Set<string>();
  const value = (name: string, key: string) => {
    names.add(name);
    const item = Object.hasOwn(data, name) ? data[name] : undefined;
    if (key === 'rows') {
      if (!Array.isArray(item) || !item.every((row) => shaped(row, 'title', 'detail', ['urgent', 'late'], ['note', 'url'])))
        throw new Refused(`Expected ${name} to be a list of rows with title and optional detail, note, url and urgent flag.`);
    } else if (key === 'delta') {
      if (!shaped(item, 'text', 'label', ['up', 'rise'])) throw new Refused(`Expected ${name} to have text and optional label, up and rise flags.`);
    } else if (key === 'bars') {
      if (!Array.isArray(item) || !item.every(number)) throw new Refused(`Expected ${name} to be a list of numbers.`);
    } else if (!scalar(item)) throw new Refused(`Expected ${name} to be text or a number.`);
    return item;
  };
  const found = { ...drawn(content, value), ...(view !== undefined && { first: drawn(first(view, content), value).display }) };
  if (!names.size) throw new Refused('Name a value with {{name}} in a tile or HTML text before setting data.');
  if (Object.keys(data).length !== names.size || Object.keys(data).some((name) => !names.has(name)))
    throw new Refused('Expected exactly these data fields: ' + [...names].sort().join(', ') + '.');
  return found;
}

function drawn(content: unknown, value: (name: string, key: string) => unknown): Content {
  if (typeof content === 'string') {
    const all = page(content).match(slots) ?? [];
    if (all.length !== (content.replace(markup, ' ').match(slots) ?? []).length)
      throw new Refused('Place {{name}} in HTML text only, outside tags, scripts and styles.');
    if (all.length > SLOTS) throw new Refused(`Use at most ${SLOTS} placeholders.`);
    return { html: page(content.replace(slots, (_, name) => String(value(name, 'text')).replace(/[&<>"']/g, (one) => escapes[one]))) };
  }
  if (!record(content) || !Array.isArray(content.tiles) || content.tiles.length > TILES || !content.tiles.every(record))
    throw new Refused(`Give HTML or up to ${TILES} tiles with named values.`);
  const tiles = content.tiles.map((given: Row) => {
    const tile = { ...given };
    for (const key of ['value', 'label', 'delta', 'rows', 'bars']) {
      const name = typeof tile[key] === 'string' && slot.exec(tile[key])?.[1];
      if (!name) continue;
      if (key === 'rows' && tile.kind !== 'list') throw new Refused('Give rows to a list tile.');
      tile[key] = value(name, key);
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

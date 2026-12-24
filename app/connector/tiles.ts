import { Refused } from './access';

type Row = Record<string, unknown>;
export interface Display { accent: string; tiles: Row[] }

// The rules of backend/coconut/widgets.py and widget_data.py for tiles. tests/tiles.json holds both to one answer.
const TILES = 12, BARS = 30, ROWS = 4, TEXT = 80, LIMIT = 16 * 1024;
const slot = /^\{\{([A-Za-z_][A-Za-z_0-9]{0,63})\}\}$/;
const anySlot = /\{\{[A-Za-z_][A-Za-z_0-9]{0,63}\}\}/;

const record = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function line(value: unknown) {
  const clean = typeof value === 'string' || number(value) ? String(value).split(/\s+/).filter(Boolean).join(' ') : '';
  const letters = [...clean];
  return letters.length <= TEXT ? clean : letters.slice(0, TEXT - 1).join('').trimEnd() + '…';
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
  out.rows = rows.slice(0, ROWS).map((row) => ({ title: line(row.title), detail: line(row.detail), urgent: !!(row.urgent || row.late) }));
  const empty = line(record(tile.empty) ? tile.empty.title : tile.empty);
  if (empty) out.empty = empty;
  return out;
}

function display(content: unknown): Display {
  if (typeof content === 'string') throw new Refused('A company with no Mac cannot draw HTML yet. Send tiles.');
  const tiles = record(content) && Array.isArray(content.tiles) && content.tiles.length && content.tiles.every(record)
    ? content.tiles.slice(0, TILES).map((tile, i) => tileOf(String(i + 1), tile)) : null;
  if (!tiles || tiles.some((tile) => !(tile.label || tile.value || (tile.rows as Row[] | undefined)?.length || tile.empty)))
    throw new Refused('Give 1 or more tiles, each with a label, a value or rows.');
  const accent = String((content as Row).accent);
  return { accent: ['green', 'blue', 'violet'].includes(accent) ? accent : '', tiles };
}

const scalar = (value: unknown) => number(value) || (typeof value === 'string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value));

const shaped = (value: unknown, required: string, extra: string, flags: string[]) => record(value)
  && Object.keys(value).every((key) => [required, extra, ...flags].includes(key))
  && scalar(value[required]) && String(value[required]).trim() !== '' && (value[extra] === undefined || scalar(value[extra]))
  && flags.every((key) => value[key] === undefined || typeof value[key] === 'boolean');

export function fill(content: unknown, data: unknown): Display {
  if (typeof content === 'string') return display(content);
  if (!record(data)) throw new Refused('Send one JSON object with the named values.');
  if (new TextEncoder().encode(JSON.stringify(data)).length > LIMIT) throw new Refused('Send at most 16 KiB of widget data.', 413);
  if (!record(content) || !Array.isArray(content.tiles) || content.tiles.length > TILES || !content.tiles.every(record))
    throw new Refused(`Give up to ${TILES} tiles with named values.`);
  const names = new Set<string>();
  const value = (name: string, key: string) => {
    names.add(name);
    const item = Object.hasOwn(data, name) ? data[name] : undefined;
    if (key === 'rows') {
      if (!Array.isArray(item) || !item.every((row) => shaped(row, 'title', 'detail', ['urgent', 'late'])))
        throw new Refused(`Expected ${name} to be a list of rows with title and optional detail and urgent flag.`);
    } else if (key === 'delta') {
      if (!shaped(item, 'text', 'label', ['up', 'rise'])) throw new Refused(`Expected ${name} to have text and optional label, up and rise flags.`);
    } else if (!scalar(item)) throw new Refused(`Expected ${name} to be text or a number.`);
    return item;
  };
  const tiles = content.tiles.map((given: Row) => {
    const tile = { ...given };
    for (const key of ['value', 'label', 'delta', 'rows']) {
      const name = typeof tile[key] === 'string' && slot.exec(tile[key])?.[1];
      if (!name) continue;
      if (key === 'rows' && tile.kind !== 'list') throw new Refused('Give rows to a list tile.');
      tile[key] = value(name, key);
    }
    return tile;
  });
  if (!names.size) throw new Refused('Name a value with {{name}} in a tile before setting data.');
  if (Object.keys(data).length !== names.size || Object.keys(data).some((name) => !names.has(name)))
    throw new Refused('Expected exactly these data fields: ' + [...names].sort().join(', ') + '.');
  return display({ ...content, tiles });
}

export function prepared(given: Row): { display: Display; template?: unknown; data?: Row } {
  if (given.data === undefined && !anySlot.test(JSON.stringify(given.content))) return { display: display(given.content) };
  const data = given.data ?? {};
  return { display: fill(given.content, data), template: given.content, data: data as Row };
}

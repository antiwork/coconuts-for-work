import { display, line, type Display } from './tiles';

// The words of an HTML page as the rows of a list. The Home Screen draws no page, so it shows these when the page has no `first_view`.
export interface Word { title: string; detail?: string }
interface Element { tag: string; kind: string; nodes: (Element | string)[] }
interface Part { kind: string; rows: Word[] }

// What says nothing by itself, tags, and text. Each part also ends with the page, so a page that leaves one open takes no more time.
const pieces = /<!--[^]*?(?:-->|$)|<(style|title|template|button|select|textarea|svg)\b((?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^"'>]+)*)[^]*?(?:<\/\1\s*>|$)|<(\/?)([a-z][^\s/>]*)((?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^"'>]+)*)(?:>|$)|<[!?/][^>]*(?:>|$)|[^<]+|</gi;
const named = /\s(?:aria-label|alt)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i, classed = /\sclass\s*=\s*["']?\s*([^\s"'>]+)/i, styled = /\sstyle\s*=\s*["']?([^"'>]+)/i;
const hidden = (given: string) => /\saria-hidden\s*=\s*["']?true|display\s*:\s*none/i.test(given) || /\shidden(?![\w-])/i.test(given.replace(/"[^"]*"|'[^']*'/g, '""'));
const EMPTY = new Set('area base br col hr img input link meta source track wbr'.split(' '));
const INLINE = new Set('a abbr b bdi bdo cite code data del dfn em font i img ins kbd label mark q s samp small span strong sub sup time tt u var'.split(' '));
// HTML lets a page leave out the end of these. The next one of the same kind ends it.
const ENDS: Record<string, string[]> = { li: ['li'], p: ['p'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], td: ['td', 'th'], th: ['td', 'th'], tr: ['td', 'th', 'tr'] };
const DEEP = 64, MANY = 20_000, MOST = 26, WIDE = 24;

const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ', middot: '·', bull: '•', ndash: '–', mdash: '—', hellip: '…', times: '×', deg: '°',
  plusmn: '±', minus: '−', euro: '€', pound: '£', yen: '¥', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', larr: '←', uarr: '↑', rarr: '→', darr: '↓', check: '✓', copy: '©', reg: '®', trade: '™', szlig: 'ß', oslash: 'ø' };
const MARKS: Record<string, string> = { acute: '\u0301', grave: '\u0300', uml: '\u0308', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', ring: '\u030a' };
const plain = (text: string) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z])(acute|grave|uml|circ|tilde|cedil|ring)|([a-z\d]+));?/gi, (all, ten, hex, letter, mark, name) => {
  if (letter) return (letter + MARKS[mark.toLowerCase()]).normalize('NFC');
  if (name) return SIGNS[name] ?? all;
  const code = ten ? Number(ten) : parseInt(hex, 16);
  return code > 31 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : ' ';
});

function tree(html: string) {
  const top: Element = { tag: '', kind: '', nodes: [] }, open = [top];
  let over = 0, count = 0; // `over`: the open elements below DEEP. Their words belong to the last one that counts.
  for (const [all, silent, about, end, name, given] of html.matchAll(pieces)) {
    if (++count > MANY) break;
    const tag = (silent ?? name ?? '').toLowerCase(), inside = open.at(-1)!;
    if (!tag && (all[0] !== '<' || all === '<')) inside.nodes.push(plain(all));
    if (tag === 'svg' || tag === 'img') inside.nodes.push({ tag: 'img', kind: 'img', nodes: [plain(named.exec(silent ? about : given)?.slice(1).find(Boolean) ?? '')] });
    if (!tag || silent || (EMPTY.has(tag) && tag !== 'br')) continue;
    if (end) {
      const at = over ? 0 : open.findLastIndex((one) => one.tag === tag);
      if (over) over--; else if (at > 0) open.length = at;
      continue;
    }
    while (ENDS[tag]?.includes(open.at(-1)!.tag)) open.pop();
    const one: Element = { tag, kind: `${tag} ${classed.exec(given)?.[1] ?? styled.exec(given)?.[1] ?? ''}`, nodes: [] };
    if (!hidden(given) && tag !== 'thead') open.at(-1)!.nodes.push(one);
    if (tag === 'br') continue;
    if (open.length < DEEP) open.push(one); else over++;
  }
  return top;
}

const says = (text: string) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text);
const emoji = (text: string) => /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{RI}\u200d\ufe0f\s]+$/u.test(text);
const SIGN = /^\s*[\p{Sc}%°]\s*$/u;
// A value: an emoji, or a number with its signs and a short unit: $12,400, 62%, 2h 5m, 9:30 AM, 3 of 5, 120 req/s.
const figure = (text: string) => emoji(text) || (text.length <= 24 && /^(?:[^\p{L}\d]{0,5}\d[\d.,:]*\s?[%°]?\p{L}{0,3}){1,4}[^\p{L}\d]{0,3}(?:\/\s?\p{L}{1,5})?$/u.test(text));

// The cells of one row: the first one with words is the title. Its numbers stand last, where a widget has room for one.
function row(all: string[]): Word[] {
  const cells = all.length > 1 && emoji(all[0]) && !figure(all[1]) ? [`${all[0]} ${all[1]}`, ...all.slice(2)] : all;
  const at = cells.findIndex((one) => !figure(one)), rest = cells.filter((_, i) => i !== at), kept: string[] = [];
  if (at < 0) return [{ title: line(cells.join(' · ')) }];
  for (const one of [...rest.filter(figure), ...rest.filter((one) => !figure(one))]) if (!kept.length || [...kept, one].join(' · ').length <= WIDE) kept.push(one);
  return [{ title: cells[at], ...(kept.length && { detail: [...kept.filter((one) => !figure(one)), ...kept.filter(figure)].join(' · ') }) }];
}

// The same few kinds again and again: names with their values, or a table that is made of boxes.
const again = (kinds: unknown[]) => [2, 3, 4].find((every) => kinds.length > every && kinds.length % every === 0
  && new Set(kinds.slice(0, every)).size > 1 && kinds.every((one, i) => one === kinds[i % every]));

// Parts that make no row together. A number belongs to the words before it, or else to the words after it. More than three alone are a calendar or a map.
function apart(parts: Part[]): Word[] {
  const single = ({ rows }: Part) => rows.length === 1 && !rows[0].detail, number = (one: Part) => single(one) && figure(one.rows[0].title);
  if (parts.filter(number).length > 3) return parts.filter((one) => !single(one)).flatMap(({ rows }) => rows);
  const out: Word[] = [];
  let words: Word | undefined, value = ''; // The row that takes the next number, or a number that the next words take.
  for (const one of parts) {
    const [{ title, detail = '' }] = one.rows, took = !!value && single(one);
    if (number(one)) {
      if (words) words.detail = words.detail ? `${words.detail} · ${title}` : title;
      else out.push({ title: value = title });
    } else {
      if (took) out[out.length - 1] = { title, detail: value };
      else out.push(...one.rows);
      words = took || one.rows.length > 1 || detail.split(' · ').some(figure) ? undefined : out.at(-1);
      value = '';
    }
  }
  return out;
}

function read({ tag, nodes }: Element, top = false): Word[] {
  const parts: Part[] = [];
  let run: (string | Part)[] = [], blocks = 0;
  const end = () => {
    // Words that touch without a space stand apart in the page: `Website<b>Up</b>`. A short unit and a sign stay with their number.
    const text = (one: string | Part) => typeof one === 'string' ? one : one.rows[0].title, own = run.some((one) => typeof one === 'string' && says(one));
    let cell = '', kind = '', before: string | Part = '';
    const close = () => { if (says(cell)) { parts.push({ kind, rows: [{ title: line(cell) }] }); cell = ''; } };
    for (const one of run) {
      const next = text(one), unit = /\d\s*$/.test(cell) && /^\s*(?:\p{L}{1,3}|[%°]\p{L}?|\/\s?\p{L}+|[.,]\d+)\s*$/u.test(next), boxes = typeof one !== 'string' && typeof before !== 'string';
      const touch = /[\p{L}\p{N}]$/u.test(cell) && /^[\p{L}\p{N}]/u.test(next) && ![one, before].some((part) => typeof part !== 'string' && /^su[bp] /.test(part.kind));
      if (!own && typeof one === 'string' && !SIGN.test(one)) continue;
      if (unit && touch) cell += ' ';
      else if (!unit && (!own || boxes || touch)) close();
      if (!says(cell)) kind = typeof one === 'string' ? '' : one.kind;
      cell += next;
      before = one;
    }
    close();
    run = [];
  };
  for (const node of nodes) {
    if (typeof node === 'string') run.push(node);
    else if (node.tag === 'br') { end(); blocks++; }
    else {
      const rows = read(node);
      const sign = !rows.length && INLINE.has(node.tag) ? node.nodes.filter((one) => typeof one === 'string').join('') : '';
      if (SIGN.test(sign)) run.push(sign);
      else if (INLINE.has(node.tag) && rows.length === 1 && !rows[0].detail) run.push({ kind: node.kind, rows });
      else if (rows.length || !INLINE.has(node.tag)) {
        end();
        if (rows.length) { parts.push({ kind: node.kind, rows }); blocks++; }
      }
    }
  }
  end();
  // The letters of a person in a circle say their name again.
  if (parts.length > 1 && parts[1].rows[0].title.split(' ').map(([letter]) => letter).join('') === parts[0].rows[0].title) parts.shift();
  const all = () => apart(parts).slice(0, MOST), full = parts.filter(({ rows: [{ detail }] }) => detail);
  if (tag === 'tr' && nodes.every((one) => typeof one === 'string' || one.tag === 'th')) return [];
  if (parts.length < 2 || parts.some(({ rows }) => rows.length > 1)) return all();
  const cells = parts.flatMap(({ rows: [{ title, detail }] }) => detail ? [title, detail] : [title]), numbers = cells.map(figure), words = numbers.filter((one) => !one).length;
  if (tag === 'tr' || tag === 'li') return !words ? [] : row(cells.length > 2 && /^#?\d{1,3}[.)]?$/.test(cells[0]) ? cells.slice(1) : cells);
  // One of them is a row already. A number beside it belongs to it, and so do the words after it.
  if (full.length) return !top && full.length === 1 && parts.length < 5 && parts.every((one, i) => one === full[0] || figure(one.rows[0].title) || (i > parts.indexOf(full[0]) && one.rows[0].title.length <= WIDE)) ? row(cells) : all();
  if (parts.some(({ kind }) => kind.startsWith('li '))) return all();
  const kinds = parts.map(({ kind }) => kind), same = again(kinds) ?? again(numbers), every = same ?? again(kinds.slice(1)), from = same ? 0 : 1;
  if (every) return [...(from ? [{ title: cells[0] }] : []), ...Array.from({ length: (cells.length - from) / every }, (_, i) => row(cells.slice(from + i * every, from + (i + 1) * every))).flat()].slice(0, MOST);
  const few = cells.length === 2 ? kinds[0] !== kinds[1] || (/^(?:\S+ )?$/.test(kinds[0]) && cells.every((one) => one.length <= 40)) : cells.length === 3 && words === 2;
  return (!blocks || (!top && (words < 2 || few))) && (words || cells.length < 4) && cells.length < 8 ? row(cells) : all();
}

// The words of a page, as rows. Its parts stand for themselves, while the parts of a card below it make one row.
export function wordsOf(html: string): Word[] {
  const full = (one: Element | string): boolean => typeof one === 'string' ? says(one) : one.nodes.some(full);
  let page = tree(html);
  for (let inside = page.nodes.filter(full); inside.length === 1 && typeof inside[0] !== 'string'; inside = page.nodes.filter(full)) page = inside[0];
  return read(page, true).slice(0, MOST);
}

const bare = (text = '') => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), same = (a = '', b = '') => !!bare(a) && bare(a) === bare(b);
// No emoji, time, date or year.
const main = (text: string) => figure(text) && /\d/.test(text) && !/\d:\d|\d[-/]\d+[-/]\d|^\d{1,2} \p{Lu}\p{Ll}{2}|^20\d\d$/u.test(text);

// What the Home Screen shows of a page: the number below its title, or else the line in large letters, and then the rows. What the title or the line says needs no row.
export function homeView(title: string, says = '', words: Word[] = []): Display | undefined {
  const [first = { title: '' }, ...others] = words, named = same(first.title, title), cells = named ? first.detail?.split(' · ') ?? [] : first.detail ? [] : [first.title];
  const number = cells.find(main), beside = cells.filter((one) => one !== number && !/\d:\d\d/.test(one)), also = beside.filter((one) => !figure(one)).join(' · ');
  const rows = [...(!named && !number ? [first] : also ? [{ title: also }] : []), ...others].filter((one) => one.title && !same(one.title + (one.detail ?? ''), says)).slice(0, MOST - 1);
  const lead = number ? { value: number, note: [...beside.filter(figure), says].filter(Boolean).join(' · ') } : says && { value: says, text: true };
  return number || rows.length ? display({ tiles: [...(lead ? [{ kind: 'hero', label: title, ...lead }] : []), ...(rows.length ? [{ kind: 'list', label: lead ? '' : title, rows }] : [])] }) : undefined;
}

import React, { useEffect, useState } from 'react';
import { Image, Linking, PixelRatio, Platform, Pressable, Text, View, useColorScheme, useWindowDimensions, type TextStyle } from 'react-native';
import { colorOf, dueOf, listOf, pageOf, partsIn, pictureOf, rowsIn, STATES, type Part, type Row, type Session, type Size, type Tile } from './data';
import { GAP, ems, fit } from './grid';
import type { Mac } from './mac';
import { Page } from './page';
import { useColors, useTheme, widgetScale, type Colors } from './theme';

export const Connection = React.createContext<Mac | null>(null);

// What a widget is drawn with. A page with no first view, and a widget with no answer yet, stand on a plain card.
export const useLook = (session: Session): Colors => useColors(session.first_view || session.display || (session.line && !session.picture) ? colorOf(session) : null);

const NONE = '—'; // The value of a number that nobody has sent yet.
const toneOf = (c: Colors, tone?: string, plain = c.soft): string => (tone === 'good' ? c.good : tone === 'bad' ? c.bad : plain);
const barsOf = (tile: Tile, most = 30) => !tile.squares?.length && tile.bars?.some((bar) => bar !== 0) ? tile.bars.slice(-most) : null;
// A tile over one of its periods. With none it is as it was sent.
const overOf = (tile: Tile, period?: string): Tile & { over?: string } => {
  const found = tile.periods?.find(({ label }) => label === period) ?? tile.periods?.[0];
  return found ? { ...tile, unit: undefined, note: undefined, note_tone: undefined, delta: undefined, bars: undefined, before: undefined, ...found, label: tile.label, over: found.label } : tile;
};
// What the writer says of a number: how it changed, or a note.
const aboutOf = (tile: Tile, c: Colors) => {
  const { delta, note } = tile;
  if (delta) return { words: `${delta.rise ? '↑' : '↓'}\u00a0${delta.text}`, more: delta.label ? ` ${delta.label}` : '', color: delta.up ? c.ink : c.bad, bold: true };
  return note ? { words: note, more: '', color: toneOf(c, tile.note_tone), bold: tile.note_tone === 'good' || tile.note_tone === 'bad' } : null;
};
// A short figure at the end of what a row says, such as "4" or "6 days", stands on the right.
const partsOf = (detail = '') => {
  const found = /^(?:(.+) · )?([$€£+−-]?\d[\d.,]*[%a-z]?(?: [a-z]{1,7})?)$/i.exec(detail);
  return found ? { sub: found[1] ?? '', side: found[2] } : { sub: detail, side: '' };
};

// The bars of a tile, the newest last and the strongest. They stand on a line at zero, and one below zero hangs from it.
// `before`: the same periods one time earlier, each as a pale bar in front of its own. Then all bars of now are strong.
function Bars({ bars, before, height, c }: { bars: number[]; before?: number[]; height: number; c: Colors }) {
  const old = before?.length ? before.slice(-bars.length) : null, all = [...bars, ...old ?? [], 0];
  const top = Math.max(...all), scale = (height - 1) / (top - Math.min(...all) || 1), zero = top * scale;
  const said = `Chart of ${bars.length} values. The newest is ${bars[bars.length - 1]}, the highest ${Math.max(...bars)} and the lowest ${Math.min(...bars)}.${old ? ` Before, the newest was ${old[old.length - 1]}.` : ''}`;
  const one = (bar: number, color: string) => <View style={{ flex: 1, marginTop: Math.min(height - 3, zero - Math.max(bar, 0) * scale), height: Math.max(2, Math.abs(bar) * scale), backgroundColor: color, ...(old && { borderRadius: 2 }) }} />;
  return (
    <View testID="bars" accessible role="img" aria-label={said} style={{ height, flexDirection: 'row', gap: bars.length > 14 ? 2 : bars.length > 7 && !old ? 3 : 5 }}>
      {bars.map((bar, i) => (
        <View key={i} style={{ flex: 1, flexDirection: 'row', gap: bars.length > 14 ? 0 : 1.5 }}>
          {old && one(old[i] ?? 0, c.rest)}
          {one(bar, old || i === bars.length - 1 ? c.strong : c.rest)}
        </View>
      ))}
      {!old && <View style={{ position: 'absolute', left: 0, right: 0, top: zero, height: 1, backgroundColor: c.rest }} />}
    </View>
  );
}

// One square for each thing, as large as the place allows. `high` is what they take.
const BIT = 3; // Between two squares.
const squaresIn = (value: number, wide: number, high: number, most: number) => {
  const tall = (one: number) => Math.ceil(value / Math.floor((wide + BIT) / (one + BIT))) * (one + BIT) - BIT;
  let one = most;
  while (one > 4 && tall(one) > high) one -= 1;
  return { one, high: Math.max(0, tall(one)) };
};
const Squares = ({ value, one, wide, color }: { value: number; one: number; wide: number; color: string }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: BIT, maxWidth: wide }}>
    {Array.from({ length: value }, (_, i) => <View key={i} style={{ width: one, height: one, backgroundColor: color }} />)}
  </View>
);
const saidOf = (squares: NonNullable<Tile['squares']>) => squares.map(({ label, value }) => `${label} ${value}`).join(', ');

// The groups of squares below each other, each with its name. `count`: the number stands behind them.
function Lanes({ squares, wide, c, count = false, most }: { squares: NonNullable<Tile['squares']>; wide: number; c: Colors; count?: boolean; most?: number }) {
  const grown = Math.min(most ?? 9, useWindowDimensions().fontScale), high = Math.round(16 * grown);
  const name = Math.min(wide * 0.4, Math.max(...squares.map(({ label }) => ems(label))) * 12.5 * grown), end = count ? 28 * grown : 0;
  const words = { fontSize: 13, lineHeight: 16 } as const, room = wide - name - end - 8 - (count ? 8 : 0);
  const { one } = squaresIn(Math.max(...squares.map(({ value }) => value)), room, 14, 14); // The same size in each group, so that they compare.
  return (
    <View accessible role="img" aria-label={saidOf(squares)} style={{ gap: 4 }}>
      {squares.map(({ label, value }, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: high }}>
          <Text maxFontSizeMultiplier={most} numberOfLines={1} style={{ ...words, width: name, color: i ? c.soft : c.ink, fontWeight: i ? '400' : '600' }}>{label}</Text>
          <View style={{ flex: 1 }}><Squares value={value} one={one} wide={room} color={i ? c.rest : c.strong} /></View>
          {(count || !value) && <Text maxFontSizeMultiplier={most} style={{ ...words, minWidth: end, textAlign: 'right', color: i ? c.soft : c.ink, fontWeight: i ? '400' : '600', fontVariant: ['tabular-nums'] }}>{value}</Text>}
        </View>
      ))}
    </View>
  );
}

// How full a thing is, from 0 to 1: its `level`, or a percentage from 1 to 100. Below 1 the bar is empty, so it says nothing.
const levelOf = ({ value = '', squares, bars, level }: Tile): number | null => level ?? (!squares?.length && !bars?.length && /^\d+(\.\d+)?%$/.test(value) && parseFloat(value) >= 1 && parseFloat(value) <= 100 ? parseFloat(value) / 100 : null);
const Meter = ({ level, c, bad, high = 8 }: { level: number; c: Colors; bad?: boolean; high?: number }) => (
  <View style={{ height: high, backgroundColor: c.fill }}>
    <View style={{ width: `${100 * Math.max(0, Math.min(1, level))}%`, height: high, backgroundColor: bad ? c.bad : c.strong }} />
  </View>
);

// A part: its name, and on the right its value or the word for its state, and below them its bar, `bar` high. `most`: how much
// its text can grow in a tile. `size`: that of the value, and `named` that of its name. Words and no signs, because a person has to learn a sign first.
function PartLine({ part: { label, state, value = state && STATES[state], level }, bar, c, most, size = 15, named = 15 }: { part: Part; bar?: number; c: Colors; most?: number; size?: number; named?: number }) {
  const bad = state === 'bad', quiet = !!state && !bad && state !== 'now', style = { fontSize: named, lineHeight: 20, color: bad ? c.bad : c.ink }, cut = most ? 1 : undefined;
  return (
    <View accessible aria-label={[...new Set([label, state && STATES[state], value])].filter(Boolean).join(', ')} style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text maxFontSizeMultiplier={most} numberOfLines={cut} style={{ ...style, flex: 1, fontWeight: state && !quiet ? '600' : '400' }}>{label}</Text>
        {!!value && <Text maxFontSizeMultiplier={most} numberOfLines={cut} style={{ ...style, fontSize: size, ...(quiet ? { color: c.soft } : semi), maxWidth: '60%', textAlign: 'right', fontVariant: ['tabular-nums'] }}>{value}</Text>}
      </View>
      {!!bar && level !== undefined && <Meter level={level} c={c} bad={bad} high={bar} />}
    </View>
  );
}

// Large words are set close together, as the numbers are.
const even = { textBreakStrategy: 'balanced', lineBreakStrategyIOS: 'push-out' } as const; // No word alone on the last line.
const balance = (Platform.OS === 'web' ? { textWrap: 'balance' } : {}) as TextStyle;
// The lines of all text stand on a grid of 4 points.
const HIGH: Record<number, number> = { 13: 16, 15: 20, 20: 24, 28: 32, 34: 40, 48: 52 };
const big = (size: number): TextStyle => ({ ...balance, fontSize: size, lineHeight: HIGH[size], letterSpacing: -size * 0.025, fontWeight: '700' });
// A digit has a little room on its left, so the line of a large number moves back to the edge of the words above it.
const hang = (size: number) => ({ marginLeft: size < 34 ? 0 : -1 });

const DAY = 48; // Wide enough for "No date" on one line.
// The day of a row, on the left of it: "5" with "Fri" below.
const Day = ({ due, c, most }: { due?: string; c: Colors; most?: number }) => {
  const day = dueOf(due);
  return (
    <View style={{ width: DAY * Math.min(most ?? 9, PixelRatio.getFontScale()) }}>
      {day && <Text maxFontSizeMultiplier={most} style={{ fontSize: 15, lineHeight: 20, ...semi, color: c.ink, fontVariant: ['tabular-nums'] }}>{day.number}</Text>}
      <Text maxFontSizeMultiplier={most} style={{ color: c.soft, fontSize: 13, lineHeight: day ? 16 : 20 }}>{day ? day.below : 'No date'}</Text>
    </View>
  );
};
// "Due soon" and "Late" stand on their own yellow, so they read the same on each color of a widget. Nothing comes nearer to the yellow than 8 points.
const Mark = ({ word, most, size = 15 }: { word: string; most?: number; size?: 13 | 15 }) => (
  <View style={{ borderRadius: 6, backgroundColor: '#FFD60A', paddingVertical: 2, paddingHorizontal: size === 15 ? 8 : 6 }}>
    <Text maxFontSizeMultiplier={most} numberOfLines={1} style={{ color: '#111111', fontSize: size, lineHeight: HIGH[size], fontWeight: '600' }}>{word}</Text>
  </View>
);
// The date of a task. A date that is near or late says so. In a narrow place, `wide`, the weekday goes first, and then the month.
const Due = ({ due, c, most, wide }: { due?: string; c: Colors; most?: number; wide?: number }) => {
  const day = dueOf(due), grown = Math.min(most ?? 9, PixelRatio.getFontScale()), left = (wide ?? 9e9) - (day?.word ? ems(day.word) * 15 * grown + 24 : 0);
  const [week = '', short = ''] = day?.date.split(', ') ?? [], date = [day?.date ?? '', short, day?.word === 'Late' ? '' : week].find((one) => ems(one) * 15 * grown <= left) ?? '';
  return (
    <View testID="due" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
      {!!day?.word && <Mark word={day.word} most={most} />}
      {(!day || !!date) && <Text maxFontSizeMultiplier={most} style={{ color: day ? c.ink : c.soft, fontSize: 15, lineHeight: 20, ...(day && semi) }}>{day ? date : 'No date'}</Text>}
    </View>
  );
};

const semi = { fontWeight: '600' } as const;
const words = { fontSize: 13, lineHeight: 16 } as const;

// One line of a tile, with its figure on the right: a row of a list, or another number of the widget.
interface Item { title: string; word?: string; sub: string; side: string; unit?: string; fact?: boolean; urgent?: boolean; bad?: boolean; tone?: string; head?: string }
const itemOf = ({ title, detail, urgent, due }: Row): Item => {
  const { sub, side } = partsOf(detail), day = dueOf(due);
  return { title, side, urgent, sub: [sub, day && [day.word, day.date].filter(Boolean).join(' ')].filter(Boolean).join(' · ') };
};
const factOf = (tile: Tile, c: Colors): Item => {
  const about = aboutOf(tile, c);
  return { title: tile.label, side: tile.value ?? NONE, unit: tile.unit, fact: true, bad: tile.tone === 'bad', sub: about ? about.words + about.more : '', tone: about?.color };
};
// `lines`: in a tile, how many the title can have. At full size nothing is cut, and text grows with all of the text size.
function Line({ item: { title, word, sub, side, unit, fact, urgent, bad, tone }, c, lines, link }: { item: Item; c: Colors; lines?: number; link?: boolean }) {
  const most = lines && LARGEST, below = !lines && PixelRatio.getFontScale() > 1.5; // Very large words need the whole width.
  return (
    <View style={below ? { gap: 2 } : { flexDirection: 'row', alignItems: word ? 'center' : 'baseline', gap: word ? APART : 16 }}>
      <View style={!below && { flex: 1 }}>
        <Text maxFontSizeMultiplier={most} numberOfLines={lines} style={{ color: urgent ? c.bad : c.ink, fontSize: 15, lineHeight: 20, ...(!fact && semi) }}>
          {title}{link && <Text style={{ color: c.soft, fontWeight: '400' }}>{'\u00a0↗'}</Text>}
        </Text>
        {!!sub && <Text maxFontSizeMultiplier={most} numberOfLines={lines && 1} style={{ ...words, color: tone ?? c.soft }}>{sub}</Text>}
      </View>
      {!!word && <Mark word={word} most={most} size={13} />}
      {!!side && <Text maxFontSizeMultiplier={most} numberOfLines={lines && 1} style={{ fontSize: 15, lineHeight: 20, ...(fact && semi), ...(!below && { maxWidth: '55%', textAlign: 'right' }), color: bad ? c.bad : c.ink, fontVariant: ['tabular-nums'] }}>{side}{!!unit && <Text style={{ ...words, fontWeight: '400', color: c.soft }}> {unit}</Text>}</Text>}
    </View>
  );
}

// The frames that a page fits, in points.
const FRAME: Record<Size, [number, number]> = { small: [170, 170], medium: [364, 170], large: [364, 382] };

// The Mac draws a picture of a page. With no Mac, this device draws the page itself.
// A tile shows the whole frame at the width of the tile, so nothing of the page is cut. `tile` is absent at full size.
// `html`: the page, when whoever draws has it already.
export function Picture({ session, tile, html }: { session: Session; tile?: { width: number; height: number }; html?: string }) {
  const t = useTheme(), { soft } = useLook(session);
  const dark = useColorScheme() === 'dark';
  const mac = React.useContext(Connection)!;
  const size = tile ? session.size ?? 'medium' : 'large';
  const [wide, high] = FRAME[size];
  const scale = tile ? tile.width / wide : 1;
  const frame = `${session.id}/${size}/${dark}`;
  const [picture, setPicture] = useState(html === undefined ? null : { frame, found: html });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let going = true;
    setFailed(false);
    (mac.hosted ? pageOf(mac, session.id) : pictureOf(mac, session, size, dark, Math.max(2, widgetScale()))).then((found) => {
      if (going) setPicture({ frame, found });
    }).catch(() => { if (going) setFailed(true); });
    return () => { going = false; };
  }, [mac, frame, session.as_of]);
  if (failed) return (
    <View style={{ padding: tile ? PAD : 0 }}>
      <Text maxFontSizeMultiplier={tile && LARGEST} numberOfLines={tile && Math.floor((tile.height - 2 * PAD) / (20 * LARGEST))} style={{ color: soft, fontSize: 15, lineHeight: 20 }}>
        {(tile && session.line) || 'Picture unavailable'}
      </Text>
    </View>
  );
  return (
    <View testID={`picture-${session.id}`} style={{ overflow: 'hidden', ...(tile ?? { borderRadius: 14, backgroundColor: t.faint, ...(mac.hosted ? { height: high } : { aspectRatio: wide / high }) }) }}>
      {picture?.frame === frame && (mac.hosted
        ? <View style={tile ? { width: wide, height: tile.height / scale, transform: [{ scale }], transformOrigin: 'top left' } : { flex: 1 }}>
            <Page html={picture.found} dark={dark} title={session.title} />
          </View>
        : <Image source={{ uri: picture.found }} fadeDuration={0} style={{ width: '100%', aspectRatio: wide / high }} />)}
    </View>
  );
}

const PAD = 16;
// A medium tile has two columns. They stand below the text of two small tiles: the gutter is the space between those and their two edges.
const GUTTER = PAD + GAP + PAD;
// The one type scale of the widgets, each size with one job. 13: a name above, a question, a note, a unit. 15: the title of a row, a date, a
// further number and its name. Main words are 20 in a small tile and in a column, else 28. Main numbers are 34, or 48 on a large tile and at
// full size. What does not fit takes the next size, never one between.
// The spaces: 4 in one thing, and 12 between two things.
const INSIDE = 4, APART = 12, ROW = 44, TWO = 48, MOST = 56; // The rows of a large list share the free height up to 56. A row has at least 44, or 48 when a title needs two lines.
const WORDS = [20, 15], LARGE_WORDS = [28, ...WORDS], NUMBERS = [34, ...LARGE_WORDS], LARGE_NUMBERS = [48, ...NUMBERS];
// The height of the name and the age below a tile.
export const labelHigh = () => Math.round(8 + 28 * Math.min(LARGEST, PixelRatio.getFontScale()));
export const LARGEST = 1.4; // Text in a tile grows this much at most with the text size of the phone. The full widget grows with all of it.

// The first view of a widget: its main thing, one chart, and as many of its next numbers and rows as fit. The height of each
// part is known before it is drawn, so a part that does not fit is left out and nothing is cut. It has no buttons: it shows the
// first task and the first period.
export function Face({ session, width, height, working, html }: { session: Session; width: number; height: number; working: React.ReactNode; html?: string }) {
  const c = useLook(session);
  const grown = Math.min(LARGEST, useWindowDimensions().fontScale);
  const { title, line, picture, state, reason, size = 'medium' } = session;
  const first = session.first_view ?? session.display;
  const [lead, ...next] = first?.tiles ?? [];
  const box = { width, height, borderRadius: 24, overflow: 'hidden', backgroundColor: c.ground } as const;
  if (!first && picture) return <View style={box}><Picture session={session} tile={{ width, height }} html={html} /></View>;

  const card = { ...box, padding: PAD, justifyContent: 'space-between' } as const;
  const room = width - 2 * PAD, high = height - 2 * PAD, small = size === 'small', large = size === 'large', medium = !small && !large;
  const half = Math.floor((room - GUTTER) / 2);
  const alone = small ? WORDS : LARGE_WORDS;
  const tall = (points: number, lines = 1) => HIGH[points] * lines * grown;
  const say = (text: React.ReactNode, points: number, color: string, most = 1, style?: TextStyle) => (
    <Text {...even} maxFontSizeMultiplier={LARGEST} numberOfLines={most} style={{ ...balance, color, fontSize: points, lineHeight: HIGH[points], ...style }}>{text}</Text>
  );
  // The lines that words need. The widths are a little too large, so words on one line always fit.
  const lines = (text: string, points: number, wide: number, most = 2) => Math.max(1, Math.min(most, Math.ceil(ems(text) * points * grown * 0.94 / wide)));
  // Words of any length, as large as the place allows.
  const flow = (text: string, wide: number, space: number, color = c.ink, sizes = large ? LARGE_WORDS : WORDS) => {
    const longest = Math.max(...text.split(/\s+/).map(ems));
    const need = (one: number) => tall(one, lines(text, one, wide, 99));
    const one = sizes.find((points) => longest * points * grown <= wide && need(points) <= space) ?? sizes[sizes.length - 1];
    return { high: Math.min(space, need(one)), text: say(text, one, color, Math.max(1, Math.floor(space / tall(one))), one > 15 ? big(one) : semi) };
  };
  if (!lead) return (
    <View style={{ ...card, justifyContent: 'center', alignItems: !line && state === 'working' ? 'center' : 'stretch' }}>
      {!line && state === 'working' ? working : flow(line || reason || 'No answer yet', room, high, line ? c.ink : c.soft, alone).text}
    </View>
  );

  // Two texts share a line only when both fit, so the name of a thing is not cut for what is said of it.
  const pair = (one: string, two: string, points: number, wide: number) => (ems(one) + ems(two)) * points * grown * 0.94 + 10 <= wide;

  // The rows that fit in the height that is left, each below a line, and the height that they need.
  const table = (items: Item[], space: number, wide: number, day?: (i: number) => React.ReactNode) => {
    const shown: React.ReactNode[] = [];
    let used = 0, named = '';
    const topOf = (item: Item) => lines(item.title, 15, wide - (day ? DAY * grown + 8 : 0) - (item.word ? ems(item.word) * 13 * grown + 24 : 0) - (item.side ? Math.min(wide * 0.55, (ems(item.side) * 15 + ems(item.unit ?? '') * 13) * grown) + 16 : 0));
    const least = (items.some((item) => topOf(item) > 1) ? TWO : ROW) * grown;
    const HEAD = tall(13) + INSIDE + 8;
    // Things to do keep the order of their dates, also when one is urgent.
    const all = day ? items.map((item) => ({ ...item, item, urgent: false })) : items.map((item) => ({ ...item, item }));
    const fit = rowsIn(all, space, (one, before) => least + (one.head && !before.some(({ head }) => head === one.head) ? HEAD : 0));
    const heads = new Set(fit.map(({ head }) => head).filter(Boolean)).size * HEAD, row = Math.max(least, Math.min(MOST * grown, (space - heads) / Math.max(1, fit.length)));
    for (const [i, { item }] of fit.entries()) {
      const top = topOf(item), head = item.head && item.head !== named ? HEAD : 0;
      const one = top > 1 ? { ...item, sub: '' } : item; // Two lines leave no room for a third.
      named = item.head || '';
      used += row + head;
      if (head) shown.push(<View key={`head-${i}`} style={{ paddingTop: i ? 8 : 0, paddingBottom: INSIDE }}>{say(item.head, 13, c.strong, 1, semi)}</View>);
      shown.push(
        <View key={i} style={{ height: row, justifyContent: 'center', borderTopWidth: 1, borderTopColor: c.line }}>
          {day ? <View style={{ flexDirection: 'row', gap: 8 }}>{day(i)}<View style={{ flex: 1 }}><Line item={one} c={c} lines={top} /></View></View> : <Line item={one} c={c} lines={top} />}
        </View>,
      );
    }
    return { shown, used };
  };

  const none = (text: string, color: string) => (
    <View style={card}>
      {say(lead.label || title, 13, color, 1, semi)}
      {flow(text, room, high - tall(13) - 4, c.ink, alone).text}
    </View>
  );
  if (lead.tasks) {
    const { rows, count } = listOf(lead), [task, ...rest] = rows;
    if (!task) return none(count > 0 ? `${count} more` : lead.empty ?? 'Nothing to do', c.strong);
    const marked = !!dueOf(task.due)?.word, near = !marked ? 0 : large ? 8 : 4, below = tall(15) + near + (marked ? 4 : 0), space = high - tall(13) - INSIDE - below, asked = small ? '' : task.detail ?? '';
    const above = (gap: number) => gap + (asked ? tall(13) + INSIDE : 0);
    // On a large tile the rows below keep the room of at least one of them.
    const act = flow(task.title, room, space - above(small ? INSIDE : APART) - (large && rest.length ? APART + TWO * grown : 0), c.ink, alone);
    const gap = Math.min(APART, Math.max(INSIDE, space - above(0) - act.high)); // It gives way to the words first.
    const later = large ? table(rest.map((row) => ({ title: row.title, word: dueOf(row.due)?.word, sub: row.detail, side: '' })), space - above(gap) - act.high - APART, room, (i) => <Day due={rest[i].due} c={c} most={LARGEST} />).shown : [];
    return (
      <View style={{ ...card, justifyContent: 'flex-start' }}>
        {say(small ? `${count} open` : `${count} need${count === 1 ? 's' : ''} you`, 13, c.strong, 1, semi)}
        <View style={{ marginTop: gap, gap: INSIDE }}>
          {!!asked && say(asked, 13, c.soft)}
          {act.text}
          <View style={{ marginTop: near }}><Due due={task.due} c={c} most={LARGEST} wide={room} /></View>
        </View>
        {later.length > 0 && <View style={{ marginTop: APART }}>{later}</View>}
      </View>
    );
  }

  // What follows the first tile: other numbers, and the rows of a list.
  const items: Item[] = next.flatMap((tile): Item[] => tile.kind !== 'list' ? (tile.value ? [factOf(overOf(tile), c)] : [])
    : (tile.rows ?? []).map((row) => ({ ...itemOf(row), head: tile.label })));

  // A list: its name with its count, then its rows. A medium tile gives a row one line, the others give it two.
  if (lead.kind === 'list') {
    const { rows, count } = listOf(lead), gap = 8;
    if (!rows.length && !(large && items.length)) return none(lead.empty ?? 'Nothing yet', c.strong);
    const line = ({ title: name, detail, due, urgent }: Row) => ({ title: name, urgent, sub: [detail, dueOf(due)?.word, dueOf(due)?.date].filter(Boolean).join(' · ') });
    const all = rows.length ? rows.map(line) : [{ title: lead.empty ?? 'Nothing yet', urgent: false, sub: '' }];
    const head = (
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>{say(lead.label || title, 13, c.strong, 1, semi)}</View>
        {lead.count !== undefined && <View style={medium && { width: half }}>{say(count, 13, c.soft)}</View>}
      </View>
    );
    if (large) return <View style={{ ...card, justifyContent: 'flex-start', gap: APART }}>{head}<View>{table([...all.map((one) => ({ ...one, side: '' })), ...items], high - tall(13) - APART, room).shown}</View></View>;
    const long = (one: typeof all[0]) => lines(one.title, 15, room), space = high - tall(13) - (medium ? APART : 8) + gap;
    const need = (one: typeof all[0]) => tall(15, medium ? 1 : long(one)) + (one.sub && !medium ? tall(13) : 0) + gap;
    const beside = (one: string, two: string) => pair(one, '', 15, room - half) && pair(two, '', 13, half + 10);
    // In the small tile a long title leaves the rest to "3 more".
    const shown = rowsIn(all, space, (one, before) => before.length >= (medium ? 4 : 2) || (small && before.length && (long(before[0]) > 1 || long(one) > 1)) ? Infinity : need(one));
    const left = shown.reduce((rest, one) => rest - need(one), space);
    const more = small && count > shown.length && left >= tall(13);
    return (
      <View style={{ ...card, justifyContent: 'flex-start', gap: medium ? APART : 8 }}>
        {head}
        <View style={{ gap }}>
          {shown.map(({ title: name, sub, urgent }, i) => (
            <View key={i} style={medium && { flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <View style={medium && { flex: 1 }}>{say(name, 15, urgent ? c.bad : c.ink, medium ? 1 : 2, semi)}</View>
              {!!sub && (!medium || beside(name, sub)) && <View style={medium && { width: half }}>{say(sub, 13, c.soft)}</View>}
            </View>
          ))}
          {more && say(`${count - shown.length} more`, 13, c.soft)}
        </View>
      </View>
    );
  }

  // The next numbers in the second column: each has its name above it, as the main one has.
  const column = (space: number) => {
    const tallOf = (one: typeof items[number]) => one.fact ? tall(13) + tall(15) : tall(15, lines(one.title, 15, half)) + (one.side ? tall(13) : 0);
    const fits = rowsIn(items, space + 8, (one) => tallOf(one) + 8), left = space - fits.reduce((sum, one) => sum + tallOf(one), 0);
    return <View style={{ flex: 1, gap: Math.min(APART, left / Math.max(1, fits.length - 1)) }}>{fits.map((one, i) => <View key={i}>{one.fact
      ? <>{say(one.title, 13, c.soft)}{say(<>{one.side}{!!one.unit && ` ${one.unit}`}</>, 15, one.bad ? c.bad : c.ink, 1, { ...semi, fontVariant: ['tabular-nums'] })}</>
      : <>{say(one.title, 15, one.urgent ? c.bad : c.ink, 2, semi)}{!!one.side && say(one.side, 13, c.soft)}</>}</View>)}</View>;
  };

  const now = overOf(lead), bad = now.tone === 'bad';
  let bars = barsOf(now, small ? 14 : 30);
  const value = now.value ?? (bars ? '' : NONE), label = now.over ? `${now.label}, ${now.over}` : now.label;
  const empty = !items.length && next.find((tile) => tile.kind === 'list');
  const about = aboutOf(now, c) ?? (empty ? { words: empty.empty ?? 'Nothing yet', more: '', color: c.soft, bold: false } : null);
  // The number, with its unit when there is room beside it, else the unit comes before what is said of it.
  const figure = (wide: number) => {
    const all = value, unit = now.unit ? 5 + ems(now.unit) * 13 * grown : 0, numbers = large ? LARGE_NUMBERS : NUMBERS, less = fit(all, wide - unit, numbers);
    const one = less >= 28 ? less : fit(all, wide, numbers); // A little smaller, so that its unit stands beside it.
    if (one < 28 && /\s/.test(value)) { const text = flow(all, wide, high * 0.5, bad ? c.bad : c.ink); return { ...text, taken: wide, unit: now.unit ?? '' }; }
    const beside = !!now.unit && ems(all) * one + unit <= wide, taken = ems(all) * one + (beside ? unit : 0);
    return { high: value ? HIGH[one] : 0, taken, unit: beside ? '' : now.unit ?? '', text: value !== '' && (
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4, ...hang(one) }}>
        <Text allowFontScaling={false} numberOfLines={1} style={{ ...big(one), color: bad ? c.bad : value === NONE ? c.soft : c.ink }}>{all}</Text>
        {beside && say(now.unit, 13, c.soft)}
      </View>
    ) };
  };
  const tell = (unit: string, wide: number, more = true, top = 2) => {
    if (!about && !unit) return { high: 0, text: null };
    // Words with no room beside the unit start a line, so no dot ends one. Then the change stands alone when all of it does not fit there.
    const breaks = !!unit && !!about && lines(`${unit} · ${about.words.split(' ')[0]}`, 13, wide) > 1;
    const after = about && more && (!breaks || lines(about.words + about.more, 13, wide) === 1) ? about.more : '', all = [unit, about && about.words + after].filter(Boolean).join(' · '), count = breaks ? 2 : lines(all, 13, wide, top);
    return { high: tall(13, count), text: say(<>{unit}{!!unit && !!about && (breaks ? '\n' : ' · ')}{about && <Text style={{ color: about.color, fontWeight: about.bold ? '600' : '400' }}>{about.words}</Text>}{after}</>, 13, c.soft, count) };
  };

  // A sentence, as large as the place allows.
  if (now.text && value !== NONE) {
    const said = tell('', room);
    return (
      <View style={{ ...card, justifyContent: 'flex-start', gap: 4 }}>
        {say(label, 13, c.strong, 1, semi)}
        {flow(value, room, high - tall(13) - 8 - said.high, bad ? c.bad : c.ink, alone).text}
        {said.text}
      </View>
    );
  }

  // The parts of a number. The line "3 more" takes the place of one part.
  const parts = now.parts ?? [], level = levelOf(now);
  // When a state has no room, all of them get smaller, and then the names too. After that the shorter word for the state takes the place of its
  // value, then nothing: a name is not cut for it. Words keep their own meaning: “Failed” does not stand for “Needs you”.
  const partsOn = (some: Part[], wide: number) => {
    const fits = (label: string, word: string, size: number, named: number) => (ems(label) * named + ems(word) * size) * grown * 0.94 + 10 <= wide;
    const [size, named] = [[15, 15], [13, 15], [13, 13]].find(([size, named]) => some.every(({ label, value, state }) => !state || fits(label, value ?? STATES[state], size, named))) ?? [13, 15];
    return some.map((part) => ({ size, named, part: part.state ? { ...part, value: [part.value, (!part.value || /\d/.test(part.value)) && STATES[part.state]].find((word) => word && fits(part.label, word, size, named)) || '' } : part }));
  };
  const pieces = (space: number, most: number, wide: number, thick = false): { used: number; text: React.ReactNode } => {
    const bar = small || !parts.some((part) => part.level !== undefined) ? 0 : thick ? 16 : large ? 8 : 4, row = tall(15) + (bar && bar + INSIDE), least = small ? 0 : INSIDE;
    const fits = Math.min(most, Math.floor((space + least) / (row + least))), some = parts.length <= fits ? parts : partsIn(parts, Math.max(1, fits - 1));
    if (thick && some.length < parts.length) return pieces(space, most, wide);
    if (fits < 1 || !parts.length) return { used: 0, text: null };
    const more = fits > 1 ? parts.length - some.length : 0, count = some.length + (more ? 1 : 0), gap = small ? 0 : Math.min(APART, (space - count * row) / Math.max(1, count - 1));
    return { used: count * (row + gap) - gap, text: (
      <View style={{ gap }}>
        {partsOn(some, wide).map((one, i) => <PartLine key={i} {...one} bar={bar} c={c} most={LARGEST} />)}
        {more > 0 && say(`${more} more`, 13, c.soft)}
      </View>
    ) };
  };

  // A number with a meter, with parts, or with the bars of the time before: its name first, then these.
  if (parts.length || level !== null || (medium && bars && now.before?.length)) {
    const wide = medium && (parts.length || items.length || bars) ? half : room, right = half;
    const number = figure(wide), meter = level !== null && <Meter level={level} c={c} bad={bad || now.note_tone === 'bad'} high={8} />;
    const top = <View style={{ gap: 4 }}>{say(label, 13, c.strong, 1, semi)}{number.text}</View>;
    const said = tell(number.unit, wide), left = high - tall(13) - 4 - number.high - 8;
    if (small) {
      const first = partsIn(parts, 1)[0] ?? (items[0] && { label: items[0].title, value: items[0].side });
      const line = first && (first.state || !said.text) ? <PartLine {...partsOn([first], room)[0]} c={c} most={LARGEST} /> : said.text;
      return <View style={card}>{top}{meter ? <View style={{ gap: 8 }}>{meter}{left >= 14 + (line === said.text ? said.high : tall(15)) && line}</View> : <View style={{ height: pieces(left, 3, room).used }}>{pieces(left, 3, room).text}</View>}</View>;
    }
    if (medium) return (
      <View style={{ ...card, flexDirection: 'row' }}>
        <View style={{ width: wide, justifyContent: 'space-between' }}><View style={{ gap: 4 }}>{top}{left >= said.high + (meter ? 16 : 0) && said.text}</View>{meter}</View>
        {wide < room && <View style={{ width: right, justifyContent: bars ? 'flex-end' : 'flex-start' }}>
          {bars ? <Bars bars={bars} before={now.before} height={high} c={c} /> : parts.length ? pieces(high, parts.some((part) => part.level !== undefined) ? 3 : 4, right).text : column(high)}
        </View>}
      </View>
    );
    const space = left - said.high - (meter ? 8 + APART : 0) - APART, thick = parts.length <= 4 && !meter && !items.length && parts.some((part) => part.level !== undefined);
    const some = pieces(space, parts.some((part) => part.level !== undefined) ? 6 : 8, room, thick), rows = table(items, space - some.used - 12, room);
    return (
      <View style={{ ...card, justifyContent: 'flex-start' }}>
        {top}
        {said.text && <View style={{ marginTop: 4 }}>{said.text}</View>}
        {meter && <View style={{ marginTop: 12 }}>{meter}</View>}
        {some.used > 0 && <View style={{ marginTop: APART }}>{some.text}</View>}
        {rows.used > 0 && <View style={{ marginTop: APART }}>{rows.shown}</View>}
      </View>
    );
  }

  // A number over time: its name first, and the bars take what is left.
  if (bars) {
    const named = lines(label, 13, room), number = figure(room);
    const beside = medium && !!about && !number.unit && number.taken <= room - half && ems(about.words + about.more) * 13 * grown <= half;
    const whole = [number.unit, about && about.words + about.more].filter(Boolean).join(' · ');
    let said = beside ? { high: 0, text: null } : tell(number.unit, room, !small || ems(whole) * 13 * grown <= room, large ? 2 : 1);
    const taken = () => tall(13, named) + 4 + number.high + (said.high ? said.high + 4 : 0) + 12;
    if (high - taken() < 24) said = { high: 0, text: null };
    if (high - taken() < 16) bars = null;
    // The bars of a large tile give room to one more row.
    const space = high - taken(), { shown: rows, used } = table(large ? items : [], space - 72 - 12, room);
    return (
      <View style={card}>
        <View>
          {say(label, 13, c.strong, named, semi)}
          <View style={{ height: 4 }} />
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            {number.text}
            {beside && <View style={{ width: half }}>{tell('', half).text}</View>}
          </View>
          {said.text && <View style={{ marginTop: 4 }}>{said.text}</View>}
        </View>
        {bars && <Bars bars={bars} before={now.before} height={rows.length ? space - 12 - used : space} c={c} />}
        {rows.length > 0 && <View style={{ height: used, marginTop: 12 }}>{rows}</View>}
      </View>
    );
  }

  // A number of things.
  const squares = now.squares?.length ? now.squares : null, item = items.find(({ urgent }) => urgent) ?? items[0];
  const beside = medium && (items.length > 0 || (squares?.length ?? 0) > 1);

  if (large && (items.length > 0 || (squares?.length ?? 0) > 1)) {
    const number = figure(room), named = lines(label, 13, room), said = squares && items.length ? { high: 0, text: null } : tell(number.unit, room); // The squares and the rows say it better.
    const lanes = squares ? squares.length * (Math.round(16 * grown) + 4) + 12 : 0;
    const rows = table(items, high - tall(13, named) - 4 - number.high - (said.high ? said.high + 4 : 0) - lanes - APART, room).shown;
    return (
      <View style={{ ...card, justifyContent: 'flex-start' }}>
        <View style={{ gap: 4 }}>{say(label, 13, c.strong, named, semi)}{number.text}{said.text}</View>
        {squares && <View style={{ marginTop: 12 }}><Lanes squares={squares} wide={room} c={c} most={LARGEST} /></View>}
        <View style={{ marginTop: APART }}>{rows}</View>
      </View>
    );
  }

  const wide = beside ? half : room, number = figure(wide), named = lines(label, 13, wide);
  let left = high - tall(13, named) - 4 - number.high - 8;
  const most = large ? 24 : small ? 16 : 12, lanes = beside && !item; // Then the groups stand to the right, also the first one.
  const drawn = left < 12 || !squares || lanes ? null : squaresIn(squares[0].value, wide, Math.min(left, large ? 80 : 36), most);
  left -= drawn?.high ? drawn.high + 8 : 0;
  let said = tell(number.unit, wide);
  // The title of a row says enough without its figure. A name says nothing without its number, which goes below it when it has no
  // room beside it. When both do not fit, neither is there.
  if (!said.text && !beside && item) {
    const one = pair(item.title, item.side, 15, wide), under = !one && !!item.fact, size = under ? 13 : 15, count = one ? 1 : lines(item.title, size, wide, under ? 3 : 2);
    if (count < 3) said = { high: tall(size, count) + (under ? tall(15) : 0), text: (
      <View style={!under && { flexDirection: 'row', gap: 8 }}>
        <View style={!under && { flex: 1 }}>{say(item.title, size, item.urgent ? c.bad : under ? c.soft : c.ink, count, item.fact ? undefined : semi)}</View>
        {!!item.side && (one || under) && say(item.side, 15, c.ink, 1, semi)}
      </View>
    ) };
  }
  const below = !!drawn?.high && said.high + 4 <= left; // Squares stand at the bottom, and then the words follow the number.
  const main = (
    <View style={{ width: wide, flex: beside ? undefined : 1, justifyContent: 'space-between' }}>
      <View style={{ gap: 4 }}>{say(label, 13, c.strong, named, semi)}{number.text}{below && said.text}</View>
      {!below && said.high <= left && said.text}
      {squares && !!drawn?.high && <View accessible role="img" aria-label={saidOf(squares.slice(0, 1))}><Squares value={squares[0].value} one={drawn.one} wide={wide} color={c.strong} /></View>}
    </View>
  );
  if (!beside) return <View style={card}>{main}</View>;
  // The second column has the order of the first one: a name, the next main thing, and what is said of it at the bottom. Or it has the next numbers.
  const figures = item && (item.fact || !item.sub), head = figures || item?.head === label ? '' : item?.head || ''; // The name of the number is not there twice.
  return (
    <View style={{ ...card, flexDirection: 'row' }}>
      {main}
      <View style={{ width: half, justifyContent: 'space-between' }}>
        {!item ? <View style={{ flex: 1, justifyContent: 'flex-end' }}><Lanes squares={squares!} wide={half} c={c} most={LARGEST} /></View> : figures ? column(high) : <>
          <View style={{ gap: 4 }}>
            {!!head && say(head, 13, c.strong, 1, semi)}
            {flow(item.title, half, high - (item.head ? tall(13) + 4 : 0) - tall(13) - 8, item.urgent ? c.bad : c.ink).text}
          </View>
          {say([item.sub, item.side].filter(Boolean).join(' · '), 13, c.soft)}
        </>}
      </View>
    </View>
  );
}

const press = (on: boolean) => ({ opacity: on ? 0.6 : 1 });

// Everything that a widget shows, at full size.
export function Tiles({ session }: { session: Session }) {
  const c = useLook(session);
  const [lead, ...next] = session.display!.tiles;
  const [over, setOver] = useState<string>(); // The name of the period that all numbers show, when they have it.
  const facts = next.filter((tile) => tile.kind !== 'list'), lists = next.filter((tile) => tile.kind === 'list');
  return (
    <View style={{ gap: 24 }}>
      {lead.tasks ? <Tasks tile={lead} c={c} /> : lead.kind === 'list' ? <List tile={lead} c={c} /> : <Main tile={lead} over={over} onOver={setOver} c={c} />}
      {facts.length > 0 && <View>{facts.map((tile, i) => {
        const now = overOf(tile, over), bars = barsOf(now), own = tile.periods && tile.periods.some(({ label }) => !lead.periods?.some((one) => one.label === label));
        return (
          <View key={tile.id} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12, paddingBottom: i < facts.length - 1 ? 12 : 0, gap: 12 }}>
            {own && <Periods tile={tile} over={now.over} onOver={setOver} c={c} />}
            <Line item={factOf(now, c)} c={c} />
            {bars && <Bars bars={bars} before={now.before} height={40} c={c} />}
            {now.level !== undefined && <Meter level={now.level} c={c} bad={now.note_tone === 'bad'} high={8} />}
            <Parts tile={now} c={c} />
            {!!now.squares?.length && <Measured>{(wide) => <Lanes squares={now.squares!} wide={wide} c={c} count />}</Measured>}
          </View>
        );
      })}</View>}
      {lists.map((tile) => <List key={tile.id} tile={tile} c={c} />)}
    </View>
  );
}

// All parts of a number.
const Parts = ({ tile, c }: { tile: Tile; c: Colors }) => tile.parts?.length ? (
  <View testID="parts" style={{ marginTop: 16, gap: 12 }}>{tile.parts.map((part, i) => <PartLine key={i} part={part} bar={8} c={c} />)}</View>
) : null;

// Its content knows how wide it is.
function Measured({ children }: { children: (wide: number) => React.ReactNode }) {
  const [wide, setWide] = useState(0);
  return <View onLayout={(e) => setWide(Math.floor(e.nativeEvent.layout.width))} style={{ minHeight: 1 }}>{wide > 0 && children(wide)}</View>;
}

function Periods({ tile, over, onOver, c }: { tile: Tile; over?: string; onOver: (label: string) => void; c: Colors }) {
  return (
    <View role="radiogroup" aria-label={`Period of ${tile.label}`} style={{ flexDirection: 'row', alignSelf: 'flex-start', borderRadius: 18, backgroundColor: c.fill }}>
      {tile.periods!.map(({ label }) => (
        <Pressable key={label} testID={`period-${label}`} role="radio" aria-checked={label === over} hitSlop={{ top: 4, bottom: 4 }} onPress={() => onOver(label)}
          style={({ pressed }) => ({ minHeight: 36, justifyContent: 'center', paddingHorizontal: 13, borderRadius: 18, backgroundColor: label === over ? c.ink : undefined, ...press(pressed) })}>
          <Text maxFontSizeMultiplier={2} style={{ fontSize: 15, ...semi, color: label === over ? c.on : c.ink }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// The main number at full size, in the same order as on its tile.
function Main({ tile, over, onOver, c }: { tile: Tile; over?: string; onOver: (label: string) => void; c: Colors }) {
  const { fontScale } = useWindowDimensions();
  const now = overOf(tile, over), bars = barsOf(now), about = aboutOf(now, c), level = levelOf(now), bad = now.tone === 'bad';
  const name = <Text style={{ color: c.strong, fontSize: 15, lineHeight: 20, flexShrink: 1, ...semi }}>{now.label}</Text>;
  return (
    <Measured>{(wide) => {
      const value = now.value ?? (bars ? '' : NONE), one = fit(value, wide, LARGE_NUMBERS), long = one < 28;
      const number = now.text ? <Text {...even} selectable maxFontSizeMultiplier={1.6} style={{ ...big(28), color: bad ? c.bad : c.ink }}>{value}</Text> : value !== '' && <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 4, ...hang(one) }}>
        <Text allowFontScaling={long} style={{ ...big(long ? 20 : one), color: bad ? c.bad : value === NONE ? c.soft : c.ink }}>{value}</Text>
        {!!now.unit && <Text style={{ color: c.soft, fontSize: 15 }}>{now.unit}</Text>}
      </View>;
      return (
        <View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
            {name}
            {tile.periods && <Periods tile={tile} over={now.over} onOver={onOver} c={c} />}
          </View>
          {number}
          {about && <Text style={{ marginTop: 4, color: about.color, fontSize: 15, lineHeight: 20, ...(about.bold && semi) }}>{about.words}<Text style={{ color: c.soft, fontWeight: '400' }}>{about.more}</Text></Text>}
          {bars && <View style={{ marginTop: 16 }}><Bars bars={bars} before={now.before} height={132} c={c} /></View>}
          {!!now.squares?.length && <View style={{ marginTop: 16 }}><Lanes squares={now.squares} wide={wide} c={c} count /></View>}
          {level !== null && <View style={{ marginTop: 16 }}><Meter level={level} c={c} bad={bad || now.note_tone === 'bad'} /></View>}
          <Parts tile={now} c={c} />
        </View>
      );
    }}</Measured>
  );
}

// A row with an address opens it.
function Opens({ row, id, says, children }: { row: Row; id: string; says: string; children: React.ReactNode }) {
  if (!row.url?.startsWith('https://')) return <View style={{ flex: 1 }}>{children}</View>;
  return <Pressable testID={id} accessibilityRole="link" accessibilityLabel={`${says}. Opens the link.`}
    onPress={() => { Linking.openURL(row.url!).catch(() => undefined); }} style={({ pressed }) => ({ flex: 1, minHeight: 44, marginVertical: -4, paddingVertical: 4, ...press(pressed) })}>{children}</Pressable>;
}
const Note = ({ note, c }: { note?: string; c: Colors }) => note ? <Text selectable style={{ color: c.soft, fontSize: 13, lineHeight: 16, marginTop: 4 }}>{note}</Text> : null;

function List({ tile, c }: { tile: Tile; c: Colors }) {
  const { rows, count } = listOf(tile);
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 8 }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: c.strong, fontSize: 15, lineHeight: 20, ...semi }}>{tile.label}</Text>
        {count > 0 && <Text style={{ color: c.soft, fontSize: 15, lineHeight: 20 }}>{count}</Text>}
      </View>
      {rows.length === 0 && <Text style={{ color: c.soft, fontSize: 15, lineHeight: 20 }}>{tile.empty ?? 'Nothing yet'}</Text>}
      {rows.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12, paddingBottom: i < rows.length - 1 ? 12 : 0 }}>
          <Opens row={row} id={`row-${tile.id}-${i}`} says={[row.title, row.detail, row.note].filter(Boolean).join('. ')}>
            <Line item={itemOf(row)} c={c} link={!!row.url} />
            <Note note={row.note} c={c} />
          </Opens>
        </View>
      ))}
    </View>
  );
}

// The things to do: the first one large, as on the tile, and all others below it.
function Tasks({ tile, c }: { tile: Tile; c: Colors }) {
  const { rows, count } = listOf(tile), [task, ...rest] = rows, more = count - rows.length;
  const says = (row: Row) => [row.title, row.detail, dueOf(row.due)?.word, dueOf(row.due)?.date ?? 'No date', row.note].filter(Boolean).join('. ');
  if (!task) return <Text testID="tasks" accessibilityLiveRegion="polite" style={{ ...big(28), color: c.ink }}>{tile.empty ?? 'Nothing to do'}</Text>;
  return (
    <View>
      <Text testID="tasks" accessibilityLiveRegion="polite" style={{ color: c.strong, fontSize: 15, lineHeight: 20, ...semi }}>{`${count} need${count === 1 ? 's' : ''} you`}</Text>
      <View style={{ flexDirection: 'row', marginTop: 12 }}>
        <Opens row={task} id={`row-${tile.id}-0`} says={says(task)}>
          {!!task.detail && <Text style={{ color: c.soft, fontSize: 15, lineHeight: 20, marginBottom: 4 }}>{task.detail}</Text>}
          <Text {...even} maxFontSizeMultiplier={1.6} style={{ ...big(28), color: c.ink }}>{task.title}{!!task.url && <Text style={{ fontWeight: '400', fontSize: 20 }}>{'\u00a0↗'}</Text>}</Text>
          <Note note={task.note} c={c} />
          <View style={{ marginTop: 12 }}><Due due={task.due} c={c} /></View>
        </Opens>
      </View>
      <View style={{ marginTop: 16 }}>{rest.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12, paddingBottom: more > 0 || i < rest.length - 1 ? 12 : 0 }}>
          <Day due={row.due} c={c} />
          <Opens row={row} id={`row-${tile.id}-${i + 1}`} says={says(row)}>
            <Line item={{ title: row.title, word: dueOf(row.due)?.word, sub: row.detail ?? '', side: '' }} c={c} link={!!row.url} />
            <Note note={row.note} c={c} />
          </Opens>
        </View>
      ))}</View>
      {more > 0 && <Text style={{ color: c.soft, fontSize: 13, lineHeight: 16, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12 }}>{`${more} more`}</Text>}
    </View>
  );
}

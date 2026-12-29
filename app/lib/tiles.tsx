import React, { useEffect, useState } from 'react';
import { Image, Linking, PixelRatio, Platform, Pressable, Text, View, useColorScheme, useWindowDimensions } from 'react-native';
import { pageOf, pictureOf, type Session, type Size, type Tile } from './data';
import { ems, fit } from './grid';
import type { Mac } from './mac';
import { Page } from './page';
import { hueOf, useTheme, type Theme } from './theme';
import { widgetScale } from './widget-refresh';

export const Connection = React.createContext<Mac | null>(null);

const toneOf = (t: Theme, tone?: string): string => (tone === 'good' ? t.good : tone === 'bad' ? t.bad : t.ink);
const NONE = '—'; // The value of a number that nobody has sent yet.
const mark = (bad?: boolean): string => (bad ? '!\u00a0' : ''); // Bad news has a sign and not only a colour.
const hasBars = (tile: Tile) => (tile.bars ?? []).some((bar) => bar !== 0);

// The bars of a tile, the newest last and the strongest. They stand on zero, and one below zero hangs from it.
function Bars({ bars, height, hue: [strong, rest] }: { bars: number[]; height: number; hue: string[] }) {
  const top = Math.max(...bars, 0), scale = height / (top - Math.min(...bars, 0) || 1);
  const said = `Chart of ${bars.length} values. The newest is ${bars[bars.length - 1]}, the highest ${Math.max(...bars)} and the lowest ${Math.min(...bars)}.`;
  return (
    <View testID="bars" accessible role="img" aria-label={said} style={{ flexDirection: 'row', gap: bars.length > 16 ? 2 : 4, height }}>
      {bars.map((bar, i) => (
        <View key={i} style={{ flex: 1, marginTop: Math.min(height - 2, (top - Math.max(bar, 0)) * scale), height: Math.max(2, Math.abs(bar) * scale), borderRadius: 3, backgroundColor: i === bars.length - 1 ? strong : rest }} />
      ))}
    </View>
  );
}

// Everything that a widget shows, at full size.
export function Tiles({ session: { id, display } }: { session: Session }) {
  const t = useTheme();
  const { accent, tiles } = display!;
  const numbers = tiles.filter((tile) => tile.kind !== 'list');
  const lists = tiles.filter((tile) => tile.kind === 'list');
  const primary = numbers.length === 1 || numbers[0]?.kind === 'hero';
  return (
    <View style={{ gap: 14 }}>
      {numbers.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 }}>
        {numbers.map((tile, i) => (
          <View key={tile.id} style={{ width: primary && i === 0 ? '100%' : '50%', paddingRight: primary && i === 0 ? 0 : 8 }}>
            <Text style={{ color: toneOf(t, tile.tone), fontSize: primary && i === 0 ? 34 : 24, fontWeight: '700' }}>
              {tile.value ?? NONE}<Text style={{ fontSize: 14, fontWeight: '500', color: t.soft }}>{tile.unit ? ` ${tile.unit}` : ''}</Text>
            </Text>
            <Text numberOfLines={2} style={{ color: t.soft, fontSize: 13 }}>{tile.label}</Text>
            {tile.note && <Text style={{ color: tile.note_tone ? toneOf(t, tile.note_tone) : t.soft, fontSize: 13, marginTop: 3 }}>{tile.note}</Text>}
            {tile.delta && <Text style={{ color: tile.delta.up ? t.good : t.bad, fontSize: 13 }}>
              {mark(!tile.delta.up)}{tile.delta.rise ? '↑' : '↓'} {tile.delta.text}<Text style={{ color: t.soft }}>{tile.delta.label ? ` ${tile.delta.label}` : ''}</Text>
            </Text>}
            {hasBars(tile) && <View style={{ marginTop: 10 }}><Bars bars={tile.bars!} height={primary && i === 0 ? 72 : 36} hue={t.hues[hueOf(id, tile.tone, accent)]} /></View>}
            {!hasBars(tile) && shareOf(tile.value) !== null && <Gauge share={shareOf(tile.value)!} high={8} color={t.hues[hueOf(id, tile.tone, accent)][0]} />}
          </View>
        ))}
      </View>}
      {lists.map((tile) => (
        <View key={tile.id} style={{ gap: 6 }}>
          <Text style={{ color: t.soft, fontSize: 13, fontWeight: '600' }}>{tile.label}{tile.count ? ` · ${tile.count}` : ''}</Text>
          {(tile.rows ?? []).length === 0 && <Text style={{ color: t.soft, fontSize: 15 }}>{tile.empty ?? 'Nothing yet'}</Text>}
          {(tile.rows ?? []).map((row, i) => {
            const body = <>
              <Text numberOfLines={3} style={{ color: row.urgent ? t.bad : t.ink, fontSize: 15 }}>
                {mark(row.urgent)}{row.title}<Text style={{ color: t.soft }}>{row.detail ? `  ${row.detail}` : ''}{row.url ? '  ↗' : ''}</Text>
              </Text>
              {!!row.note && <Text numberOfLines={4} style={{ color: t.soft, fontSize: 13, marginTop: 2 }}>{row.note}</Text>}
            </>;
            // A row with an address opens it.
            return row.url
              ? <Pressable key={i} testID={`row-${tile.id}-${i}`} accessibilityRole="link" accessibilityLabel={[row.title, row.detail, row.note, 'Opens the link.'].filter(Boolean).join('. ')}
                  onPress={() => { if (row.url!.startsWith('https://')) Linking.openURL(row.url!).catch(() => undefined); }}
                  style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}>{body}</Pressable>
              : <View key={i} style={{ paddingVertical: 6 }}>{body}</View>;
          })}
        </View>
      ))}
    </View>
  );
}

// The frames that a page fits, in points.
const FRAME: Record<Size, [number, number]> = { small: [170, 170], medium: [364, 170], large: [364, 382] };

// The Mac draws a picture of a page. With no Mac, this device draws the page itself.
// A tile shows the whole frame at the width of the tile, so nothing of the page is cut. `tile` is absent at full size.
export function Picture({ session, tile }: { session: Session; tile?: { width: number; height: number } }) {
  const t = useTheme();
  const dark = useColorScheme() === 'dark';
  const mac = React.useContext(Connection)!;
  const size = tile ? session.size ?? 'medium' : 'large';
  const [wide, high] = FRAME[size];
  const scale = tile ? tile.width / wide : 1;
  const frame = `${session.id}/${size}/${dark}`;
  const [picture, setPicture] = useState<{ frame: string; found: string } | null>(null);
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
      <Text maxFontSizeMultiplier={tile && LARGEST} numberOfLines={tile && Math.floor((tile.height - 2 * PAD) / (20 * LARGEST))} style={{ color: t.soft, fontSize: 15, lineHeight: 20 }}>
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

const PAD = 14;
// The height of the name and the age below a tile.
export const labelHigh = () => Math.round(6 + 32 * Math.min(LARGEST, PixelRatio.getFontScale()));
export const LARGEST = 1.4; // Text in a tile grows this much at most with the text size of the phone. The full widget grows with all of it.

interface Item { title: string; unit?: string; detail?: string; urgent?: boolean; row?: boolean; head?: string; share?: number | null }

// How full a share is. Only a percentage up to 100 has a gauge.
const shareOf = (value = ''): number | null => (/^\d+(\.\d+)?%$/.test(value) && parseFloat(value) <= 100 ? parseFloat(value) : null);
const Gauge = ({ share, high, color }: { share: number; high: number; color: string }) => (
  <View style={{ height: high, marginVertical: 5, borderRadius: high / 2, backgroundColor: `${color}33` }}>
    <View style={{ width: `${share}%`, minWidth: high, height: high, borderRadius: high / 2, backgroundColor: color }} />
  </View>
);

// The first view of a widget: its main number, one chart, and as many of its next numbers and rows as fit. The height of each
// part is known before it is drawn, so a part that does not fit is left out and nothing is cut.
export function Face({ session, width, height, working }: { session: Session; width: number; height: number; working: React.ReactNode }) {
  const t = useTheme();
  const grown = Math.min(LARGEST, useWindowDimensions().fontScale);
  const { id, line, picture, state, reason, size = 'medium' } = session;
  const first = session.first_view ?? session.display;
  const [lead, ...next] = first?.tiles ?? [];
  const box = { width, height, borderRadius: 24, overflow: 'hidden', backgroundColor: t.card } as const;
  if (!first && picture) return <View style={box}><Picture session={session} tile={{ width, height }} /></View>;

  const room = width - 2 * PAD, high = height - 2 * PAD, small = size === 'small', large = size === 'large';
  const tall = (points: number, lines = 1) => Math.round(points * 1.28) * lines * grown;
  const say = (words: React.ReactNode, points: number, color: string, most = 1, bold = false) => (
    <Text maxFontSizeMultiplier={LARGEST} numberOfLines={most} style={{ color, fontSize: points, lineHeight: Math.round(points * 1.28), fontWeight: bold ? '600' : '400' }}>{words}</Text>
  );
  // Words of any length, as large as the place allows.
  const flow = (words: string, wide: number, space: number, sizes: number[], color: string, bold = false) => {
    const longest = Math.max(...words.split(/\s+/).map(ems));
    const need = (one: number) => {
      const full = ems(words) * one * grown / wide;
      return tall(one, full <= 1 ? 1 : Math.ceil(full * 1.1));
    };
    const points = sizes.find((one) => longest * one * grown <= wide && need(one) <= space) ?? sizes[sizes.length - 1];
    return { high: Math.min(space, need(points)), text: say(words, points, color, Math.max(1, Math.floor(space / tall(points))), bold || points > 15) };
  };
  if (!lead) return (
    <View style={{ ...box, padding: PAD, justifyContent: 'center', alignItems: !line && state === 'working' ? 'center' : 'stretch' }}>
      {!line && state === 'working' ? working : flow(line || reason || 'No answer yet', room, high, line ? [28, 24, 20, 17, 15, 13] : [17, 15, 13], line ? t.ink : t.soft).text}
    </View>
  );
  // The lines that words need. The widths are a little too large, so words on one line always fit.
  const lines = (words: string, points: number, wide: number, bold = false) => ems(words) * points * grown * (bold ? 1 : 0.92) > wide ? 2 : 1;

  const hue = t.hues[hueOf(id, lead.tone, first?.accent)];
  const bars = hasBars(lead) ? lead.bars!.slice(small ? -14 : -30) : null;
  const share = bars ? null : shareOf(lead.value), thick = large ? 14 : 8;
  const value = lead.kind === 'list' ? String(lead.count ?? (lead.rows ?? []).length) : lead.value ?? (bars ? '' : NONE);
  const items: Item[] = [...(lead.kind === 'list' ? [lead] : []), ...next].flatMap((tile): Item[] => tile.kind === 'list'
    ? (tile.rows ?? []).map((row, i) => ({ title: row.title, detail: row.detail, urgent: row.urgent, row: true, head: large && tile !== lead && i === 0 ? tile.label : undefined }))
    : tile.value ? [{ title: tile.value, unit: tile.unit && ` ${tile.unit}`, detail: tile.label, urgent: tile.tone === 'bad', share: large ? shareOf(tile.value) : null }] : []);
  const beside = size === 'medium' && !bars && items.length > 1; // The next numbers and rows stand to the right of the main one.
  const alone = !bars && items.length === 0;

  const most = Math.floor(large ? (alone ? 120 : !bars && items.length < 4 ? Math.min(120, high * (items.length === 1 ? 0.32 : 0.25)) : 60) : high * (alone ? 0.4 : small ? 0.31 : 0.34));
  const wide = beside ? Math.floor(room * Math.max(0.36, Math.min(0.39, ems(value) * most / room))) : room;
  // A label that is too long for two lines loses its last part, such as a time.
  const bad = lead.tone === 'bad', title = mark(bad) + (ems(lead.label) * 13 * grown > wide * 1.8 ? lead.label.replace(/ · [^·]*$/, '') : lead.label);
  const labelLines = lines(title, 13, wide, true);

  // What the writer says of the number: how it changed, or a note, or that a list is empty.
  const empty = [lead, ...next].find((tile) => tile.kind === 'list' && !(tile.rows ?? []).length);
  let before = '', about = lead.delta ? `${mark(!lead.delta.up && !bad)}${lead.delta.rise ? '↑' : '↓'}\u00a0${lead.delta.text}`
    : lead.note || (items.length ? '' : empty?.empty ?? (empty ? 'Nothing yet' : ''));
  let versus = lead.delta?.label && (large || !bars) ? ` ${lead.delta.label}` : '';
  const color = lead.delta ? (lead.delta.up ? t.good : t.bad) : lead.note_tone ? toneOf(t, lead.note_tone) : t.soft;
  const under = () => (before || about ? lines(before + about + versus, 13, wide, !!lead.delta) : 0);

  const one = fit(value, wide, Math.max(22, Math.min(most, Math.floor((high - tall(13, labelLines + under()) - (bars ? 32 : 0)) / 1.15))));
  const words = one < 24 && /\s/.test(value) ? flow(value, wide, high * 0.45, [24, 20, 17, 15, 13], t.ink, true) : null;
  const numberHigh = words ? words.high : value ? Math.round(one * 1.15) : 0;
  const taken = words ? wide : ems(value) * one;
  const unit = lead.unit && taken + 5 + ems(lead.unit) * 15 * grown <= wide ? lead.unit : '';
  if (lead.unit && !unit) { // A unit with no room beside the number goes below it.
    before = lead.unit + (about && ' · ');
    if (!large) versus = '';
  }
  if (tall(13, labelLines + under()) + numberHigh > high) before = about = '';
  const right = !!about && !before && !!bars && !!value && taken + (unit ? 5 + ems(unit) * 15 * grown : 0) + 12 + ems(about + versus) * 13 * grown <= room;
  const aboutLines = right ? 0 : under();
  const quiet = { color: t.soft, fontWeight: '400' } as const;
  const flat = Platform.OS === 'web' && { lineHeight: 0 }; // In a browser, smaller words in a line would make the line higher.
  const aboutWords = !!(before || about) && say(<><Text style={quiet}>{before}</Text>{about}<Text style={quiet}>{versus}</Text></>, 13, color, Math.max(1, aboutLines), !!lead.delta);

  let left = high - tall(13, labelLines) - numberHigh - tall(13, aboutLines) - (share === null ? 0 : thick + 10);
  const chart = bars && left > 26 ? Math.min(left - Math.min(10, left - 24), large ? Math.min(128, high * 0.38) : high) : 0;
  left = beside ? high : left - (chart ? chart + 26 : 10);

  // Large puts two numbers beside each other.
  const across = beside ? room - 16 - wide : room;
  // The numbers and rows that fit, at `big` times their smallest size. A row title has up to `most` lines.
  const lay = (big: number, most: number) => {
    const panel: React.ReactNode[] = [], note = Math.round(12 * Math.sqrt(big));
    let shown = 0, space = left, cut = false;
    while (shown < items.length && !(small && (chart || shown))) {
      const [one, two] = items.slice(shown);
      const pair = large && !one.row && two && !two.row ? [one, two] : [one];
      const each = large && !one.row ? across / 2 - 18 : across - 10;
      const sized = pair.map((item) => {
        const points = Math.round((item.row ? 14 : 17) * big), bold = !item.row || !!item.urgent;
        const words = mark(item.urgent) + item.title, top = item.row && most > 1 ? lines(words, points, each, bold) : 1;
        const below = !item.detail || (item.row && small) ? 0 : item.row ? 1 : lines(item.detail, note, each);
        const over = (long: number, count: number) => long * grown > each * (count > 1 ? 1.8 : 1);
        if (over(ems(words) * points * (bold ? 1 : 0.92) + ems(item.unit ?? '') * note, top) || (below && over(ems(item.detail!) * note * 0.92, below))) cut = true;
        return { item, points, bold, top, below };
      });
      const gap = shown ? (large ? 12 : 6) : 0;
      space -= gap + (one.head ? tall(12) + 6 : 0) + Math.max(...sized.map(({ item, points, top, below }) => tall(points, top) + tall(note, below) + (item.share == null ? 0 : 16)));
      if (space < 0) break;
      shown += pair.length;
      panel.push(
        <View key={shown} style={{ gap: 6, marginTop: gap }}>
          {!!one.head && say(one.head, 12, t.soft, 1, true)}
          <View style={{ flexDirection: 'row', gap: 16 }}>
            {sized.map(({ item, points, bold, top, below }, at) => (
              <View key={at} style={{ width: each + 10, flexDirection: 'row', gap: 7 }}>
                <View style={{ width: 3, borderRadius: 2, backgroundColor: item.urgent ? t.bad : hue[1] }} />
                <View style={{ flex: 1 }}>
                  {say(<><Text style={{ color: t.bad }}>{mark(item.urgent)}</Text>{item.title}{!!item.unit && <Text style={{ ...quiet, fontSize: note, ...flat }}>{item.unit}</Text>}</>, points, item.urgent && !item.row ? t.bad : item.title === NONE ? t.soft : t.ink, top, bold)}
                  {below > 0 && say(item.detail, note, t.soft, below)}
                  {item.share != null && <Gauge share={item.share} high={6} color={hue[0]} />}
                </View>
              </View>
            ))}
          </View>
        </View>,
      );
    }
    return { panel, shown, cut };
  };
  // A short list has larger words, so that it fills the tile: the largest that hide no item and cut no words.
  const least = lay(1, small ? 2 : 1);
  const { panel } = (small ? [] : [2.4, 2, 1.6, 1.4, 1.2, 1]).filter((big) => big <= Math.max(1.6, large && !chart ? 2.8 - 0.4 * items.length : 0)).map((big) => ({ big, ...lay(big, 2) })).find(({ big, shown, cut }) => shown === least.shown && (big === 1 || !cut)) ?? least;

  const foot = !chart && (beside || panel.length === 0); // Nothing stands below the main number, so what is said of it goes to the bottom.
  const more = (
    <View>
      {!right && aboutWords}
      {share !== null && <Gauge share={share} high={thick} color={hue[0]} />}
    </View>
  );
  return (
    <View style={{ ...box, padding: PAD, flexDirection: beside ? 'row' : 'column', justifyContent: 'space-between' }}>
      <View style={{ width: wide, ...(foot && { flex: beside ? undefined : 1, justifyContent: 'space-between' }) }}>
        <View>
          {say(title, 13, hue[0], labelLines, true)}
          {words ? words.text : value !== '' && <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}>
            <Text allowFontScaling={false} numberOfLines={1} style={{ color: bad ? t.bad : value === NONE ? t.soft : t.ink, fontSize: one, lineHeight: numberHigh, fontWeight: '700' }}>{value}</Text>
            {!!unit && say(unit, 15, t.soft)}
            {right && <View style={{ flex: 1, alignItems: 'flex-end' }}>{aboutWords}</View>}
          </View>}
          {!foot && more}
        </View>
        {foot && more}
      </View>
      {chart > 0 && <Bars bars={bars!} height={chart} hue={hue} />}
      {panel.length > 0 && <View style={{ width: across, ...(large && !chart ? { flex: 1, paddingTop: 8, justifyContent: 'space-evenly' } : { justifyContent: 'space-between' }) }}>{panel}</View>}
    </View>
  );
}

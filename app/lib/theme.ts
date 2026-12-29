import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform, useColorScheme } from 'react-native';
import type { ColorName } from './data';

const light = { scheme: 'light', ground: '#F2F2F5', card: '#FFFFFF', ink: '#111113', soft: '#62626A', faint: '#E4E4E9', mine: '#111113', onMine: '#FFFFFF', bad: '#D22B2B' };
const dark: typeof light = { scheme: 'dark', ground: '#000000', card: '#1C1C1F', ink: '#F5F5F7', soft: '#A6A6AF', faint: '#2C2C31', mine: '#F5F5F7', onMine: '#111113', bad: '#FF7A6E' };

// The colors of a widget, in light and in dark. `ground` is the full widget, `strong` its label, its newest bar and its first
// squares, `rest` its other bars and squares, and `restHigh` the same with Increase Contrast. `colorOf` (lib/data.ts) says which one.
const COLORS: Record<ColorName, Record<'ground' | 'ink' | 'soft' | 'line' | 'strong' | 'rest' | 'restHigh', string>[]> = {
  green: [{ ground: '#D5F0E4', ink: '#002415', soft: '#083F28', line: '#A2D0BC', strong: '#00693E', rest: '#8DC2AC', restHigh: '#409270' },
    { ground: '#0E2B22', ink: '#EDFBF5', soft: '#A4DBC1', line: '#1E553E', strong: '#4FD897', rest: '#276D4E', restHigh: '#2E825C' }],
  teal: [{ ground: '#D2EEF3', ink: '#002126', soft: '#083A42', line: '#A0CCD3', strong: '#00606F', rest: '#8BBEC6', restHigh: '#438D99' },
    { ground: '#08292F', ink: '#EDFAFC', soft: '#A4D8E0', line: '#19515A', strong: '#4FD0E4', rest: '#236874', restHigh: '#2C7C8A' }],
  blue: [{ ground: '#DFE6FF', ink: '#0B174C', soft: '#182C7D', line: '#B1BFF8', strong: '#1F45E0', rest: '#9EAFF4', restHigh: '#5C79EA' },
    { ground: '#121E4E', ink: '#F4F6FF', soft: '#BFC8EB', line: '#313F78', strong: '#93A9FF', rest: '#435391', restHigh: '#5A6CB1' }],
  violet: [{ ground: '#EAE1FF', ink: '#241049', soft: '#3F2177', line: '#CBB6F5', strong: '#6A2FD6', rest: '#BEA4F1', restHigh: '#9368E3' },
    { ground: '#27164A', ink: '#F8F6FF', soft: '#D0C5EB', line: '#4B3775', strong: '#BDA0FF', rest: '#604A8F', restHigh: '#7861AC' }],
  pink: [{ ground: '#FDE0EE', ink: '#3C0A24', soft: '#641840', line: '#EBB1CF', strong: '#B01E6B', rest: '#E39EC1', restHigh: '#C95C95' },
    { ground: '#3B1027', ink: '#FFF3F9', soft: '#EBBCD3', line: '#6A2D4D', strong: '#FF8AC4', rest: '#853E63', restHigh: '#A5527C' }],
  orange: [{ ground: '#FFE5D2', ink: '#391700', soft: '#602B08', line: '#EABEA0', strong: '#A84300', rest: '#E1AE8B', restHigh: '#BF6D37' },
    { ground: '#3A1C08', ink: '#FFF6EF', soft: '#EBC6A9', line: '#693C1C', strong: '#FFA35C', rest: '#854F28', restHigh: '#A06234' }],
  gray: [{ ground: '#E6E6EB', ink: '#111113', soft: '#55555D', line: '#B9B9C1', strong: '#111113', rest: '#B9B9C1', restHigh: '#808083' },
    { ground: '#2C2C31', ink: '#F5F5F7', soft: '#B9B9C1', line: '#5B5B63', strong: '#F5F5F7', rest: '#5B5B63', restHigh: '#78787C' }],
  yellow: [{ ground: '#FFD60A', ink: '#111111', soft: '#3D3500', line: '#A98F00', strong: '#111111', rest: '#A98F00', restHigh: '#8D770D' },
    { ground: '#FFD60A', ink: '#111111', soft: '#3D3500', line: '#A98F00', strong: '#111111', rest: '#A98F00', restHigh: '#8D770D' }],
};
// Words that say bad or good news. Yellow is as light in dark mode, so it keeps the dark words.
const WORDS = [{ bad: '#A8201A', good: '#006038' }, { bad: '#FFA198', good: '#6BE3A2' }];

export type Theme = typeof light;
// A switch in the accessibility settings of the phone: read once, and again when it changes.
export const setting = (ask: () => Promise<boolean>, change: 'darkerSystemColorsChanged' | 'reduceTransparencyChanged') => {
  let on = false;
  const readers = new Set<() => void>();
  const set = (now: boolean) => { on = now; readers.forEach((read) => read()); };
  if (Platform.OS === 'ios') {
    ask().then(set).catch(() => undefined);
    AccessibilityInfo.addEventListener(change, set);
  }
  return () => useSyncExternalStore((read) => { readers.add(read); return () => { readers.delete(read); }; }, () => on, () => false);
};
// With Increase Contrast, the quiet words and the lines are stronger.
const useContrast = setting(() => AccessibilityInfo.isDarkerSystemColorsEnabled(), 'darkerSystemColorsChanged');
const strong = [{ ...light, soft: '#3A3A40', faint: '#85858C' }, { ...dark, soft: '#D6D6DC', faint: '#75757D' }];
export const useTheme = (): Theme => {
  const night = useColorScheme() === 'dark', more = useContrast();
  return more ? strong[night ? 1 : 0] : night ? dark : light;
};

// What a widget is drawn with. A page of HTML and a widget with no answer yet have no color (null), so they stand on a plain card.
export const useColors = (name: ColorName | null) => {
  const t = useTheme(), night = useColorScheme() === 'dark' ? 1 : 0, more = useContrast();
  const words = WORDS[name === 'yellow' ? 0 : night];
  if (!name) return { ground: t.card, ink: t.ink, soft: t.soft, line: t.faint, fill: t.faint, strong: t.ink, rest: t.soft, on: t.card, ...words };
  const { restHigh, ...found } = COLORS[name][night];
  // `on`: the words of a button that has the color of the ink. `fill`: a ground for words or for a meter, so it stays pale when
  // the lines become stronger.
  return { ...found, fill: found.line, on: name === 'yellow' ? '#FFFFFF' : found.ground, ...words, ...(more && { soft: found.ink, line: restHigh, rest: restHigh }) };
};
export type Colors = ReturnType<typeof useColors>;

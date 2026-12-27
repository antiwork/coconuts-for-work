import { useColorScheme } from 'react-native';

// A colour of a widget, on a card: its words and its newest bar in the first (4.5:1), its other bars in the second (3:1).
// Red says bad and green says good, so a widget gets them only from its own words.
type Hue = 'green' | 'red' | 'blue' | 'violet' | 'orange' | 'teal' | 'pink';
type Hues = Record<Hue, [strong: string, rest: string]>;

const light = { ground: '#F2F2F5', card: '#FFFFFF', ink: '#111113', soft: '#62626A', faint: '#E4E4E9', mine: '#111113', onMine: '#FFFFFF', good: '#12803E', bad: '#D22B2B', hues: {
  green: ['#12803E', '#52A272'], red: ['#D22B2B', '#E17171'], blue: ['#0A63E0', '#5693EA'], violet: ['#7440EE', '#A07DF3'],
  orange: ['#C04C00', '#D27E47'], teal: ['#007A8F', '#459EAD'], pink: ['#CB2583', '#DC6BAB'],
} as Hues };
const dark: typeof light = { ground: '#000000', card: '#1C1C1F', ink: '#F5F5F7', soft: '#A6A6AF', faint: '#2C2C31', mine: '#F5F5F7', onMine: '#111113', good: '#35D46A', bad: '#FF7A6E', hues: {
  green: ['#35D46A', '#287845'], red: ['#FF7A6E', '#A0534D'], blue: ['#5EA5FF', '#426BA1'], violet: ['#B493FF', '#715F9C'],
  orange: ['#FFA23D', '#8E5F2E'], teal: ['#45CBE2', '#30727F'], pink: ['#FF78C4', '#9B507B'],
} };

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light);

const TONES: Record<string, Hue> = { good: 'green', bad: 'red', calm: 'blue', alt: 'violet', warm: 'orange' };
const STEADY: Hue[] = ['blue', 'orange', 'violet', 'teal', 'pink'];

// The colour of a widget: what its main number says, or the accent that its writer chose, or one that its ID always gives.
export const hueOf = (id: string, tone = '', accent = ''): Hue => TONES[tone] ?? (accent in light.hues ? accent as Hue
  : STEADY[Array.from(id).reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7) % STEADY.length]);

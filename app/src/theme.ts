import { Platform, StatusBar } from 'react-native';

// The colors of the app, black and white as the Exact app, for the light and the dark appearance of the system.
// No brand colour: `accent` is the black (white in dark mode) of a control, `face` the gray of an agent's face, and
// `danger` the only red, for a failure.
export const colors = (scheme: string | null | undefined) => scheme === 'dark'
  ? { background: '#000000', surface: '#1c1c1e', text: '#ffffff', secondary: '#98989f', separator: '#38383a', accent: '#ffffff', onAccent: '#000000', face: '#3a3a3c', onFace: '#ffffff', danger: '#ff6961' }
  : { background: '#ffffff', surface: '#f2f2f7', text: '#000000', secondary: '#6c6c70', separator: '#c6c6c8', accent: '#000000', onAccent: '#ffffff', face: '#3a3a3c', onFace: '#ffffff', danger: '#d70015' };
export type Colors = ReturnType<typeof colors>;

// The room that the system takes at the top (status bar, Dynamic Island) and at the bottom (home indicator) of the
// screen. The app has no safe-area package, so these are the platform's usual values.
export const insets = {
  top: Platform.select({ ios: 59, android: (StatusBar.currentHeight ?? 24) + 8, default: 20 }),
  bottom: Platform.select({ ios: 34, android: 24, default: 24 }),
};

// A fixed-width face that each platform has. On the web the bare `monospace` is Courier, which reads as a heavy serif.
export const mono = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Roboto Mono", monospace',
});

// The sizes of iOS: a large title, body, footnote; a control is 50 high and never under 44.
export const type = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: 0.4 },
  body: { fontSize: 17, lineHeight: 22 },
  subhead: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
} as const;

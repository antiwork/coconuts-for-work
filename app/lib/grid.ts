import type { Size } from './data';

export interface Box { left: number; top: number; width: number; height: number }

const SPAN: Record<Size, [number, number]> = { small: [1, 1], medium: [2, 1], large: [2, 2] };
export const EDGE = 16; // The left and right edge of what a screen shows.
export const GAP = 16; // Between two tiles: the same as the edge of the screen and the edge in a tile.
const BELOW = 24, LEAST = 160, MOST = 200; // `BELOW`: what follows a name is further away than its own tile.
export const LABEL = 36; // The name of a widget and its age, on two lines below its tile.

// The list is a grid, as the Home Screen of a phone is. Small is one square, medium is two beside each other and large is
// two by two. A widget takes the first free place in the order of the list, so a later small one fills a gap.
export const gridOf = (room: number, sizes: Size[], label = LABEL): { boxes: Box[]; width: number; height: number } => {
  const inner = room - 2 * EDGE;
  const columns = 2 * Math.max(1, Math.min(3, Math.floor((inner + GAP) / (2 * (LEAST + GAP)))));
  const cell = Math.max(1, Math.min(MOST, Math.floor((inner + GAP) / columns - GAP)));
  const step = cell + GAP, row = cell + label + BELOW;
  const taken = new Set<string>();
  let rows = 0;
  const boxes = sizes.map((size) => {
    const [w, h] = SPAN[size];
    const places = (x: number, y: number) => Array.from({ length: w * h }, (_, i) => `${x + i % w},${y + Math.floor(i / w)}`);
    let x = 0, y = 0;
    while (x + w > columns || places(x, y).some((place) => taken.has(place))) [x, y] = x + 1 < columns ? [x + 1, y] : [0, y + 1];
    places(x, y).forEach((place) => taken.add(place));
    rows = Math.max(rows, y + h);
    return { left: x * step, top: y * row, width: w * step - GAP, height: h * row - label - BELOW };
  });
  return { boxes, width: columns * step - GAP, height: Math.max(0, rows * row - BELOW) };
};

// The width of a letter in ems, in bold and at about the widest of the fonts that the platforms use.
const em = (letter: string): number => /[\s.,:;·'’|!ijlI]/.test(letter) ? 0.33 : /[-/()frt]/.test(letter) ? 0.45
  : /[a-z]/.test(letter) && !/[mw]/.test(letter) ? 0.62 : /[0-9$€£+−–]/.test(letter) ? 0.66 : /[A-Z]/.test(letter) && !/[MW]/.test(letter) ? 0.76 : 1;

// The width of bold text in ems, and the largest size at which it stays on one line. A browser cannot shrink text to its box.
export const ems = (text: string): number => Array.from(text).reduce((sum, letter) => sum + em(letter), 0);
export const fit = (text: string, width: number, sizes: number[]): number => sizes.find((one) => ems(text) * one <= width) ?? sizes[sizes.length - 1];

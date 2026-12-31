import React from 'react';
// @ts-expect-error The app has no types of react-dom.
import { renderToStaticMarkup } from 'react-dom/server';
import { StyleSheet } from 'react-native';
import { ago, clock, type Session } from '../lib/data';
import { gridOf } from '../lib/grid';
import type { Mac } from '../lib/mac';
import { sealed } from '../lib/page-html';
import { Connection, Face } from '../lib/tiles';
import { wallClock } from './chats';

// Draws the widgets of a person as the screens of a phone, for a chat. A tile comes from the code that the app draws it with.

// The browser that the server has from its platform (https://developers.cloudflare.com/browser-run).
export interface Browser { quickAction(name: 'screenshot', options: object): Promise<Response> }
// `html`: the page of a widget that has nothing else to show.
export type Shown = Session & { html?: string; overdue?: boolean };

const WIDTH = 430, HEIGHT = 932, TOP = 58, NAME = 10, HIGH = 816;
// Dark enough for white words on every part of it.
const WALLPAPER = 'radial-gradient(110% 55% at 85% 0%, #2c7389, transparent 70%), radial-gradient(120% 50% at 0% 100%, #b0603a, transparent 70%), radial-gradient(90% 45% at 100% 80%, #8c475c, transparent 75%), linear-gradient(#12384c, #2a4562 55%, #5d4359)';

const SHADOW = '0 1px 3px #0006'; // The words on the wallpaper.

// How old a value is, when it is over a day old, or over an hour old because a refresh failed or did not come.
const age = ({ shown_at, state, overdue }: Shown) =>
  Date.now() - Date.parse(shown_at ?? '') > (overdue || state === 'failed' ? 1 : 24) * 3_600_000 ? ` · ${ago(shown_at!)} old` : '';

const grid = (widgets: Shown[]) => gridOf(400, widgets.map(({ size = 'medium' }) => size), NAME);

// A widget goes on the first screen with room, as on a phone.
export function screensOf(widgets: Shown[]) {
  const screens: Shown[][] = [];
  for (const widget of widgets) (screens.find((one) => grid([...one, widget]).height <= HIGH) ?? screens[screens.push([]) - 1]).push(widget);
  return screens;
}

function Screen({ widgets, at, of, bar }: { widgets: Shown[]; at: number; of: number; bar: string[] }) {
  const { boxes, width } = grid(widgets);
  return (
    <div style={{ position: 'relative', width: WIDTH, height: HEIGHT, overflow: 'hidden', background: WALLPAPER, color: '#fff', fontFamily: '-apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif' }}>
      <div style={{ position: 'absolute', top: 17, left: 47, right: 47, display: 'flex', justifyContent: 'space-between', fontSize: 16, fontWeight: 600, textShadow: SHADOW }}>{bar.map((one) => <span key={one}>{one}</span>)}</div>
      {widgets.map((widget, i) => (
        <div key={widget.id} style={{ position: 'absolute', left: (WIDTH - width) / 2 + boxes[i].left, top: TOP + boxes[i].top, width: boxes[i].width }}>
          <Face session={widget} width={boxes[i].width} height={boxes[i].height} working={null} html={widget.html} />
          <div style={{ paddingTop: 5, display: 'flex', justifyContent: 'center', fontSize: 13, fontWeight: 500, whiteSpace: 'pre', textShadow: SHADOW }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{widget.title}</span><span>{age(widget)}</span>
          </div>
        </div>
      ))}
      {of > 1 && <div style={{ position: 'absolute', bottom: 14, width: '100%', display: 'flex', justifyContent: 'center', gap: 8 }}>
        {Array.from({ length: of }, (_, i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === at ? '#fff' : '#ffffff66' }} />)}
      </div>}
    </div>
  );
}

// The pages of the screens.
export function pagesOf(widgets: Shown[], zone: string) {
  const now = Date.now(), screens = screensOf(widgets), today = new Date(wallClock(zone)(now)), usual = clock.now;
  const say = (format: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...format }).format(now);
  const bar = [say({ hour: 'numeric', minute: '2-digit' }), say({ weekday: 'short', month: 'short', day: 'numeric' })];
  clock.now = () => new Date(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 12);
  try {
    return screens.map((one, at) => {
      const body = renderToStaticMarkup(<Connection.Provider value={{ hosted: true } as Mac}><Screen widgets={one} at={at} of={screens.length} bar={bar} /></Connection.Provider>);
      const sheet = (StyleSheet as unknown as { getSheet(): { id: string; textContent: string } }).getSheet();
      return sealed(`<style id="${sheet.id}">${sheet.textContent}</style>${body}`, false);
    });
  } finally { clock.now = usual; }
}

// One screen after the other, because on a free plan the browser draws only one every ten seconds. It says how long to
// wait for the next one, and three minutes are enough for the longest list.
export async function draw(browser: Browser, widgets: Shown[], zone: string) {
  const end = Date.now() + 180_000, pictures: ArrayBuffer[] = [];
  for (const html of pagesOf(widgets, zone)) for (;;) {
    const answer = await browser.quickAction('screenshot', { html, viewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 3 }, setJavaScriptEnabled: false });
    if (answer.ok) { pictures.push(await answer.arrayBuffer()); break; }
    const wait = answer.status === 429 ? Number(answer.headers.get('Retry-After')) * 1000 : 0;
    if (!(wait > 0 && Date.now() + wait < end)) throw new Error('The browser of the server drew no picture.');
    await new Promise((go) => setTimeout(go, wait));
  }
  return pictures;
}

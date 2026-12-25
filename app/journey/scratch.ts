import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

const APP = resolve(import.meta.dirname, '..');
const RELAY_PORT = Number(process.env.JOURNEY_RELAY_PORT ?? 8797);
const CONTROL_PORT = Number(process.env.JOURNEY_CONTROL_PORT ?? 8798);
export const CONTROL = `http://127.0.0.1:${CONTROL_PORT}`;
const OUT = process.env.JOURNEY_OUT ?? mkdtempSync(join(tmpdir(), 'coconuts-journey-'));

let scratch: ChildProcess | undefined;
export let folder: string;
// With SCRATCH_SERVICE=mac: where the service of the company's Mac answers that computer alone.
export let service: string | undefined;
export let browser: Browser | undefined;
export const site = `http://127.0.0.1:${RELAY_PORT}`;

export function startScratch(mac: boolean, more: string[] = []): Promise<ChildProcess> {
  const child = spawn('python3', ['../scripts/app_scratch.py', '--web', ...(mac ? [] : ['--no-mac']), '--relay-port', String(RELAY_PORT), '--control-port', String(CONTROL_PORT), ...more], {
    cwd: APP, stdio: ['ignore', 'pipe', 'inherit'], detached: true,
  });
  return new Promise((done, failed) => {
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      failed(new Error('The scratch company did not start in 240 seconds.'));
    }, 240_000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      failed(new Error(`The scratch company stopped with ${code}.`));
    });
    createInterface({ input: child.stdout! }).once('line', (line) => {
      ({ folder, service } = JSON.parse(line));
      clearTimeout(timer);
      done(child);
    });
  });
}

export async function stopScratch(child?: ChildProcess): Promise<void> {
  if (child?.pid && child.exitCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
}

export async function control(path: string): Promise<string> {
  const answer = await fetch(CONTROL + path);
  const body = await answer.text();
  assert.equal(answer.status, 200, `${path}: ${body}`);
  return body.trim();
}

export const relayLog = () => readFileSync(join(folder, 'relay.log'), 'utf8');

export async function newPage(): Promise<Page> {
  const video = process.env.JOURNEY_VIDEO ? { recordVideo: { dir: process.env.JOURNEY_VIDEO, size: { width: 430, height: 932 } } } : {};
  const page = await (await browser!.newContext({ viewport: { width: 430, height: 932 }, ...video })).newPage();
  page.on('pageerror', (error) => console.error(`page: ${error.message}`));
  await page.goto(site);
  await page.getByPlaceholder('Or paste a pairing link').waitFor({ timeout: 60_000 });
  return page;
}

export async function journey(name: string, steps: (page: Page) => Promise<void>): Promise<void> {
  const page = await newPage();
  try {
    await steps(page);
  } catch (error) {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true }).catch(() => undefined);
    console.error(`The screen of ${name}: ${join(OUT, `${name}.png`)}`);
    // The scratch folder goes when the test ends, so keep the output of `wrangler dev` with the screen.
    copyFileSync(join(folder, 'relay.log'), join(OUT, `${name}.relay.log`));
    console.error(`The log of the relay: ${join(OUT, `${name}.relay.log`)}`);
    throw error;
  } finally {
    await page.context().close();
  }
}

// Without a Mac, only the Workers and the web app run: no service, no tunnel and no Swift.
export function useScratch({ mac }: { mac: boolean }): void {
  before(async () => {
    scratch = await startScratch(mac);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  }, { timeout: 420_000 });

  after(async () => {
    await browser?.close();
    await stopScratch(scratch);
  });
}

import {
  clientToken, connect, fromBase64Url, hosted, newKeys, NO_MAC, pairingPsk, parseSetup, relayTicket, text, toBase64Url, utf8,
  type Keys, type Link, type Setup, type Tunnel,
  toBase64,
} from './tunnel';

const GIVEN = process.env.EXPO_PUBLIC_COCONUTS_RELAY ?? '';
const origin = typeof location !== 'undefined' && /^https?:/.test(location.origin) ? location.origin : '';
// A page reaches the relay only through `/relay` of its own address: the relay answers no page of another address.
export const RELAY = origin ? `${origin}/relay` : GIVEN;
const DIRECT = process.env.EXPO_PUBLIC_COCONUTS_DIRECT ?? '';
const LONG = 45000;

export interface Pairing {
  route: string; macKey: string; macName: string; token: string; client: string; privateKey: string; publicKey: string;
}

export class Unpaired extends Error {}
export class InvalidCode extends Error {}

export type Socket = (route: string, authorization: string) => Promise<{ link: Link; close: () => void }>;

// Where a company with no Mac answers: the server of the app. The Worker passes its own function, because it cannot call its own address.
export type Site = (request: Request) => Promise<Response>;
const siteOf: Site = (request) => fetch(request).catch(() => { throw new Error('Coconuts is not reachable. Check your connection.'); });

const socketOf: Socket = async (route, authorization) => {
  const mint = () => fetch(`${RELAY}/v1/tunnels/${route}/client-ticket`, { method: 'POST', headers: { Authorization: authorization } });
  let minted = await mint();
  if (minted.status === 401 && authorization.startsWith('Ticket ')) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    minted = await mint();
  }
  if (minted.status === 401 || minted.status === 404) throw new Unpaired('This device is no longer paired with your Mac.');
  if (minted.status === 503) throw new Error('Your Mac is offline. Make sure it’s awake and running Coconuts.');
  if (!minted.ok) throw new Error(`Coconuts could not connect (error ${minted.status}).`);
  const { ticket } = (await minted.json()) as { ticket: string };
  const ws = new WebSocket(`${RELAY.replace(/^http/, 'ws')}/v1/tunnels/${route}/client?ticket=${ticket}`);
  ws.binaryType = 'arraybuffer';
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('Your Mac is not reachable. Check that Coconuts runs on it.'));
    ws.onclose = () => reject(new Error('Your Mac is not reachable. Check that Coconuts runs on it.'));
  });
  return socketLink(ws);
};

export const socketLink = (ws: WebSocket) => {
  const queue: Uint8Array[] = [];
  const waiters: { resolve: (bytes: Uint8Array) => void; reject: (error: Error) => void }[] = [];
  let ended = '';
  const end = (why: string): void => {
    if (ended !== '') return;
    ended = why;
    for (const w of waiters.splice(0)) w.reject(new Error(why));
  };
  ws.addEventListener('message', (event) => {
    if (typeof event.data === 'string') {
      try {
        if ((JSON.parse(event.data) as { type?: string }).type === 'error') end('The connection to your Mac ended.');
      } catch {
        return;
      }
      return;
    }
    const bytes = new Uint8Array(event.data as ArrayBuffer);
    const waiter = waiters.shift();
    if (waiter) waiter.resolve(bytes);
    else queue.push(bytes);
  });
  ws.addEventListener('close', () => end('The connection to your Mac ended.'));
  ws.addEventListener('error', () => end('The connection to your Mac ended.'));
  const link: Link = {
    send: (bytes) => ws.send(bytes),
    next: (patience) => {
      const queued = queue.shift();
      if (queued) return Promise.resolve(queued);
      if (ended !== '') return Promise.reject(new Error(ended));
      return new Promise<Uint8Array>((resolve, reject) => {
        const waiter = {
          resolve: (bytes: Uint8Array) => {
            clearTimeout(timer);
            resolve(bytes);
          },
          reject: (error: Error) => {
            clearTimeout(timer);
            reject(error);
          },
        };
        const timer = setTimeout(() => {
          const at = waiters.indexOf(waiter);
          if (at >= 0) waiters.splice(at, 1);
          reject(new Error('Your Mac did not answer in time.'));
        }, patience);
        waiters.push(waiter);
      });
    },
    unread: (bytes) => queue.unshift(bytes),
    open: () => ended === '',
    pause: () => Promise.resolve(),
  };
  return { link, close: () => ws.close() };
};

export interface Answer<T> { status: number; data: T }
interface Open { tunnel: Tunnel; close: () => void; alive: () => boolean }

interface Refusal { error?: string; code?: string }
const refusal = ({ status, data }: Answer<Refusal>) =>
  Object.assign(new Error(data.error ?? `Coconuts refused (${status}).`), { status, code: data.code });

export class Mac {
  readonly name: string;
  readonly hosted: boolean;
  private pairing: Pairing | null;
  private tunnel: Promise<Open> | null = null;

  constructor(pairing: Pairing | null, private readonly socket: Socket = socketOf, private readonly site: Site = siteOf) {
    this.pairing = pairing;
    this.hosted = !!pairing && hosted(pairing.macKey);
    this.name = pairing?.macName ?? 'This Mac';
  }

  private open(): Promise<Open> {
    const p = this.pairing as Pairing;
    const keys: Keys = { privateKey: fromBase64Url(p.privateKey) as Uint8Array, publicKey: fromBase64Url(p.publicKey) as Uint8Array };
    const made = this.socket(p.route, `Bearer ${p.client}`).then(async ({ link, close }) => {
      try {
        return { tunnel: await connect(link, keys, fromBase64Url(p.macKey) as Uint8Array, null), close, alive: link.open };
      } catch (error) {
        close();
        throw error;
      }
    });
    this.tunnel = made;
    made.catch(() => {
      if (this.tunnel === made) this.tunnel = null;
    });
    return made;
  }

  close(): void {
    this.tunnel?.then((t) => t.close()).catch(() => undefined);
    this.tunnel = null;
  }

  async ask<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, patience?: number): Promise<Answer<T>> {
    const headers: Record<string, string> = { Accept: 'application/json', ...extra };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = crypto.randomUUID();
    }
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (DIRECT !== '') {
      const [url, peer, token] = DIRECT.split('|');
      const reply = await fetch(url + path, { method, headers: { ...headers, 'X-Coconut-Peer': peer, Authorization: `Bearer ${token}` }, body: payload });
      return { status: reply.status, data: (await reply.json().catch(() => ({}))) as T };
    }
    headers.Authorization = `Bearer ${(this.pairing as Pairing).token}`;
    if (this.hosted) {
      const { route } = this.pairing as Pairing;
      for (let attempt = 0; ; attempt++) {
        const late = new AbortController(), timer = setTimeout(() => late.abort(), patience ?? 20000);
        try {
          const reply = await this.site(new Request(`${appAddress}/company/${route}${path}`, { method, headers, body: payload, signal: late.signal }));
          if (reply.status === 401) throw new Unpaired('This device is no longer part of this company.');
          if (reply.status !== 503 || attempt > 0 || method !== 'GET') return { status: reply.status, data: (await reply.json().catch(() => ({}))) as T };
        } catch (error) {
          if (error instanceof Unpaired || attempt > 0 || method !== 'GET') throw error;
        } finally { clearTimeout(timer); }
      }
    }
    const opening = this.tunnel;
    const live = opening ? await opening.catch(() => null) : null;
    if (opening && this.tunnel === opening && (!live || !live.alive() || live.tunnel.session.broken)) this.close();
    for (let attempt = 0; ; attempt++) {
      const current = this.tunnel ?? this.open();
      try {
        const { tunnel } = await current;
        const reply = await tunnel.request(method, path, headers, payload === undefined ? undefined : utf8(payload), patience);
        if (reply.status === 401) throw new Unpaired('This device is no longer paired with your Mac.');
        let data = {} as T;
        try {
          data = JSON.parse(text(reply.body)) as T;
        } catch {
          data = {} as T;
        }
        return { status: reply.status, data };
      } catch (error) {
        if (this.tunnel === current) this.close();
        if (error instanceof Unpaired || attempt > 0 || method !== 'GET') throw error;
      }
    }
  }

  async picture(path: string): Promise<string> {
    let bytes: Uint8Array;
    if (DIRECT !== '') {
      const [url, peer, token] = DIRECT.split('|');
      const reply = await fetch(url + path, { headers: { 'X-Coconut-Peer': peer, Authorization: `Bearer ${token}` } });
      if (reply.status !== 200) throw new Error(`Your Mac refused (${reply.status}).`);
      bytes = new Uint8Array(await reply.arrayBuffer());
    } else {
      const { tunnel } = await (this.tunnel ?? this.open());
      const reply = await tunnel.request('GET', path, { Accept: 'image/png', Authorization: `Bearer ${(this.pairing as Pairing).token}` }, undefined);
      if (reply.status !== 200) throw new Error(`Your Mac refused (${reply.status}).`);
      bytes = reply.body;
    }
    return `data:image/png;base64,${toBase64(bytes)}`;
  }

  async member() {
    const { rooms } = await this.get<{ rooms: { room: string; name: string; member: string; member_name: string; chats?: boolean; personal?: boolean }[] }>('/v1/team/rooms');
    if (!rooms[0]) throw new Unpaired('This device is no longer paired.');
    return rooms[0];
  }

  async get<T>(path: string, extra: Record<string, string> = {}, patience?: number): Promise<T> {
    const answer = await this.ask<T & Refusal>('GET', path, undefined, extra, patience);
    if (answer.status !== 200) throw refusal(answer);
    return answer.data;
  }

  async send<T>(method: string, path: string, body: unknown): Promise<T> {
    const answer = await this.ask<T & Refusal>(method, path, body);
    if (answer.status < 200 || answer.status > 299) throw refusal(answer);
    return answer.data;
  }

  async changes(after: number): Promise<number> {
    const page = await this.get<{ cursor: number }>(`/v1/updates?after=${after}&wait=20`, { 'X-Coconut-Updates': '4' }, LONG);
    return page.cursor;
  }
}

export const direct = DIRECT !== '';

export const setupOfLink = (link: string): Setup | null => parseSetup(link);

const address = /^(?:https:\/\/[a-z0-9.-]+|http:\/\/127\.0\.0\.1:\d{1,5})$/;

const web = origin || process.env.EXPO_PUBLIC_COCONUTS_WEB || '';
export const appAddress = address.test(web) ? web : '';
export const pairLink = (code: string) => appAddress && /^[a-z2-7]{25}[aeimquy4]$/.test(code) ? `${appAddress}/setup#pair/${code}` : '';

// The link that a person opens for the answer of `POST /v1/device/invite`: for a new person, or for another device of mine.
export const inviteLink = ({ phone, link }: { phone: string; link: string }, mine = false) => {
  const code = (one: string) => one.slice('coconut://pair/'.length);
  return `${appAddress}/setup#${mine ? `phone/${code(phone)}` : `invite/${code(phone)}/${code(link)}`}`;
};

export function inviteOf(url: string) {
  const found = /^([^#]+)\/(?:setup)?#(invite|phone)\/([a-z2-7]+)(?:\/([a-z2-7]+))?$/.exec(url.trim());
  if (!found || !address.test(found[1])) return null;
  const phone = `coconut://pair/${found[3]}`, link = `coconut://pair/${found[4]}`;
  const setup = parseSetup(phone);
  if (!setup || setup.relay !== GIVEN) return null;
  if (found[2] === 'phone') return found[4] ? null : { phone, setup, link: '', expires: setup.expires };
  const other = parseSetup(link);
  if (!other || other.relay !== GIVEN || setup.route !== other.route
      || setup.macKey.toString() !== other.macKey.toString() || setup.code === other.code) return null;
  return { phone, setup, link, expires: other.expires };
}

export function computerLink(link: string) {
  if (!appAddress || !/^coconut:\/\/pair\/[a-z2-7]+$/.test(link) || parseSetup(link)?.relay !== GIVEN) return null;
  return `${appAddress}/setup#connect/${link.slice('coconut://pair/'.length)}`;
}

export const hostedPairing = (route: string, name: string, token: string): Pairing =>
  ({ route, macKey: toBase64Url(NO_MAC), macName: name, token, client: '', privateKey: '', publicKey: '' });

export async function startCompany(name: string, member: string, device_name: string): Promise<Pairing> {
  const reply = await siteOf(new Request(appAddress + '/company', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, member, device_name }) }));
  const made = await reply.json().catch(() => ({})) as { route: string; name: string; token: string; error?: string };
  if (reply.status === 429) throw new Error('Too many companies started from here. Try again in a minute.');
  if (!reply.ok) throw new Error(made.error ?? `Coconuts refused (${reply.status}).`);
  return hostedPairing(made.route, made.name, made.token);
}

// The last step of a sign-in in this browser: the server knows the browser by the cookie of that sign-in, and pairs it once.
export async function signedPairing(account: string, device_name: string, site: Site = siteOf): Promise<Pairing> {
  const reply = await site(new Request(`${appAddress}/signin/${account}/pair`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_name }) }));
  if (reply.status === 401) throw new InvalidCode('Sign in again.');
  const made = await reply.json().catch(() => ({})) as { route?: string; name?: string; token?: string; error?: string };
  // Some answers hold a word for programs, such as `access_denied`.
  if (!reply.ok || !made.route || !made.name || !made.token) throw new Error(made.error?.includes(' ') ? made.error : `Coconuts refused (${reply.status}).`);
  return hostedPairing(made.route, made.name, made.token);
}

export const pairDevice = async (setup: Setup, device: string, socket: Socket = socketOf, site: Site = siteOf, verifier?: string | null): Promise<Pairing> => {
  if (setup.relay !== GIVEN) throw new InvalidCode(`This ${hosted(setup.macKey) ? 'company' : 'Mac'} uses another Coconuts server, which this app cannot reach.`);
  if (hosted(setup.macKey)) {
    const reply = await site(new Request(`${appAddress}/company/${setup.route}/v1/pair`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: setup.code, device_name: device, ...(verifier && { verifier }) }) }));
    if (reply.status === 401) throw new InvalidCode('This code no longer works.');
    const made = await reply.json() as { token: string; error?: string };
    if (!reply.ok) throw new Error(made.error ?? `Coconuts refused the pairing (${reply.status}).`);
    return hostedPairing(setup.route, setup.name, made.token);
  }
  const keys = await newKeys();
  const { link, close } = await socket(setup.route, `Ticket ${relayTicket(setup.secret)}`).catch((error) => {
    throw error instanceof Unpaired ? new InvalidCode('This code no longer works.') : error;
  });
  try {
    const tunnel = await connect(link, keys, setup.macKey, pairingPsk(setup.secret));
    const reply = await tunnel.request('POST', '/v1/pair', { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      utf8(JSON.stringify({ code: setup.code, device_name: device })));
    if (reply.status === 401) throw new InvalidCode('This code no longer works.');
    if (reply.status !== 200) throw new Error(`Your Mac refused the pairing (${reply.status}).`);
    const made = JSON.parse(text(reply.body)) as { token: string };
    return {
      route: setup.route, macKey: toBase64Url(setup.macKey), macName: setup.name, token: made.token, client: clientToken(tunnel.session.handshakeHash),
      privateKey: toBase64Url(keys.privateKey), publicKey: toBase64Url(keys.publicKey),
    };
  } finally {
    close();
  }
};

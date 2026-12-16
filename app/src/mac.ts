// The connection of the phone to the Mac's Coconuts, through the relay (docs/relay-transport.md). The cryptography,
// the frames and the setup are the TypeScript of exact/ (crypto.ts, tunnel.ts), carried over as they are; this file
// holds only what was Exact's own: the socket, the keeping of the pairing, and the rounds of reads.
import { Platform } from 'react-native';

import {
  clientToken, connect, fromBase64Url, newBox, newKeys, openBox, pairingPsk, parseSetup, relayTicket, text,
  toBase64Url, utf8, type Box, type Keys, type Link, type Reply, type Setup, type Tunnel,
} from '../../exact/tunnel.ts';
import { RELAY, RELAY_SOCKET } from './config';
import { keep } from './keep';

// What the phone keeps of its pairing: the same record, under the same key, as exact/app.ts.
export interface Pairing {
  route: string;
  macKey: string;
  macName: string;
  deviceId: string;
  token: string;
  client: string;
  privateKey: string;
  publicKey: string;
}
const SAVED = 'coconut-pairing';
// A long poll waits up to 25 seconds on the Mac; its request waits longer for the answer.
const LONG_POLL = 45000;

export const loadPairing = async (): Promise<Pairing | null> => {
  try {
    const value = await keep.get(SAVED);
    return value ? (JSON.parse(value) as Pairing) : null;
  } catch {
    return null;
  }
};
export const forgetPairing = (): Promise<void> => keep.forget(SAVED).catch(() => undefined);

const RELAY_ERRORS: Record<string, string> = {
  mac_offline: 'Your Mac does not answer. Check that it is awake.',
  host_reconnected: 'Your Mac connected again.',
  revoked: 'This phone is no longer paired with your Mac.',
  closed: 'Your Mac closed the connection.',
};
const LOST = 'The connection to your Mac ended.';
const REFUSED = 'Coconuts could not connect to your Mac.';
export const REVOKED = RELAY_ERRORS.revoked;

// One socket of the relay as the Link that a Tunnel reads and writes.
interface Socket {
  link: Link;
  close(): void;
}
const openSocket = (route: string, ticket: string): Promise<Socket> => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${RELAY_SOCKET}/v1/tunnels/${route}/client?ticket=${ticket}`);
  ws.binaryType = 'arraybuffer';
  const queue: Uint8Array[] = [];
  let waiters: Array<{ resolve: (b: Uint8Array) => void; reject: (e: Error) => void }> = [];
  let ended = '';
  let opened = false;
  const end = (reason: string): void => {
    if (ended !== '') return;
    ended = reason;
    for (const w of waiters.splice(0)) w.reject(new Error(reason));
    if (!opened) reject(new Error(reason));
  };
  const link: Link = {
    send(bytes) {
      if (ended !== '') throw new Error(ended);
      ws.send(bytes);
    },
    async next(patience) {
      const queued = queue.shift();
      if (queued) return queued;
      if (ended !== '') throw new Error(ended);
      return new Promise<Uint8Array>((res, rej) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((w) => w.reject !== fail);
          rej(new Error('Your Mac did not answer in time.'));
        }, patience);
        const fail = (e: Error): void => {
          clearTimeout(timer);
          rej(e);
        };
        waiters.push({ resolve: (b) => { clearTimeout(timer); res(b); }, reject: fail });
      });
    },
    unread(bytes) {
      queue.unshift(bytes);
    },
    open: () => ended === '',
    // The phone runs the work of the keys in one go: no budget of turns, as Exact had, cuts it.
    pause: () => Promise.resolve(),
  };
  ws.onopen = () => {
    opened = true;
    resolve({ link, close: () => { end(LOST); ws.close(); } });
  };
  ws.onmessage = (event: { data: unknown }) => {
    if (typeof event.data === 'string') {
      // The relay's own words: an error before it closes the socket, or a pong.
      try {
        const said = JSON.parse(event.data) as { type?: string; code?: string };
        if (said.type === 'error') end(RELAY_ERRORS[said.code ?? ''] ?? LOST);
      } catch {
        // A pong.
      }
      return;
    }
    const bytes = new Uint8Array(event.data as ArrayBuffer);
    const waiter = waiters.shift();
    if (waiter) waiter.resolve(bytes);
    else queue.push(bytes);
  };
  ws.onerror = () => end(opened ? LOST : REFUSED);
  ws.onclose = () => end(opened ? LOST : REFUSED);
});

// A socket ticket of the relay, then the socket and the handshake: a Tunnel to the Mac.
const tunnelTo = async (route: string, authorization: string, keys: Keys, macKey: Uint8Array, psk: Uint8Array | null, pairing: boolean) => {
  const minted = await fetch(`${RELAY}/v1/tunnels/${route}/client-ticket`, { method: 'POST', headers: { Authorization: authorization } });
  if (minted.status === 401 || minted.status === 404) throw new Error(pairing ? 'This code no longer works.' : REVOKED);
  if (!minted.ok) throw new Error(minted.status === 429 ? 'Coconuts is busy and tries again soon.' : `Coconuts could not connect (error ${minted.status}).`);
  const { ticket } = (await minted.json()) as { ticket: string };
  const socket = await openSocket(route, ticket);
  try {
    return { tunnel: await connect(socket.link, keys, macKey, psk), socket };
  } catch (error) {
    socket.close();
    throw error;
  }
};

const json = { Accept: 'application/json' };
const failureOf = (reply: Reply): string => {
  try {
    const said = JSON.parse(text(reply.body)) as { error?: string; message?: string };
    if (said.message) return said.message;
  } catch {
    // No words.
  }
  return `Your Mac answered with error ${reply.status}.`;
};

// MARK: Pairing

// A pairing code that the person sends to their harness (`coconuts member pair <code>`): the Mac seals its setup into
// the box that the code names, on the relay, which keeps it for 10 minutes.
export const makeCode = async (): Promise<Box> => {
  const box = newBox();
  const made = await fetch(`${RELAY}/v1/rendezvous/${box.id}`, { method: 'PUT', headers: { Authorization: `Bearer ${box.token}` } });
  if (made.status === 201 || made.status === 200) return box;
  throw new Error(made.status === 429 ? 'Coconuts is busy. Wait one minute, then make a new code.' : `Coconuts could not make a code (error ${made.status}).`);
};

// Waits for the setup that the Mac seals into the box: null when the box ended or `stopped` says so.
export const waitForSetup = async (box: Box, stopped: () => boolean): Promise<Setup | null> => {
  const ask = (method: string, path = ''): Promise<Response> => fetch(`${RELAY}/v1/rendezvous/${box.id}${path}`, {
    method, headers: { Authorization: `Bearer ${box.token}` },
  });
  while (!stopped()) {
    let got: Response;
    try {
      got = await ask('GET', '?wait=25');
    } catch {
      // A long poll that the network dropped: ask again.
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    if (got.status === 204) continue;
    if (got.status === 404) return null;
    if (got.status !== 200) throw new Error(`Coconuts could not check the code (error ${got.status}).`);
    const opened = await openBox(box, new Uint8Array(await got.arrayBuffer()));
    await ask('DELETE').catch(() => undefined);
    if (!opened) throw new Error('The answer from your Mac did not open. Make a new code.');
    return opened;
  }
  return null;
};

// A pairing link of the Mac (`coconuts member invite`) that the person pasted.
export const setupOfLink = (link: string, now = Date.now()): Setup => {
  const got = parseSetup(link);
  if (!got) throw new Error('This is not a pairing link. Copy the whole link from your Mac.');
  if (got.expires * 1000 < now) throw new Error('This link ended. Make a new one on your Mac.');
  return got;
};

// Pairs with the Mac of the setup and keeps the pairing.
export const pair = async (setup: Setup): Promise<Pairing> => {
  if (setup.relay !== RELAY) throw new Error('This Mac uses another Coconuts server, which this app cannot reach.');
  const keys = await newKeys();
  const { tunnel, socket } = await tunnelTo(setup.route, `Ticket ${relayTicket(setup.secret)}`, keys, setup.macKey, pairingPsk(setup.secret), true);
  try {
    const reply = await tunnel.request('POST', '/v1/pair', { ...json, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      utf8(JSON.stringify({ code: setup.code, device_name: `Coconuts on ${Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'the web'}` })));
    if (reply.status !== 200) throw new Error(reply.status === 401 ? 'This code no longer works.' : failureOf(reply));
    const made = JSON.parse(text(reply.body)) as { token: string; device_id: string };
    const kept: Pairing = {
      route: setup.route, macKey: toBase64Url(setup.macKey), macName: setup.name, deviceId: made.device_id, token: made.token,
      client: clientToken(tunnel.session.handshakeHash), privateKey: toBase64Url(keys.privateKey), publicKey: toBase64Url(keys.publicKey),
    };
    await keep.set(SAVED, JSON.stringify(kept));
    return kept;
  } finally {
    socket.close();
  }
};

// MARK: The live state

// The parts of the Mac's answers that the app reads so far. GET /v1/state gives the cursor of the changes and the name
// of the space; the chats of the member come from GET /v1/team/rooms (`X-Coconut-Team: direct`), as exact/app.ts reads
// them (readSpaces), and each page of GET /v1/updates that moved the cursor says to read them again.
interface State { server_time: string; cursor: number; space_name?: string }
interface Updates { after: number; cursor: number; server_time: string; team_changed?: boolean; reset?: State }
export interface Chat {
  bot: string;
  bot_name: string;
  unread: number;
  typing: number | null;
  last_message: { text: string; created_at: string; this_mac: boolean };
}
export interface Space {
  room: string;
  name: string;
  state: string;
  member_name?: string;
  bots: Array<{ id: string; name: string }>;
  bot_directs: Chat[];
}
export interface Chats {
  spaceName: string;
  spaces: Space[];
  serverTime: string;
}

export interface Live {
  chats: Chats | null;
  error: string;
  connected: boolean;
}

// Reads the Mac while `stop` is not called: the state and the chats, then each change with a long poll, over one
// tunnel that a new round replaces when it ends. A round that fails waits 1 second, then up to 30. A pairing that the
// Mac or the relay revoked is forgotten, and `onRevoked` says so.
export const watch = (pairing: Pairing, onLive: (live: Live) => void, onRevoked: () => void): (() => void) => {
  let stopped = false;
  let socket = null as { close(): void } | null;
  let live: Live = { chats: null, error: '', connected: false };
  let cursor = -1;
  const tell = (next: Partial<Live>): void => {
    live = { ...live, ...next };
    if (!stopped) onLive(live);
  };
  const auth = { ...json, Authorization: `Bearer ${pairing.token}` };
  const keys: Keys = { privateKey: fromBase64Url(pairing.privateKey)!, publicKey: fromBase64Url(pairing.publicKey)! };
  const macKey = fromBase64Url(pairing.macKey)!;

  const decoded = async <T,>(reply: Reply): Promise<T> => {
    if (reply.status === 401) throw new Error(REVOKED);
    if (reply.status !== 200) throw new Error(failureOf(reply));
    return JSON.parse(text(reply.body)) as T;
  };

  const readChats = async (mac: Tunnel, spaceName: string, serverTime: string): Promise<Chats> => {
    const reply = await mac.request('GET', '/v1/team/rooms', { ...auth, 'X-Coconut-Team': 'direct' });
    // A Mac without spaces refuses (404): no chats.
    if (reply.status === 404) return { spaceName, spaces: [], serverTime };
    const rooms = (await decoded<{ rooms?: Space[] }>(reply)).rooms ?? [];
    return { spaceName, spaces: rooms.filter((r) => r.state === 'active'), serverTime };
  };

  const round = async (): Promise<void> => {
    const made = await tunnelTo(pairing.route, `Bearer ${pairing.client}`, keys, macKey, null, false);
    socket = made.socket;
    if (stopped) return made.socket.close();
    const mac: Tunnel = made.tunnel;
    const state = await decoded<State>(await mac.request('GET', '/v1/state', auth));
    cursor = state.cursor;
    let spaceName = state.space_name ?? '';
    tell({ chats: await readChats(mac, spaceName, state.server_time), error: '', connected: true });
    while (!stopped) {
      const page = await decoded<Updates>(await mac.request('GET', `/v1/updates?after=${cursor}&wait=20`, auth, undefined, LONG_POLL));
      if (page.reset) spaceName = page.reset.space_name ?? spaceName;
      const moved = page.cursor !== cursor || page.team_changed || page.reset;
      cursor = page.reset ? page.reset.cursor : page.cursor;
      if (moved) tell({ chats: await readChats(mac, spaceName, page.server_time) });
    }
  };

  void (async () => {
    let wait = 1000;
    while (!stopped) {
      const started = Date.now();
      try {
        await round();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        socket?.close();
        socket = null;
        if (stopped) return;
        if (reason === REVOKED) {
          await forgetPairing();
          onRevoked();
          return;
        }
        // A socket that ended after a good while is no fault: connect again at once, as exact/app.ts does.
        const quiet = live.connected && Date.now() - started > 60000;
        tell({ connected: false, error: quiet ? '' : reason });
        if (quiet) wait = 1000;
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 30000);
      }
    }
  })();

  return () => {
    stopped = true;
    socket?.close();
  };
};

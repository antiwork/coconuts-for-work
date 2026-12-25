// The Mac's end of the tunnel in TypeScript: it does the work of scripts/tunnel-sidecar.swift with the same commands,
// the same files and the same messages (docs/relay-transport.md). It keeps one WebSocket to the relay, answers the
// Noise handshake of each phone and sends their requests to the service of this Mac. `scripts/app_scratch.py --tunnel
// node` runs it. An installed Mac still runs the Swift one.
import { watch } from 'node:fs';
import { createSocket } from 'node:dgram';
import { request, type ClientRequest, type IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { concat, sha256 } from '../lib/crypto';
import { clientToken, FRAME, frame, INITIAL_WINDOW, MAX_PAYLOAD, text, toHex, utf8, WINDOW_STEP, type Frame, type Keys, type Session } from '../lib/tunnel';
import { respond } from './responder';
import { clean, seconds, Store, type Peer, type Route } from './store';

const MAX_BODY = 7 * 1024 * 1024;
const MAX_WEBHOOK_BODY = 16 * 1024;
// The longest message of Noise.
const MAX_MESSAGE = 65535;
// All request bodies that wait here at one time, over every channel.
const MAX_BODIES = 32 * 1024 * 1024;
const MAX_ANSWER_HEAD = 64 * 1024;
// The part of an answer that waits here for a slow phone. Above it, the service waits too.
const MAX_ANSWER_BUFFER = 256 * 1024;
const MAX_STREAMS = 64;
const MAX_CHANNELS = 8;
const MAX_PHONES = 32;
const LEGACY_TICKETS = { seconds: 600, count: 8 };
const TICK = 5;
const PING_AFTER = 20;
const SILENCE_LIMIT = 45;
const CONNECT_LIMIT = 30;
const MAX_BACKOFF = 60;
const HEALTHY_UPTIME = 60;
// A network change or a wake waits this long, so that the new network can settle.
const SETTLE = 0.2;
const REKEY_AFTER = 30 * 60;

const now = (): number => Date.now() / 1000;
const isToken = (value: string): boolean => /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(value);
const isValue = (value: string): boolean => /^[\t\x20-\x7e]*$/.test(value);
const DROPPED = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'x-coconut-peer', 'proxy-connection', 'te', 'trailer']);
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding']);
const EMPTY = new Uint8Array(0);

const log = (message: string): void => console.log(`${seconds()} ${message}`);
const invalid = (): Error => new Error('The phone sent a frame that is not valid.');
const jsonFrame = (type: number, stream: number, value: object): Frame => frame(type, stream, utf8(JSON.stringify(value)));

// Why the socket ended. The names and the fields are those of scripts/tunnel-events.swift.
interface Cause { cause: 'relay_closed' | 'network_error' | 'ping_timeout' | 'wake' | 'network_changed'; code?: number; reason?: string }
const detail = ({ code, reason }: Cause): string => [code === undefined ? '' : `code ${code}`, reason ?? ''].filter(Boolean).join(': ');
const summary = (cause: Cause): string => detail(cause) ? `${cause.cause} (${detail(cause)})` : cause.cause;

// The address of this Mac on its way out, or undefined with no network. To connect a UDP socket sends nothing: the
// system only picks the way. 192.0.2.1 and 2001:db8::1 are addresses for documents (RFC 5737, RFC 3849).
async function localAddress(): Promise<string | undefined> {
  for (const [kind, target] of [['udp4', '192.0.2.1'], ['udp6', '2001:db8::1']] as const) {
    const found = await new Promise<string | undefined>((done) => {
      const socket = createSocket(kind);
      const end = (address?: string): void => {
        socket.close();
        done(address);
      };
      socket.once('error', () => end());
      socket.connect(9, target, () => end(socket.address().address));
    });
    if (found) return found;
  }
  return undefined;
}
const interfaceOf = (address: string): string =>
  Object.entries(networkInterfaces()).find(([, all]) => all?.some((one) => one.address === address))?.[0] ?? 'network';

// One HTTP request of a phone.
interface Stream {
  id: number;
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Uint8Array[];
  size: number;
  unacknowledged: number;
  // Bytes that the phone allows this end to send.
  window: number;
  // A refused stream ignores the BODY and END frames that were on their way.
  refused: boolean;
  sent?: ClientRequest;
  answer?: IncomingMessage;
  // The phone has the head of the answer, so the body can follow.
  headed: boolean;
  chunks: Buffer[];
  buffered: number;
  // The service ended its answer: with all of it, or too soon.
  ended?: 'whole' | 'broken';
}

interface Channel {
  id: number;
  auth: 'ticket' | 'token' | 'webhook';
  hash: string;
  psk: Uint8Array | null;
  session?: Session;
  peer: string;
  rekeyed: number;
  // A ticket channel only pairs, until the service accepts the pairing.
  paired: boolean;
  posted: boolean;
  streams: Map<number, Stream>;
}

class Tunnel {
  private readonly store: Store;
  private readonly route: Route;
  private readonly keys: Keys;
  private readonly backend: { host: string; port: number };
  // The tunnel is the only writer of peers.json, so it reads the file once.
  private peers: Peer[];
  // Every event takes its turn here. A session numbers its messages, so two events must never seal side by side.
  private turn: Promise<void> = Promise.resolve();

  private socket?: WebSocket;
  private state = 'starting';
  private connectStarted = 0;
  private connectedAt?: number;
  private lastReceived = 0;
  private lastTick = now();
  private backoff = 1;
  private retry?: NodeJS.Timeout;
  private attempts = 0;
  private connections = 0;
  private lastError?: string;
  private lastDisconnect?: Cause & { at: string };
  private network?: string;

  private readonly channels = new Map<number, Channel>();
  private limits = LEGACY_TICKETS;
  private readonly offered = new Map<string, number>();
  private ticketTimer?: NodeJS.Timeout;

  private lastStatus = '';
  private lastStatusWrite = 0;
  private lastBackendEvent = 0;
  private backendFailures = 0;

  constructor(store: Store, route: Route, keys: Keys, backend: { host: string; port: number }) {
    this.store = store;
    this.route = route;
    this.keys = keys;
    this.backend = backend;
    this.peers = store.peers();
  }

  async start(): Promise<void> {
    this.network = await localAddress();
    this.store.record('start', { pid: process.pid });
    this.connect();
    setInterval(() => this.run(() => this.tick()), TICK * 1000);
    watch(this.store.tickets, () => this.run(() => this.offerTickets())).on('error', () => log('The tunnel no longer watches the pairing links. It reads them each minute.'));
  }

  private run(event: () => void | Promise<void>): void {
    this.turn = this.turn.then(event).catch((error: Error) => log(`An event of the tunnel failed: ${clean(error.message)}`));
  }

  // MARK: The socket of the relay

  private connect(): void {
    this.retry = undefined;
    this.attempts += 1;
    this.connectStarted = now();
    this.store.record('connect_start', { attempt: this.attempts });
    const address = `${this.route.relay.replace(/^http/, 'ws').replace(/\/+$/, '')}/v1/tunnels/${this.route.route}/host`;
    // The WebSocket of Node takes headers here. The types are those of a browser, which has none.
    const socket = new WebSocket(address, { headers: { Authorization: `Bearer ${this.route.host_token}` } } as unknown as string[]);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.setState('connecting');
    let failure: string | undefined;
    // An event of a socket that this end gave up is nothing any more.
    const on = (event: () => void | Promise<void>): void => this.run(() => socket === this.socket ? event() : undefined);
    socket.onopen = () => on(() => this.connected());
    socket.onmessage = ({ data }) => on(() => {
      this.lastReceived = now();
      return typeof data === 'string' ? undefined : this.receive(new Uint8Array(data as ArrayBuffer));
    });
    socket.onerror = (event) => { failure = (event as ErrorEvent).message || 'no connection'; };
    socket.onclose = ({ code, reason }) => on(() => this.reconnect(code === 1006
      ? { cause: 'network_error', reason: clean(failure ?? 'the connection ended') }
      : { cause: 'relay_closed', code, reason: clean(reason) || undefined }));
  }

  private connected(): void {
    log('Connected to the relay.');
    this.connectedAt = this.lastReceived = now();
    this.connections += 1;
    this.store.record('connected', { attempt: this.attempts, took_ms: Math.round((this.connectedAt - this.connectStarted) * 1000), reconnects: this.connections - 1 });
    this.attempts = 0;
    this.lastError = undefined;
    // A relay with limits of its own tells them on each connection.
    if (!this.legacy()) this.offered.clear();
    this.limits = LEGACY_TICKETS;
    this.setState('connected');
    // The relay ends the sockets of a removed token, and refuses it from then on.
    for (const hash of this.store.revoked()) this.control({ type: 'remove_client', hash });
    this.offerTickets();
  }

  // Ends the socket and every session on it. `atOnce` is for a network that changed: it does not wait for a retry.
  private reconnect(cause: Cause, atOnce = false): void {
    if (this.retry) {
      if (!atOnce) return;
      clearTimeout(this.retry);
      this.backoff = 1;
      this.store.record('backoff', { ...cause, delay_ms: SETTLE * 1000 });
      return this.connectAfter(SETTLE);
    }
    this.lastError = summary(cause);
    const uptime = this.connectedAt === undefined ? undefined : now() - this.connectedAt;
    this.store.record('disconnected', { ...cause, channels: this.channels.size, ...(uptime === undefined
      ? { phase: 'connecting', after_ms: Math.round((now() - this.connectStarted) * 1000) } : { phase: 'connected', uptime_s: Math.floor(uptime) }) });
    if (uptime !== undefined) this.lastDisconnect = { at: seconds(), ...cause };
    const socket = this.socket;
    this.socket = undefined;
    this.connectedAt = undefined;
    socket?.close();
    for (const channel of this.channels.values()) this.drop(channel);
    this.channels.clear();
    // The end of a socket that worked, for example when the relay starts again, gets a new one at once.
    let delay = this.backoff * (0.8 + Math.random() * 0.4);
    if (atOnce || uptime !== undefined && uptime > HEALTHY_UPTIME) {
      delay = atOnce ? SETTLE : 0;
      this.backoff = 1;
    } else this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF);
    this.store.record('backoff', { delay_ms: Math.round(delay * 1000) });
    this.setState('offline');
    log(`The relay socket ended (${summary(cause)}). Retrying in ${delay.toFixed(1)} seconds.`);
    this.connectAfter(delay);
  }

  private connectAfter(delay: number): void {
    const timer = setTimeout(() => this.run(() => { if (this.retry === timer) this.connect(); }), delay * 1000);
    this.retry = timer;
  }

  private send(channel: number, bytes: Uint8Array): void {
    const out = new Uint8Array(4 + bytes.length);
    new DataView(out.buffer).setUint32(0, channel);
    out.set(bytes, 4);
    if (this.connectedAt !== undefined) this.socket?.send(out);
  }

  private control(value: object): void {
    this.send(0, utf8(JSON.stringify(value)));
  }

  // Each 5 seconds. A long time between two of them means that the Mac slept, and that the socket is gone.
  private async tick(): Promise<void> {
    const gap = now() - this.lastTick;
    this.lastTick = now();
    const before = this.network;
    this.network = await localAddress();
    if (gap > 30) return this.reconnect({ cause: 'wake', reason: `no tick for ${Math.floor(gap)} seconds` }, true);
    if (this.network && this.network !== before) return this.reconnect({ cause: 'network_changed', reason: interfaceOf(this.network) }, true);
    if (this.state === 'connecting' && now() - this.connectStarted > CONNECT_LIMIT) return this.reconnect({ cause: 'network_error', reason: `no connection in ${CONNECT_LIMIT} seconds` });
    if (this.state === 'connected') {
      const silent = now() - this.lastReceived;
      if (silent > SILENCE_LIMIT) return this.reconnect({ cause: 'ping_timeout' });
      // The relay answers `ping` with `pong` and stays asleep.
      if (silent > PING_AFTER) this.socket?.send('ping');
    }
    this.writeStatus();
  }

  // MARK: Pairing tickets

  private legacy(): boolean {
    return this.limits.seconds === LEGACY_TICKETS.seconds && this.limits.count === LEGACY_TICKETS.count;
  }

  // Tells the relay the tickets that wait, as many and for as long as it takes, and each again before the relay forgets it.
  private offerTickets(): void {
    if (this.state !== 'connected') return;
    clearTimeout(this.ticketTimer);
    const at = now(), waiting = this.store.waiting(), { count, seconds: longest } = this.limits;
    // While there is room, a ticket goes again after half of its time, so the relay never lacks it.
    const cutoff = this.legacy() && waiting.length < count ? at + longest / 2 : at;
    const known = new Set(waiting.map(([hash]) => hash));
    for (const [hash, until] of this.offered) if (until <= cutoff || !known.has(hash)) this.offered.delete(hash);
    for (const [hash, { expires }] of waiting) {
      if (this.offered.has(hash) || this.offered.size >= count) continue;
      this.control({ type: 'add_ticket', hash, ttl: Math.min(Math.ceil(expires - at), longest) });
      this.offered.set(hash, at + longest + 0.25);
    }
    const next = Math.min(60, ...[...this.offered.values()].map((until) => until - cutoff));
    this.ticketTimer = setTimeout(() => this.run(() => this.offerTickets()), Math.max(0, next) * 1000);
  }

  // MARK: Channels

  private async receive(message: Uint8Array): Promise<void> {
    if (message.length < 4) return;
    const id = new DataView(message.buffer, message.byteOffset).getUint32(0), bytes = message.subarray(4);
    if (id === 0) return this.hear(bytes);
    const channel = this.channels.get(id);
    if (!channel) return this.control({ type: 'close_channel', id });
    const fresh = !channel.session;
    try {
      if (bytes.length > MAX_MESSAGE) throw invalid();
      if (fresh) return await this.greet(channel, bytes);
      const f = await channel.session!.open(bytes);
      if (f) await this.handle(channel, f);
    } catch (error) {
      this.close(channel, fresh ? 'handshake_failed' : 'session_error', error as Error);
    }
  }

  private hear(bytes: Uint8Array): void {
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(text(bytes)) as Record<string, unknown>;
    } catch {
      return;
    }
    const whole = (part: unknown, most: number): part is number => Number.isInteger(part) && (part as number) >= 1 && (part as number) <= most;
    const { id, hash } = value;
    switch (value?.type) {
      case 'ticket_limits':
        if (!whole(value.seconds, 86400) || !whole(value.count, 64)) return;
        this.limits = { seconds: value.seconds, count: value.count };
        this.offered.clear();
        return this.offerTickets();
      case 'open': {
        const auth = value.auth;
        if (!whole(id, 0xffffffff) || typeof hash !== 'string' || auth !== 'ticket' && auth !== 'token' && auth !== 'webhook') return;
        const channel: Channel = { id, auth, hash, psk: null, peer: '', rekeyed: 0, paired: auth === 'token', posted: false, streams: new Map() };
        if (auth === 'ticket') {
          // The relay took the ticket for this connection, so the link is spent and its place is free.
          channel.psk = this.store.consume(hash);
          this.offered.delete(hash);
          this.offerTickets();
        }
        if (this.channels.size >= MAX_CHANNELS) {
          this.store.record('channel_refused', { channel: id, reason: 'limit', channels: this.channels.size });
          return this.control({ type: 'close_channel', id });
        }
        this.channels.set(id, channel);
        this.store.record('channel_open', { channel: id, auth, channels: this.channels.size });
        return this.writeStatus();
      }
      case 'closed': {
        const channel = this.channels.get(id as number);
        if (!channel) return;
        this.channels.delete(channel.id);
        this.drop(channel);
        this.store.record('channel_close', { channel: channel.id, by: 'relay', channels: this.channels.size });
        return this.writeStatus();
      }
      case 'error':
        if (this.legacy() && value.code === 'limit') this.offered.clear();
        log(`The relay refused a control message: ${clean(String(value.code ?? 'unknown'))}.`);
    }
  }

  // The first message of a phone. Its key must be the one that this token paired. On a ticket channel, the secret of the
  // ticket proves that the phone has the link.
  private async greet(channel: Channel, message: Uint8Array): Promise<void> {
    if (channel.auth === 'ticket' && !channel.psk) throw new Error('The pairing link is used or expired.');
    const { peer, reply, session } = await respond(this.keys, message, channel.psk, (key) =>
      !channel.paired || this.peers.some((known) => known.key === toHex(key) && known.token_hash === channel.hash));
    Object.assign(channel, { peer: toHex(peer), session, rekeyed: now() });
    this.send(channel.id, reply);
  }

  private async seal(channel: Channel, f: Frame): Promise<void> {
    const session = channel.session;
    if (!session) return;
    try {
      const rekey = now() - channel.rekeyed >= REKEY_AFTER;
      if (rekey) channel.rekeyed = now();
      for (const next of rekey ? [frame(FRAME.rekey, 0), f] : [f]) {
        for (const { bytes, after } of await session.seal(next)) {
          this.send(channel.id, bytes);
          session.went(after);
        }
      }
    } catch (error) {
      this.close(channel, 'seal_failed', error as Error);
    }
  }

  private close(channel: Channel, reason: string, error: Error): void {
    if (!this.channels.delete(channel.id)) return;
    this.drop(channel);
    this.store.record('channel_close', { channel: channel.id, by: 'mac', reason, error: clean(error.message), channels: this.channels.size });
    this.control({ type: 'close_channel', id: channel.id });
    this.writeStatus();
  }

  private drop(channel: Channel): void {
    for (const stream of channel.streams.values()) stream.sent?.destroy();
    channel.streams.clear();
    channel.session = undefined;
  }

  // MARK: Requests

  private async handle(channel: Channel, f: Frame): Promise<void> {
    const stream = channel.streams.get(f.stream);
    switch (f.type) {
      case FRAME.ping:
        return this.seal(channel, frame(FRAME.pong, f.stream));
      case FRAME.pong:
      case FRAME.error:
        return;
      case FRAME.requestHead:
        // The phone opens odd streams, and never one that is still open.
        if (stream || f.stream % 2 !== 1 || channel.streams.size >= MAX_STREAMS) throw invalid();
        channel.streams.set(f.stream, this.request(channel, f));
        return;
      case FRAME.body: {
        if (!stream || stream.sent) throw invalid();
        if (stream.refused) return;
        const size = f.payload.length;
        let held = size;
        for (const one of this.channels.values()) for (const other of one.streams.values()) held += other.size;
        if (stream.size + size > (channel.auth === 'webhook' ? MAX_WEBHOOK_BODY : MAX_BODY) || held > MAX_BODIES) {
          Object.assign(stream, { refused: true, body: [], size: 0 });
          return this.seal(channel, jsonFrame(FRAME.error, stream.id, { code: 'too_large' }));
        }
        stream.body.push(f.payload);
        stream.size += size;
        stream.unacknowledged += size;
        if (stream.unacknowledged >= WINDOW_STEP) {
          const grant = new Uint8Array(4);
          new DataView(grant.buffer).setUint32(0, stream.unacknowledged);
          stream.unacknowledged = 0;
          await this.seal(channel, frame(FRAME.window, stream.id, grant));
        }
        return;
      }
      case FRAME.end:
        if (!stream || stream.sent) throw invalid();
        if (stream.refused) channel.streams.delete(stream.id);
        else await this.forward(channel, stream);
        return;
      case FRAME.cancel:
        channel.streams.delete(f.stream);
        stream?.sent?.destroy();
        return;
      case FRAME.window:
        if (f.payload.length !== 4) throw invalid();
        if (stream) {
          stream.window += new DataView(f.payload.buffer, f.payload.byteOffset, 4).getUint32(0);
          await this.pump(channel, stream);
        }
        return;
      default:
        throw invalid();
    }
  }

  // The request that a head asks for. A control character in it could add a header or a second request.
  private request(channel: Channel, f: Frame): Stream {
    const head = JSON.parse(text(f.payload)) as { method?: unknown; path?: unknown; headers?: unknown };
    const { method, path } = head, given = head.headers ?? {};
    if (typeof method !== 'string' || !isToken(method) || typeof path !== 'string' || !/^\/[\x21-\x7e]*$/.test(path)
      || typeof given !== 'object' || Array.isArray(given)
      || !Object.entries(given).every(([name, value]) => isToken(name) && typeof value === 'string' && isValue(value))) throw invalid();
    let headers = given as Record<string, string>;
    if (channel.auth === 'webhook') {
      const { Authorization } = headers;
      if (channel.posted || method !== 'POST' || path !== '/v1/widget-data' || !/^Webhook [a-f0-9]{64}$/.test(Authorization ?? '')) throw invalid();
      headers = { Authorization, 'Content-Type': 'application/json' };
      channel.posted = true;
    }
    return { id: f.stream, method, path, headers, body: [], size: 0, unacknowledged: 0, window: INITIAL_WINDOW, refused: false, headed: false, chunks: [], buffered: 0 };
  }

  private async forward(channel: Channel, stream: Stream): Promise<void> {
    if (channel.auth === 'ticket' && !channel.paired && !(stream.method === 'POST' && stream.path === '/v1/pair') && stream.path !== '/health') {
      const body = utf8(JSON.stringify({ error: 'Pair this phone with the Mac to continue.' }));
      await this.seal(channel, jsonFrame(FRAME.responseHead, stream.id, { status: 401, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) } }));
      await this.seal(channel, frame(FRAME.body, stream.id, body));
      await this.seal(channel, frame(FRAME.end, stream.id));
      channel.streams.delete(stream.id);
      return;
    }
    const headers: Record<string, string> = { Host: '127.0.0.1' };
    for (const [name, value] of Object.entries(stream.headers)) if (!DROPPED.has(name.toLowerCase())) headers[name] = value;
    // The service trusts this header: it says whose phone asks. A webhook has no phone.
    if (channel.auth !== 'webhook') headers['X-Coconut-Peer'] = channel.peer;
    headers['Content-Length'] = String(stream.size);
    const pump = (): void => this.run(() => this.pump(channel, stream));
    const end = (how: 'whole' | 'broken'): void => {
      stream.ended ??= how;
      pump();
    };
    const sent = request({ ...this.backend, method: stream.method, path: stream.path, headers, agent: false, maxHeaderSize: MAX_ANSWER_HEAD });
    stream.sent = sent;
    sent.on('response', (answer) => {
      stream.answer = answer;
      answer.on('data', (chunk: Buffer) => {
        stream.chunks.push(chunk);
        stream.buffered += chunk.length;
        if (stream.buffered > MAX_ANSWER_BUFFER) answer.pause();
        pump();
      });
      answer.on('end', () => end(answer.complete ? 'whole' : 'broken'));
      answer.on('error', () => end('broken'));
      answer.on('close', () => end('broken'));
      this.run(() => this.answered(channel, stream, answer));
    });
    sent.on('error', (error: NodeJS.ErrnoException) => {
      if (!stream.answer && channel.streams.get(stream.id) === stream) this.unreachable(error);
      end('broken');
    });
    // An answer can still wait here for a slow phone after its connection closed.
    sent.on('close', () => { if (!stream.answer) end('broken'); });
    // The body counts for MAX_BODIES until the service has taken it.
    sent.on('finish', () => { stream.size = 0; });
    sent.end(concat(...stream.body));
    stream.body = [];
  }

  // The backend can fail many times in a row. The log gets one line a minute.
  private unreachable(error: NodeJS.ErrnoException): void {
    this.backendFailures += 1;
    if (now() - this.lastBackendEvent < 60) return;
    this.lastBackendEvent = now();
    this.store.record('backend_unreachable', { reason: clean(error.code ?? error.message), failures: this.backendFailures });
    this.backendFailures = 0;
  }

  // The head of the service's answer.
  private async answered(channel: Channel, stream: Stream, answer: IncomingMessage): Promise<void> {
    if (channel.streams.get(stream.id) !== stream) return;
    // The phone reads the token of its next connection out of this session. So its key is saved, and the relay knows
    // the token, before the phone reads that it is paired.
    if (!channel.paired && stream.method === 'POST' && stream.path === '/v1/pair' && answer.statusCode === 200) {
      if (!this.addPhone(channel)) return this.fail(channel, stream);
      channel.paired = true;
    }
    const headers: Record<string, string> = {};
    for (let i = 0; i < answer.rawHeaders.length; i += 2) {
      const name = answer.rawHeaders[i], value = answer.rawHeaders[i + 1];
      if (!HOP.has(name.toLowerCase())) headers[name] = Object.hasOwn(headers, name) ? `${headers[name]}, ${value}` : value;
    }
    const head = utf8(JSON.stringify({ status: answer.statusCode, headers }));
    if (head.length > MAX_PAYLOAD) return this.fail(channel, stream);
    await this.seal(channel, frame(FRAME.responseHead, stream.id, head));
    stream.headed = true;
    await this.pump(channel, stream);
  }

  // Sends what the phone allows of the answer, and lets the service go on when little of it waits here.
  private async pump(channel: Channel, stream: Stream): Promise<void> {
    if (channel.streams.get(stream.id) !== stream || !stream.sent || stream.answer && !stream.headed) return;
    while (stream.window > 0 && stream.chunks.length > 0) {
      const first = stream.chunks[0], count = Math.min(first.length, stream.window, MAX_PAYLOAD);
      if (count === first.length) stream.chunks.shift();
      else stream.chunks[0] = first.subarray(count);
      stream.buffered -= count;
      stream.window -= count;
      await this.seal(channel, frame(FRAME.body, stream.id, first.subarray(0, count)));
    }
    // The phone must not take a part of a body for the whole.
    if (stream.ended === 'broken') return this.fail(channel, stream);
    if (stream.ended === 'whole' && stream.chunks.length === 0) {
      channel.streams.delete(stream.id);
      stream.sent.destroy();
      return this.seal(channel, frame(FRAME.end, stream.id));
    }
    if (stream.buffered <= MAX_ANSWER_BUFFER) stream.answer?.resume();
  }

  private async fail(channel: Channel, stream: Stream): Promise<void> {
    channel.streams.delete(stream.id);
    stream.sent?.destroy();
    await this.seal(channel, jsonFrame(FRAME.error, stream.id, { code: 'backend_down' }));
  }

  // Keeps the key of a new phone and allows its token on the relay. A phone that pairs again replaces its old token, and
  // a phone too many the oldest one. When the key is not saved, nothing changes: the phone pairs again.
  private addPhone(channel: Channel): boolean {
    const hash = toHex(sha256(utf8(clientToken(channel.session!.handshakeHash))));
    const others = this.peers.filter(({ key }) => key !== channel.peer).sort((a, b) => Date.parse(a.created) - Date.parse(b.created));
    const kept = [...others.slice(-(MAX_PHONES - 1)), { key: channel.peer, token_hash: hash, created: seconds() }];
    try {
      this.store.savePeers(kept);
    } catch {
      log('The tunnel could not save the key of a phone. The pairing failed.');
      return false;
    }
    for (const old of this.peers) if (!kept.includes(old)) this.control({ type: 'remove_client', hash: old.token_hash });
    this.peers = kept;
    this.control({ type: 'add_client', hash });
    return true;
  }

  // MARK: Status

  private setState(state: string): void {
    this.state = state;
    this.writeStatus();
  }

  // When something changed, and once a minute as a sign of life.
  private writeStatus(): void {
    const status = {
      state: this.state, relay: this.route.relay, route: this.route.route, channels: this.channels.size, reconnects: Math.max(0, this.connections - 1),
      connected_since: this.connectedAt === undefined ? undefined : seconds(new Date(this.connectedAt * 1000)), last_error: this.lastError,
      last_disconnect: this.lastDisconnect && { ...this.lastDisconnect, detail: detail(this.lastDisconnect) || undefined },
    };
    const value = JSON.stringify(status);
    if (value === this.lastStatus && now() - this.lastStatusWrite < 60) return;
    this.lastStatus = value;
    this.lastStatusWrite = now();
    try {
      this.store.saveStatus({ ...status, updated: seconds(), pid: process.pid });
    } catch {
      // The phones do not need this file.
    }
  }
}

const USAGE = 'Usage: tunnel.ts setup --data-dir <dir> --relay <url>\n       tunnel.ts run --data-dir <dir> [--backend 127.0.0.1:8961]';

async function main(): Promise<number | undefined> {
  let command: string | undefined, options: { 'data-dir'?: string; relay?: string; backend?: string };
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: { 'data-dir': { type: 'string' }, relay: { type: 'string' }, backend: { type: 'string' } } });
    command = positionals.length === 1 ? positionals[0] : undefined;
    options = values;
  } catch {
    options = {};
  }
  const data = options['data-dir'], [, host, port] = /^([^:]+):(\d{1,5})$/.exec(options.backend ?? '127.0.0.1:8961') ?? [];
  if (!data || !host || !(command === 'setup' && options.relay || command === 'run')) {
    console.error(USAGE);
    return 2;
  }
  process.umask(0o077);
  const store = new Store(data);
  if (command === 'setup') {
    const known = store.route();
    const { route, mac_key, relay } = known?.relay === options.relay ? known! : await store.register(options.relay!);
    console.log(JSON.stringify({ route, mac_key, relay }));
    return 0;
  }
  const route = store.route();
  if (!route) {
    console.error('Run `setup` first, to register this Mac with the relay.');
    return 1;
  }
  await new Tunnel(store, route, await store.identity(), { host, port: Number(port) }).start();
  return undefined;
}

main().then((code) => { if (code !== undefined) process.exitCode = code; }, (error: Error) => {
  console.error(`tunnel: ${error.message}`);
  process.exitCode = 1;
});

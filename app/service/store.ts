// The files of the tunnel in <data>/tunnel. They are those of the Swift sidecar (scripts/tunnel-sidecar.swift), in the
// same shapes, so either one goes on with the phones that the other paired. Only this user can read them.
import { chmodSync, closeSync, constants, fchmodSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { publicKeyOf, random, sha256 } from '../lib/crypto';
import { fromHex, newKeys, pairingPsk, relayTicket, toBase64Url, toHex, utf8, type Keys } from '../lib/tunnel';

export interface Route { relay: string; route: string; host_token: string; mac_key: string }
export interface Peer { key: string; token_hash: string; created: string }
export interface Ticket { psk: string; expires: number }

export const HEX64 = /^[0-9a-f]{64}$/;
// Swift reads the dates of these files with no fraction of a second.
export const seconds = (date = new Date()): string => date.toISOString().replace(/\.\d+Z$/, 'Z');

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

function privateFolder(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (!lstatSync(path).isDirectory()) throw new Error(`${path} is not a folder.`);
  chmodSync(path, 0o700);
}

// A reader never sees half of a file.
function writePrivate(path: string, data: string | Uint8Array): void {
  const temporary = `${path}.${toHex(random(8))}.tmp`;
  try {
    writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export class Store {
  readonly tickets: string;
  private readonly folder: string;

  constructor(data: string) {
    this.folder = join(data, 'tunnel');
    this.tickets = join(this.folder, 'tickets');
    privateFolder(this.folder);
    privateFolder(this.tickets);
  }

  private json(name: string): unknown {
    try {
      return JSON.parse(readFileSync(join(this.folder, name), 'utf8'));
    } catch {
      return undefined;
    }
  }

  // The key that every paired phone knows. A key that this cannot read is an error, and never a reason to make another.
  async identity(): Promise<Keys> {
    const path = join(this.folder, 'identity.key');
    try {
      const privateKey = new Uint8Array(readFileSync(path));
      if (privateKey.length !== 32) throw new Error(`${path} is not a key of the tunnel.`);
      return { privateKey, publicKey: await publicKeyOf(privateKey) };
    } catch (error) {
      if (!missing(error)) throw error;
    }
    const keys = await newKeys();
    writePrivate(path, keys.privateKey);
    return keys;
  }

  route(): Route | undefined {
    const value = this.json('route.json') as Partial<Route> | undefined;
    return [value?.relay, value?.route, value?.host_token, value?.mac_key].every((part) => typeof part === 'string') ? value as Route : undefined;
  }

  // Registers a new route with the relay, which answers 409 for one that exists.
  async register(relay: string): Promise<Route> {
    if (!/^https?:\/\//.test(relay)) throw new Error('The address of the relay is not valid.');
    const keys = await this.identity();
    for (let attempt = 0; attempt < 3; attempt++) {
      const route = toHex(random(32));
      const answer = await fetch(`${relay.replace(/\/+$/, '')}/v1/tunnels`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ route }), signal: AbortSignal.timeout(60_000),
      });
      if (answer.status === 409) continue;
      const token = answer.status === 200 ? (await answer.json() as { host_token?: unknown }).host_token : undefined;
      if (typeof token !== 'string') throw new Error(`The relay did not register the tunnel (HTTP ${answer.status}).`);
      const value = { relay, route, host_token: token, mac_key: toBase64Url(keys.publicKey) };
      writePrivate(join(this.folder, 'route.json'), JSON.stringify(value));
      return value;
    }
    throw new Error('The relay refused every new route.');
  }

  peers(): Peer[] {
    const value = this.json('peers.json');
    return Array.isArray(value) ? value.filter((p): p is Peer => HEX64.test(p?.key) && HEX64.test(p.token_hash) && typeof p.created === 'string') : [];
  }

  savePeers(peers: Peer[]): void {
    writePrivate(join(this.folder, 'peers.json'), JSON.stringify(peers));
  }

  revoked(): string[] {
    const value = this.json('revoked.json');
    return Array.isArray(value) ? value.filter((hash) => typeof hash === 'string' && HEX64.test(hash)) : [];
  }

  ticket(hash: string): Ticket | undefined {
    if (!HEX64.test(hash)) return undefined;
    const value = this.json(`tickets/${hash}.json`) as Partial<Ticket> | undefined;
    return typeof value?.psk === 'string' && HEX64.test(value.psk) && typeof value.expires === 'number' && value.expires > Date.now() / 1000
      ? value as Ticket : undefined;
  }

  // Lets the phone that has the link of this secret in, once and until the link ends. The tunnel watches the folder.
  offer(secret: Uint8Array, expires: number): void {
    // The relay and the tunnel know a ticket by its hash, as backend/coconut/pairing_link.py names the file.
    writePrivate(join(this.tickets, `${toHex(sha256(utf8(relayTicket(secret))))}.json`), JSON.stringify({ psk: toHex(pairingPsk(secret)), expires }));
  }

  // The secret of a ticket, once: a second phone with the same link finds no file.
  consume(hash: string): Uint8Array | null {
    const ticket = this.ticket(hash);
    if (!ticket) return null;
    try {
      rmSync(join(this.tickets, `${hash}.json`));
    } catch {
      return null;
    }
    return fromHex(ticket.psk);
  }

  // The tickets that a phone can still use, with the first to expire in front. The others lose their files.
  waiting(): [string, Ticket][] {
    const found: [string, Ticket][] = [];
    for (const name of readdirSync(this.tickets)) {
      if (!name.endsWith('.json')) continue;
      const hash = name.slice(0, -5), ticket = this.ticket(hash);
      if (ticket) found.push([hash, ticket]);
      else rmSync(join(this.tickets, name), { force: true });
    }
    return found.sort((a, b) => a[1].expires - b[1].expires);
  }

  saveStatus(status: object): void {
    writePrivate(join(this.folder, 'status.json'), JSON.stringify(status));
  }

  // Adds a line to events.log. At 256 KB the file becomes events.log.1, in place of the one before.
  record(event: string, fields: Record<string, unknown> = {}): void {
    const path = join(this.folder, 'events.log');
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...fields }) + '\n';
    try {
      const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
      if (size > 0 && size + line.length > 256 * 1024) {
        try {
          renameSync(path, `${path}.1`);
        } catch {
          truncateSync(path);
        }
      }
      const file = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
      try {
        fchmodSync(file, 0o600);
        writeSync(file, line);
      } finally {
        closeSync(file);
      }
    } catch {
      // The tunnel goes on without its log.
    }
  }
}

// Text from outside, for example the reason with which the relay closed: printable, with no token or key, and short.
export const clean = (text: string): string => text.replace(/[^\x20-\x7e]/g, ' ').replace(/bearer\s+\S+/gi, 'Bearer [removed]')
  .replace(/(?=[A-Za-z0-9+_=-]*[0-9])[A-Za-z0-9+_=-]{22,}/g, '[removed]').trim().slice(0, 160);

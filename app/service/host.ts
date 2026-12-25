// The company service on a computer of the company, under Node.js alone. It runs the same code as the hosted server
// (../connector) and keeps every record in one SQLite file in the folder that the person names (docs/company.md).
//   node host.cjs --data <folder> --port <port> [--public <folder of the web app>] [--web <address>] [--relay <address>]
// With `--mac <folder> --tunnel-port <port>` the people of its companies reach it through the tunnel of this Mac
// (./tunnel.ts, with `--backend 127.0.0.1:<port>` and the same folder), as they reach the service of a Mac today.
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

export interface Options { data: string; port: number; public?: string; web?: string; relay?: string; secrets?: Record<string, string | undefined>; mac?: string; tunnelPort?: number }
interface Kept { fetch(request: Request): Promise<Response> | Response; alarm?(): Promise<void> }
type Made = new (ctx: unknown, env: unknown) => Kept;
interface Database {
  exec(sql: string): void; close(): void;
  prepare(sql: string): { run(...values: unknown[]): unknown; get(...values: unknown[]): Record<string, unknown> | undefined; all(...values: unknown[]): Record<string, unknown>[] };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.cjs': 'application/javascript', '.json': 'application/json',
  '.css': 'text/css', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.map': 'application/json', '.sha256': 'text/plain; charset=utf-8',
};
const RETRY = 30_000, LATEST = 2 ** 31 - 1;

// The key that locks the records. Without the key of the last run, nothing reads them.
function key(data: string) {
  const file = join(data, 'key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
  return readFileSync(file, 'utf8').trim();
}

// What a Durable Object has on the hosted server: the records of one object and one alarm, here as rows of the file.
class Objects {
  private live = new Map<string, Kept>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private closed = false;

  constructor(private db: Database, private kind: string, private made: Made, private env: () => unknown) {
    for (const { id, at } of db.prepare('SELECT id, at FROM alarms WHERE kind = ?').all(kind)) this.wake(String(id), Number(at));
  }

  idFromName(name: string) {
    const id = createHash('sha256').update(name).digest('hex');
    return { toString: () => id };
  }

  get(id: { toString(): string }) {
    return { fetch: async (request: Request) => this.object(id.toString()).fetch(request) };
  }

  close() {
    this.closed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
  }

  private object(id: string) {
    let found = this.live.get(id);
    if (!found) this.live.set(id, found = new this.made({ id: { toString: () => id }, storage: this.storage(id) }, this.env()));
    return found;
  }

  private wake(id: string, at: number) {
    clearTimeout(this.timers.get(id));
    if (this.closed) return;
    const timer = setTimeout(async () => {
      if (at > Date.now()) return this.wake(id, at); // A timer of Node.js waits 24 days at most.
      this.db.prepare('DELETE FROM alarms WHERE kind = ? AND id = ? AND at = ?').run(this.kind, id, at);
      try {
        await this.object(id).alarm?.();
      } catch (error) {
        console.error(`An alarm of ${this.kind} failed: ${error instanceof Error ? error.message : error}`);
        if (!this.db.prepare('SELECT 1 FROM alarms WHERE kind = ? AND id = ?').get(this.kind, id)) this.alarm(id, Date.now() + RETRY);
      }
    }, Math.min(Math.max(at - Date.now(), 0), LATEST));
    timer.unref();
    this.timers.set(id, timer);
  }

  private alarm(id: string, at: number) {
    this.db.prepare('INSERT INTO alarms (kind, id, at) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET at = excluded.at').run(this.kind, id, at);
    this.wake(id, at);
  }

  private storage(id: string) {
    const { db, kind } = this, rows = (sql: string, ...values: unknown[]) => db.prepare(sql).all(kind, id, ...values);
    const many = (found: Record<string, unknown>[]) => new Map(found.map(({ name, value }) => [String(name), String(value)]));
    const put = (name: string, value: string) =>
      db.prepare('INSERT INTO records (kind, id, name, value) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id, name) DO UPDATE SET value = excluded.value').run(kind, id, name, value);
    const all = (work: () => void) => {
      db.exec('BEGIN IMMEDIATE');
      try { work(); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
    };
    return {
      list: async ({ end }: { end: string }) => many(rows('SELECT name, value FROM records WHERE kind = ? AND id = ? AND name < ? ORDER BY name', end)),
      // One name gives its value, as the grants read. Several names give a map, as a company reads.
      get: async (names: string | string[]) => {
        if (typeof names === 'string') return many(rows('SELECT name, value FROM records WHERE kind = ? AND id = ? AND name = ?', names)).get(names);
        return many(names.flatMap((name) => rows('SELECT name, value FROM records WHERE kind = ? AND id = ? AND name = ?', name)));
      },
      put: async (values: string | Record<string, string>, value?: string) => {
        if (typeof values === 'string') put(values, value!);
        else all(() => { for (const [name, one] of Object.entries(values)) put(name, one); });
      },
      delete: async (names: string[]) => all(() => { for (const name of names) db.prepare('DELETE FROM records WHERE kind = ? AND id = ? AND name = ?').run(kind, id, name); }),
      deleteAll: async () => { db.prepare('DELETE FROM records WHERE kind = ? AND id = ?').run(kind, id); },
      setAlarm: async (at: number) => this.alarm(id, at),
    };
  }
}

// A request that asks the relay for a WebSocket gets one, as a service of the hosted server gives it.
function relay(address?: string) {
  return { fetch: async (request: Request) => {
    const url = address ? address + new URL(request.url).pathname.replace(/^\/relay(?=\/)/, '') + new URL(request.url).search : request.url;
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return fetch(new Request(url, request));
    const authorization = request.headers.get('authorization');
    // Node.js takes the headers of the first request as the second argument.
    const socket = new (WebSocket as unknown as new (url: string, options: object) => WebSocket)(url.replace(/^http/, 'ws'), { headers: authorization ? { Authorization: authorization } : {} });
    const opened = await new Promise<boolean>((done) => {
      socket.addEventListener('open', () => done(true), { once: true });
      socket.addEventListener('error', () => done(false), { once: true });
    });
    if (!opened) return new Response(null, { status: 503 });
    return Object.assign(new Response(null, { status: 200 }), { webSocket: Object.assign(socket, { accept() {} }) });
  } };
}

function files(folder?: string) {
  const root = folder && resolve(folder);
  return async (path: string) => {
    let name: string;
    try { name = normalize(decodeURIComponent(path)); } catch { return new Response('Not found.', { status: 404 }); }
    const file = root && join(root, name);
    if (!file || !(file + sep).startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return new Response('Not found.', { status: 404 });
    return new Response(readFileSync(file), { headers: { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' } });
  };
}

async function send(result: Response, response: ServerResponse) {
  const headers: Record<string, string | string[]> = {};
  result.headers.forEach((value, name) => { if (name !== 'set-cookie') headers[name] = value; });
  if (result.headers.getSetCookie().length) headers['set-cookie'] = result.headers.getSetCookie();
  response.writeHead(result.status, headers);
  if (!result.body) return void response.end();
  Readable.fromWeb(result.body as import('node:stream/web').ReadableStream).on('error', () => response.destroy()).pipe(response);
}

export async function serve({ data, port, public: folder, web, relay: address, secrets = {}, mac, tunnelPort }: Options): Promise<{ server: Server; address: string; close(): Promise<void> }> {
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const origin = web ?? `http://127.0.0.1:${port}`;
  // The service reads its own address and the address of the relay when it loads.
  // A build has both addresses in it already (scripts/connect.py), and then these two lines change nothing.
  const settings = process.env;
  settings['EXPO_PUBLIC_COCONUTS_WEB'] ??= origin;
  if (address) settings['EXPO_PUBLIC_COCONUTS_RELAY'] ??= address;
  const names = globalThis as Record<string, unknown>;
  if (typeof CALLBACKS === 'undefined') names.CALLBACKS = {};
  if (typeof SIGNIN === 'undefined') names.SIGNIN = null;
  const { DatabaseSync } = await import('node:sqlite');
  const { connector, ConnectorGrant, Company } = await import('../connector/worker');

  const db = new DatabaseSync(join(data, 'companies.sqlite3')) as unknown as Database;
  chmodSync(join(data, 'companies.sqlite3'), 0o600);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;'
    + 'CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (kind, id, name)) WITHOUT ROWID;'
    + 'CREATE TABLE IF NOT EXISTS alarms (kind TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, id)) WITHOUT ROWID;'
    + 'CREATE TABLE IF NOT EXISTS routes (route TEXT PRIMARY KEY, made INTEGER NOT NULL) WITHOUT ROWID;');
  const open = { limit: async () => ({ success: true }) }; // Only this computer reaches the service.
  const env: Record<string, unknown> = { MCP_KEY: key(data), MCP_LIMIT: open, START_LIMIT: open, RELAY: relay(address), WIDGETS: relay(address), ...secrets };
  const grants = env.GRANTS = new Objects(db, 'grant', ConnectorGrant as unknown as Made, () => env);
  const companies = env.COMPANIES = new Objects(db, 'company', Company as unknown as Made, () => env);
  const file = files(folder);

  // The tunnel of this Mac. It must be registered with the relay first (`tunnel.ts setup`), because a link names its route.
  let tunnel: Server | undefined;
  if (mac) {
    const { Store } = await import('./store');
    const { fromBase64Url } = await import('../lib/tunnel');
    const store = new Store(mac), route = store.route();
    if (!route || !tunnelPort) throw new Error('Register the tunnel of this Mac with the relay first, and give --tunnel-port.');
    env.MAC = { route: route.route, key: fromBase64Url(route.mac_key)!, ticket: async (secret: Uint8Array, until: number) => store.offer(secret, until),
      peer: (request: Request) => request.headers.get('x-coconut-peer') ?? undefined };
    // The tunnel names no company, so each company of this Mac is asked until one knows the device, the code or the webhook.
    const through = async (request: Request, body?: ArrayBuffer) => {
      const url = new URL(request.url);
      if (url.pathname === '/health') return Response.json({ ok: true });
      if (!url.pathname.startsWith('/v1/')) return Response.json({ error: 'Not found.' }, { status: 404 });
      let last = Response.json({ error: 'This device is no longer paired.' }, { status: 401 });
      for (const { route: one } of db.prepare('SELECT route FROM routes ORDER BY made DESC').all()) {
        last = await companies.get(companies.idFromName(String(one))).fetch(new Request(origin + url.pathname + url.search, { method: request.method, headers: request.headers, body }));
        if (last.status !== 401 && !(last.status === 404 && url.pathname === '/v1/widget-data')) break;
      }
      return last;
    };
    tunnel = createServer((incoming, response) => listen(incoming, response, async (request) => through(request, request.body ? await request.arrayBuffer() : undefined), true));
    await new Promise<void>((done, failed) => tunnel!.once('error', failed).listen(tunnelPort, '127.0.0.1', done));
  }

  const answer = async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ ok: true });
    const result = await connector(request, env as never);
    if (result) {
      // A company that starts here is one of this computer. The tunnel of a Mac asks each of them.
      if (url.pathname === '/company' && request.method === 'POST' && result.ok) {
        const { route } = await result.clone().json() as { route?: string };
        if (route) db.prepare('INSERT OR IGNORE INTO routes (route, made) VALUES (?, ?)').run(route, Date.now());
      }
      return result;
    }
    if (url.pathname.startsWith('/relay/') && address) return relay(address).fetch(request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    if (url.pathname === '/setup') {
      // A browser gets the page of an invite, and an agent or curl the instructions (scripts/app.py does the same).
      const html = !!request.headers.get('accept')?.includes('text/html') && !/curl/i.test(request.headers.get('user-agent') ?? '');
      const found = await file(html ? '/setup.html' : '/setup.txt');
      return new Response(found.body, { status: found.status, headers: {
        'Content-Type': (html ? 'text/html' : 'text/plain') + '; charset=utf-8', Vary: 'Accept, User-Agent', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'" } });
    }
    if (url.pathname !== '/' && url.pathname !== '/index.html') return file(url.pathname);
    const page = await file('/index.html');
    page.headers.set('Content-Security-Policy', "frame-ancestors 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'");
    page.headers.set('Referrer-Policy', 'no-referrer');
    page.headers.set('X-Frame-Options', 'DENY');
    return page;
  };

  // `vouched`: the request comes from the tunnel, which says whose phone asks. Nobody else says so.
  async function listen(incoming: IncomingMessage, response: ServerResponse, work: (request: Request) => Promise<Response>, vouched = false) {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) for (const one of [value].flat()) if (one !== undefined) headers.append(name, one);
      headers.delete('cf-connecting-ip'); // Nothing in front of this service vouches for an address.
      if (!vouched) headers.delete('x-coconut-peer');
      const body = incoming.method === 'GET' || incoming.method === 'HEAD' ? undefined : Readable.toWeb(incoming) as ReadableStream;
      // The address that the request names, as a company address is a name of its own (../connector/signin).
      // On a Mac of the company the service answers that computer alone, as the address of the company's app.
      const host = !vouched && !mac && /^[\w.-]+(:\d+)?$/.test(incoming.headers.host ?? '') ? `${new URL(origin).protocol}//${incoming.headers.host}` : origin;
      await send(await work(new Request(host + incoming.url, { method: incoming.method, headers, body, duplex: 'half' } as RequestInit)), response);
    } catch (error) {
      console.error(error instanceof Error ? error.stack : error);
      if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end('{"error":"temporarily_unavailable"}');
    }
  }
  const server = createServer((incoming, response) => listen(incoming, response, answer));
  await new Promise<void>((done, failed) => server.once('error', failed).listen(port, '127.0.0.1', done));
  return { server, address: origin, close: async () => {
    grants.close();
    companies.close();
    for (const one of [server, tunnel]) {
      one?.closeAllConnections();
      if (one) await new Promise((done) => one.close(done));
    }
    db.close();
  } };
}

declare const CALLBACKS: unknown, SIGNIN: unknown;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href || typeof require !== 'undefined' && require.main === module) {
  const given = (name: string) => { const at = process.argv.indexOf('--' + name); return at < 0 ? undefined : process.argv[at + 1]; };
  const data = given('data'), port = Number(given('port'));
  if (!data || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Usage: node host.cjs --data <folder> --port <port> [--public <folder>] [--web <address>] [--relay <address>] [--mac <folder> --tunnel-port <port>]');
    process.exit(64);
  }
  const secrets = { GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET, GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    SCHEDULE_MINUTE_MS: process.env.SCHEDULE_MINUTE_MS };
  serve({ data, port, public: given('public'), web: given('web'), relay: given('relay'), secrets, mac: given('mac'), tunnelPort: Number(given('tunnel-port')) || undefined }).then(({ address, close }) => {
    console.log(JSON.stringify({ address, data: resolve(data) }));
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => close().then(() => process.exit(0)));
  }, (error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}

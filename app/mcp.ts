import { spawnSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { add, putOrder, remove } from './lib/data';
import { computerLink, inviteOf, Mac, pairDevice, RELAY, setupOfLink, type Pairing } from './lib/mac';

interface Tool { name: string; inputSchema: { required: string[]; properties: Record<string, { type?: string }> } }
declare const MCP: { hello: object; tools: Tool[] };

const folder = join(homedir(), '.coconuts');
const file = join(folder, 'pairing.json');
const server = join(folder, 'mcp.cjs');
const message = (error: unknown) => error instanceof Error ? error.message : 'Coconuts could not finish the request.';

function connection(): Mac {
  let saved: Pairing & { relay: string };
  try {
    const info = lstatSync(file);
    if (!info.isFile() || (info.mode & 0o077)) throw new Error();
    saved = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Coconuts cannot read a private pairing. Connect again from the app.');
  }
  if (saved.relay !== RELAY) throw new Error('This pairing uses another relay. Connect again from the app.');
  return new Mac(saved);
}

async function install(link?: string) {
  if (Number(process.versions.node.split('.')[0]) < 22 || !globalThis.WebSocket) throw new Error('Install Node.js 22 or newer.');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!lstatSync(folder).isDirectory()) throw new Error('~/.coconuts must be a directory, not a symbolic link.');
  chmodSync(folder, 0o700);
  const clients = [];
  const run = (name: string, ...args: string[]) => spawnSync(name, ['mcp', ...args], {
    cwd: homedir(), stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 15000,
  });
  for (const name of ['claude', 'codex']) {
    const title = name === 'claude' ? 'Claude Code' : 'Codex';
    const found = run(name, 'get', 'coconuts');
    const lines = found.stdout?.split('\n').map((line) => line.trim().toLowerCase()) ?? [];
    if ((found.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
      console.log(`${title}: not found`);
    } else if (found.error || (found.status !== 0 && found.status !== 1)) {
      console.log(`${title}: could not check registration. Run ${name} mcp get coconuts.`);
    } else if (found.status === 0 && (!lines.includes(`command: ${process.execPath.toLowerCase()}`)
        || !lines.includes(`args: ${server.toLowerCase()}`) || (name === 'claude' && !lines.some((line) => line.startsWith('scope: user'))))) {
      console.log(`${title}: another server is named coconuts. Check ${name} mcp get coconuts.`);
    } else if (lines.includes('enabled: false') || lines.includes('status: disabled')) {
      console.log(`${title}: coconuts is disabled. Enable it in ${title}.`);
    } else {
      clients.push({ name, title, registered: found.status === 0 });
    }
  }
  if (!clients.length) throw new Error('Set up Claude Code or Codex, then try again.');
  if (link !== undefined) {
    const token = 'coconut://pair/' + link.split('/').pop();
    const setup = setupOfLink(inviteOf(link)?.link ?? (computerLink(token) === link ? token : ''));
    if (!setup || setup.expires <= Date.now() / 1000) throw new Error('Get a new command from Coconuts. This link is invalid or expired.');
    const pairing = await pairDevice(setup, 'Coconuts MCP');
    const bundle = join(folder, crypto.randomUUID());
    writeFileSync(bundle, readFileSync(__filename), { mode: 0o600, flag: 'wx' });
    const temp = join(folder, crypto.randomUUID());
    writeFileSync(temp, JSON.stringify({ ...pairing, relay: RELAY }), { mode: 0o600, flag: 'wx' });
    renameSync(bundle, server);
    renameSync(temp, file);
    console.log('Paired this computer with Coconuts.');
  } else {
    connection();
  }
  for (const { name, title, registered } of clients) {
    const scope = name === 'claude' ? ['--scope', 'user'] : [];
    if (registered) console.log(`${title}: already connected`);
    else if (run(name, 'add', ...scope, 'coconuts', '--', process.execPath, server).status === 0) console.log(`${title}: connected`);
    else {
      console.error(`${title}: could not connect. Retry with node ~/.coconuts/mcp.cjs install`);
      process.exitCode = 1;
    }
  }
  await check();
  console.log('Restart Claude Code or Codex, then ask for a widget.');
}

async function check() {
  const mac = connection();
  try {
    await call(mac, 'bento', {});
    console.log('Coconuts bento answered.');
  } finally {
    mac.close();
  }
}

async function call(mac: Mac, name: string, args: Record<string, unknown>) {
  const spec = MCP.tools.find((item) => item.name === name)?.inputSchema;
  if (!spec || !args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).some((key) => !Object.hasOwn(spec.properties, key)
        || (spec.properties[key].type === 'string' && typeof args[key] !== 'string'))
      || spec.required.some((key) => !Object.hasOwn(args, key))) throw new Error('The arguments do not fit this tool.');
  switch (name) {
    case 'save_widget': return mac.send('POST', '/v1/sessions/display', args);
    case 'bento': return mac.get('/v1/bento' + (args.member ? `?member=${encodeURIComponent(String(args.member))}` : ''));
    case 'add_widget': return add(mac, String(args.key));
    case 'remove_widget': return remove(mac, String(args.key));
    case 'order': return putOrder(mac, args.order as string[]);
    case 'spend': {
      const { rooms } = await mac.get<{ rooms: { room: string }[] }>('/v1/team/rooms');
      return mac.get(`/v1/team/rooms/${encodeURIComponent(rooms[0].room)}/spend?range=${encodeURIComponent(String(args.range ?? 'week'))}`);
    }
    default: throw new Error('No such tool.');
  }
}

async function serve() {
  const mac = connection();
  try {
    for await (const line of createInterface({ input: process.stdin })) {
      let request;
      try { request = JSON.parse(line); } catch { continue; }
      if (request?.id == null) continue;
      const { id, method, params } = request;
      const reply = { jsonrpc: '2.0', id };
      let result;
      if (method === 'initialize') result = MCP.hello;
      else if (method === 'ping') result = {};
      else if (method === 'tools/list') result = { tools: MCP.tools };
      else if (method === 'tools/call' && MCP.tools.some((item) => item.name === params?.name)) {
        try {
          const data = await call(mac, params.name, params.arguments ?? {});
          result = { content: [{ type: 'text', text: JSON.stringify(data) }], isError: false };
        } catch (error) {
          result = { content: [{ type: 'text', text: message(error) }], isError: true };
        }
      } else {
        const error = method === 'tools/call' ? { code: -32602, message: 'No such tool.' } : { code: -32601, message: 'No such method.' };
        console.log(JSON.stringify({ ...reply, error }));
        continue;
      }
      console.log(JSON.stringify({ ...reply, result }));
    }
  } finally {
    mac.close();
  }
}

const action = process.argv[2];
(action === 'pair' ? install(readFileSync(0, 'utf8').trim()) : action === 'install' ? install() : action === 'check' ? check() : serve())
  .catch((error) => { console.error(message(error)); process.exitCode = 1; });

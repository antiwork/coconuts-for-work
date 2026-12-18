import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { boxOf, fromBase32 } from '../lib/tunnel';

type Call = (name: string, args?: object) => Promise<any>;

export async function computer(command: string, use: (call: Call) => Promise<void>) {
  const sentence = /^Set up Coconuts for me: (http:\/\/127\.0\.0\.1:\d+\/setup#connect\/[a-z2-7]+)$/.exec(command);
  let input = '';
  if (sentence) {
    input = sentence[1];
    const response = await fetch(input);
    assert.match(response.headers.get('content-type') ?? '', /^text\/plain/);
    const guide = await response.text();
    assert.ok(!guide.includes(input.split('/').pop()!));
    assert.match(guide, /Never print.*keep the link/);
    assert.match(guide, /Restart me, then ask for a widget/);
    command = guide.split('```sh\n').at(-1)!.split('```')[0];
  }
  assert.match(command, /curl -fsS http:\/\/127\.0\.0\.1:\d+\/mcp\.cjs -o mcp\.cjs/);
  assert.match(command, /[0-9a-f]{64}  mcp\.cjs' \| shasum -a 256 -c -/);
  const home = mkdtempSync(join(tmpdir(), 'Coconuts computer '));
  const bin = join(home, 'bin');
  const folder = join(home, '.coconuts');
  const file = join(folder, 'mcp.cjs');
  const options = { cwd: home, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` } };
  const run = (program: string, args: string[]) => promisify(execFile)(program, args, { ...options, timeout: 30_000 });
  try {
    mkdirSync(bin);
    symlinkSync(process.execPath, join(bin, 'node'));
    for (const name of ['claude', 'codex']) {
      writeFileSync(join(bin, name), `#!/bin/sh
case "$1 $2" in
  "mcp get") file="$HOME/${name}"; test -s "$file" || exit 1
    printf "Scope: User config\\nCommand: %s\\nArgs: %s\\n" "$(tail -2 "$file" | head -1)" "$(tail -1 "$file")" ;;
  "mcp add") printf '%s\\n' "$@" >> "$HOME/${name}" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    }
    const install = (script = command) => {
      const child = run('/bin/sh', ['-c', script]);
      child.child.stdin!.end(input);
      return child;
    };
    await assert.rejects(install(command.replace(/[a-f0-9]{64}  mcp.cjs/, '0'.repeat(64) + '  mcp.cjs')));
    assert.throws(() => statSync(folder));
    const { stdout } = await install();
    assert.match(stdout, /Coconuts bento answered/);
    assert.equal(statSync(folder).mode & 0o777, 0o700);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.ok(!stdout.includes('#connect/'));
    assert.match(stdout, /Claude Code: connected/);
    assert.match(stdout, /Codex: connected/);
    assert.equal(statSync(join(folder, 'pairing.json')).mode & 0o777, 0o600);
    await assert.rejects(install());
    assert.match((await run('node', [file, 'install'])).stdout, /already connected/);
    for (const name of ['claude', 'codex']) {
      const scope = name === 'claude' ? ['--scope', 'user'] : [];
      assert.deepEqual(readFileSync(join(home, name), 'utf8').trim().split('\n'), ['mcp', 'add', ...scope, 'coconuts', '--', process.execPath, file]);
    }
    const child = spawn('node', [file], { ...options, stdio: ['pipe', 'pipe', 'inherit'] });
    const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let sequence = 0;
    const rpc = async (method: string, params = {}) => {
      const id = ++sequence;
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      const reply = JSON.parse((await replies.next()).value);
      assert.equal(reply.id, id);
      return reply;
    };
    try {
      const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
      const discovery = (await rpc('server/discover', { _meta })).result;
      assert.equal(discovery.resultType, 'complete');
      assert.equal(discovery._meta['io.modelcontextprotocol/serverInfo'].name, 'coconuts');
      assert.ok(discovery.supportedVersions.includes('2025-11-25'));
      assert.equal((await rpc('server/discover')).error.code, -32602);
      const { instructions, protocolVersion } = (await rpc('initialize', { protocolVersion: '2025-11-25' })).result;
      assert.equal(protocolVersion, '2025-11-25');
      assert.equal(instructions.split('\n').length, 3);
      assert.match(instructions, /save_widget.*\n.*170.*364/);
      const tools = (await rpc('tools/list')).result.tools;
      for (const guidance of [instructions, tools.find((t: { name: string }) => t.name === 'save_widget').description]) {
        assert.match(guidance, /named values.*webhook.*coconuts widget data.*script.*refresh_minutes.*judgment.*cost money/);
      }
      const { me } = JSON.parse((await rpc('tools/call', { name: 'bento', _meta })).result.content[0].text);
      assert.deepEqual((await rpc('tools/list', { _meta })).result.tools, tools);
      assert.ok(tools.every((tool: { description: string }) => tool.description.startsWith(`For ${me.name}.`)));
      assert.deepEqual(tools.map((tool: { name: string }) => tool.name),
        ['save_widget', 'set_data', 'webhook', 'bento', 'add_widget', 'remove_widget', 'order', 'resize_widget', 'spend']);
      for (const name of ['next_question', 'answer']) assert.equal((await rpc('tools/call', { name })).error.code, -32602);
      await use(async (name, args = {}) => {
        const { result } = await rpc('tools/call', { name, arguments: args });
        const text = result.content[0].text;
        if (result.isError) throw new Error(text);
        return JSON.parse(text);
      });
    } finally {
      child.stdin.end();
      if (child.exitCode === null && !child.signalCode) await new Promise((done) => child.once('exit', done));
      assert.equal(child.exitCode, 0);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export async function pairMac(folder: string, link: string, terminal: string, reopen: () => Promise<void>) {
  const response = await fetch(link);
  assert.match(response.headers.get('content-type') ?? '', /^text\/plain/);
  const guide = await response.text(), code = link.split('#pair/')[1];
  assert.ok(code && !guide.includes(code));
  assert.match(guide, /#pair\/<code>/);
  assert.match(guide, /Never print.*keep.*code/);
  assert.match(guide, /coconuts status.*bento/);
  assert.match(guide, /coconuts member pair <code> --you <name> --company <company>/);
  const box = boxOf(fromBase32(code)!, '');
  const check = () => fetch(`${new URL(link).origin}/v1/rendezvous/${box.id}/message`, { method: 'HEAD' });
  const empty = await check();
  assert.equal(empty.status, 204);
  const expires = Number(empty.headers.get('X-Coconuts-Expires'));
  assert.ok(Math.abs(expires - Date.now() / 1000 - 86400) < 60);
  const [install, pair] = guide.split('```sh\n').slice(1).map(block => block.split('```')[0].trim());
  assert.ok(install.includes(`curl -fsS ${new URL(link).origin}/install -o install`));
  assert.match(install, /[0-9a-f]{64}  install' \| shasum -a 256 -c -/);
  assert.match(pair, /coconuts member pair "\$code"$/);
  assert.ok(terminal === `(set -e; export ${install.replace(' command -v', '; command -v')}; coconuts member pair ${code})`);
  const home = join(folder, 'home'), bin = join(home, 'bin'), root = join(home, 'command');
  mkdirSync(join(root, 'Contents/Helpers'), { recursive: true });
  writeFileSync(join(root, 'Contents/Helpers/coconuts'), `#!/bin/sh
case "$1" in
  install|settings) echo "Scratch $1" ;;
  help|status|member|mcp) exec "$HOME/../Helpers/coconut" "$@" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  const env = { HOME: home, SHELL: '/bin/sh', PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: folder,
    COCONUTS_COMPANY: join(folder, 'company.json'), COCONUT_INSTALL_DIR: join(folder, 'install'),
    COCONUT_COMMAND_ROOT: root, COCONUT_BIN_FOLDERS: bin, COCONUT_APP_FOLDERS: home };
  const run = (command: string, input = '', vars = {}) => {
    const task = promisify(execFile)('/bin/sh', ['-c', command], { cwd: home, env: { ...env, ...vars }, timeout: 45_000 });
    task.child.stdin!.end(input);
    return task;
  };
  await assert.rejects(run(install.replace(/[a-f0-9]{64}  install/, '0'.repeat(64) + '  install')));
  assert.throws(() => statSync(join(bin, 'coconuts')));
  assert.match((await run(install)).stdout, /Scratch install/);
  assert.equal((await run(install)).stdout, '');
  const { stdout } = await run(pair, '', { code, COCONUT_PAIR_WAIT_SECONDS: '1' });
  assert.ok(!stdout.includes(code));
  assert.match(stdout, /The code still works until .+automatically.*\nCheck with coconuts member/);
  assert.equal((await check()).status, 409);
  const devices = async () => JSON.parse((await run('coconuts member --json')).stdout).members
    .find((m: { name: string }) => m.name === 'Operator').phones;
  assert.equal((await devices()).length, 0);
  await reopen();
  assert.equal((await devices()).length, 1);
  assert.match((await run('coconuts status')).stdout, /MCP: Claude Code, Codex/);
  const request = guide.split('\n').find(line => line.startsWith('{"jsonrpc"'));
  assert.ok(request && JSON.parse(request).params.name === 'bento');
  const answer = await run('coconuts mcp', request + '\n');
  assert.equal(JSON.parse(JSON.parse(answer.stdout).result.content[0].text).member_name, 'Operator');
  assert.equal((await check()).status, 404);
  await assert.rejects(run('/bin/sh', terminal), /expired|already used/);
}

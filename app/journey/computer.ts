import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

type Call = (name: string, args?: object) => Promise<any>;

export async function computer(command: string, use: (call: Call) => Promise<void>) {
  assert.match(command, /^curl -fsSL http:\/\/127\.0\.0\.1:\d+\/connect \| sh -s -- coconut:\/\/pair\/[a-z2-7]+$/);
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
    const install = () => run('/bin/sh', ['-c', command]);
    const { stdout } = await install();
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
      const { instructions } = (await rpc('initialize')).result;
      assert.equal(instructions.split('\n').length, 3);
      assert.match(instructions, /save_widget.*\n.*170.*364/);
      assert.deepEqual((await rpc('tools/list')).result.tools.map((tool: { name: string }) => tool.name),
        ['save_widget', 'bento', 'add_widget', 'remove_widget', 'order', 'spend']);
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

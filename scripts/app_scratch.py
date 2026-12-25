#!/usr/bin/env python3
"""A scratch Coconuts for the Expo app (docs/app.md).

It starts, in one temporary folder and on this machine only:

- the real service, with the phones on and no runner (scripts/tests/e2e_support.py), and the company Acme with its
  agent Juno and its starter sessions;
- the real relay Worker of `relay/`, with `wrangler dev`, on 127.0.0.1;
- the real tunnel sidecar of the Mac (scripts/tunnel-sidecar.swift), registered with that relay. With `--tunnel node`
  the one in TypeScript (app/service/tunnel.ts) takes its place;
- a local control server for pairing a member and saving widgets as their MCP client.

So the app pairs through the same relay code, the same Noise handshake and the same service as a person's phone
does. Nothing here reads or writes outside the temporary folder, and nothing reaches a relay of a deployment.

With `--no-mac` only the relay Worker and the web app with its connector run: a company starts in the app, and no
service, sidecar or Swift is there. That runs on Linux too. With `--data <folder>` as well, the companies stay in
that folder of this computer and are there at the next start (docs/company.md, "A company on your own computer"). With
`--sign-in <address>`, people sign in with GitHub, and a test plays GitHub at that address (app/journey/signin.test.ts).

    python3 scripts/app_scratch.py                 # runs until Ctrl-C
    curl 'http://127.0.0.1:8798/link?member=Ann'   # a pairing link, as `coconuts member invite` gives
"""
from __future__ import annotations

import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import shutil
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import parse_qs, urlsplit
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
# The example company, whatever company file this Mac has: a scratch service is never the service of a deployment.
os.environ['COCONUTS_COMPANY'] = str(ROOT / 'company.example.json')
sys.path.insert(0, str(ROOT / 'scripts/tests'))
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'backend'))

from coconut.mcp import Server
from e2e_support import Scratch, tool_path  # noqa: E402
import pairing  # noqa: E402

SIDECAR_SOURCES = [ROOT / 'scripts/tunnel-sidecar.swift', ROOT / 'tunnel/Noise.swift',
                   ROOT / 'tunnel/TunnelFrames.swift', ROOT / 'scripts/tunnel-events.swift']
MAC_NAME = 'Mac of Acme'
COMPANY, AGENT = 'Acme', 'Juno'


def sidecar_binary() -> Path:
    """The compiled sidecar, kept in the temporary folder of the system by the hash of its sources."""
    digest = hashlib.sha256(b''.join(path.read_bytes() for path in SIDECAR_SOURCES)).hexdigest()[:16]
    binary = Path(tempfile.gettempdir()) / f'coconuts-scratch-sidecar-{digest}'
    if not binary.is_file():
        subprocess.run(['swiftc', '-O', '-o', str(binary), *map(str, SIDECAR_SOURCES)], check=True)
    return binary


def wait_for_health(url: str, seconds: float = 60) -> None:
    deadline = time.monotonic() + seconds
    while True:
        try:
            with urllib.request.urlopen(url, timeout=2) as answer:
                if answer.status == 200:
                    return
        except OSError:
            pass
        if time.monotonic() > deadline:
            raise RuntimeError(f'{url} did not answer in {seconds} seconds.')
        time.sleep(.2)


class Stack:
    def __init__(self, relay_port: int, web=False, mac=True, data: Path | None = None, sign_in: str | None = None,
                 tunnel='swift', service='worker'):
        self.relay_port = relay_port
        self.relay_url = f'http://127.0.0.1:{relay_port}'
        self.children: list[subprocess.Popen] = []
        self.web, self.mac, self.tunnel, self.service = web, mac, tunnel, service
        # A second run on the port would take the answers of the first for its own.
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(('127.0.0.1', relay_port))
            except OSError:
                raise SystemExit(f'Port {relay_port} is in use. Stop what runs there or give another --relay-port.')
        if web and mac and tool_path() is None:
            subprocess.run(['swift', 'build', '--product', 'CoconutTool'], cwd=ROOT / 'mac', check=True, stdout=sys.stderr)
        self.company = json.loads((ROOT / 'company.example.json').read_text())
        self.company['app_updates']['url'] = self.company['relay']['url'] = self.relay_url
        # People sign in with an account of a GitHub that a test plays, at this address.
        self.sign_in = sign_in
        if sign_in:
            self.company['app_updates']['connector']['sign_in'] = {
                'addresses': 'companies.example', 'github': {'client_id': 'scratch', 'server': sign_in}}
        self.scratch = Scratch(self.company)
        # A folder that a person named stays when this stops. The folder of a scratch run goes.
        self.base = data or self.scratch.base
        self.base.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            if mac:
                self.scratch.start(pictures=True)
            self.start()
        except BaseException:
            self.stop()
            raise

    def build(self):
        import app
        import connect

        folder = self.base / 'worker'
        public = folder / 'public'
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(mode=0o700)
        if self.mac:
            self.scratch.clients()
        self.company['updates']['url'] = self.relay_url
        subprocess.run(['npx', '--no-install', 'expo', 'export', '--platform', 'web', '--output-dir', str(public)],
                       cwd=ROOT / 'app', check=True, stdout=sys.stderr, env=dict(os.environ, CI='1', EXPO_NO_DOTENV='1',
                           EXPO_PUBLIC_COCONUTS_RELAY=self.relay_url, EXPO_PUBLIC_COCONUTS_WEB=self.relay_url,
                           EXPO_PUBLIC_COCONUTS_DIRECT='', EXPO_PUBLIC_COCONUTS_START='1',
                           EXPO_PUBLIC_COCONUTS_SIGNIN=','.join(app.sign_ins(self.company)),
                           EXPO_PUBLIC_COCONUTS_ADDRESSES=app.addresses(self.company)))
        connect.build(public, self.relay_url, self.relay_url, self.company)
        if self.service == 'node':
            config = self.company['app_updates'].get('connector', {})
            connect.bundle(folder / 'host.cjs', self.relay_url, self.relay_url, callbacks=app.callbacks(self.company),
                           sign_in=config.get('sign_in'), host=True)
            return [str(folder / 'host.cjs'), '--public', str(public)]
        if self.service == 'mac':
            config = self.company['app_updates'].get('connector', {})
            connect.bundle(folder / 'host.cjs', self.relay_url, self.relay_url, callbacks=app.callbacks(self.company),
                           sign_in=config.get('sign_in'), host=True)
        app.worker(folder, self.company, {})
        (folder / 'local.js').write_text("""import worker from './worker.js';
export { ConnectorGrant, Company } from './worker.js';
export default {fetch(request, env) {
  const path = new URL(request.url).pathname;
  if (path === '/health' || path.startsWith('/v1/')) return env.RELAY.fetch(request);
  return worker.fetch(request, env);
}};
""")
        config = folder / 'wrangler.toml'
        # A test does in seconds what a person does in minutes, so the limit of requests for one address is higher here.
        config.write_text(config.read_text().replace('"worker.js"', '"local.js"')
                          .replace('limit = 120, period = 60', 'limit = 1200, period = 60'))
        # The key that locks the records of a company. Without the key of the last run, nothing reads them.
        key = self.base / 'key'
        if not key.is_file():
            key.touch(mode=0o600)
            key.write_text(secrets.token_hex(32) + '\n')
        (folder / '.dev.vars').write_text('MCP_KEY=' + key.read_text() + ('GITHUB_CLIENT_SECRET=scratch\n' if self.sign_in else '')
                                          + (f'SCHEDULE_MINUTE_MS={minute}\n' if (minute := os.environ.get('SCRATCH_MINUTE_MS')) else ''))
        return ['--config', str(config), '--config', str(ROOT / 'relay/wrangler.toml'), '--log-level', 'warn']

    def start(self) -> None:
        scratch = self.scratch
        # The Workers keep their Durable Objects inside the folder.
        configs = self.build() if self.web else []
        if self.service == 'node':
            # Node.js alone: no Worker and no relay. The companies are one file in the folder.
            env = dict(os.environ, **({'GITHUB_CLIENT_SECRET': 'scratch'} if self.sign_in else {}))
            if minute := os.environ.get('SCRATCH_MINUTE_MS'):
                env['SCHEDULE_MINUTE_MS'] = minute
            self.spawn([shutil.which('node'), *configs, '--data', str(self.base / 'company'), '--port', str(self.relay_port)],
                       cwd=self.base, log='relay.log', env=env)
            wait_for_health(self.relay_url + '/health')
            return
        self.spawn(['npx', '--no-install', 'wrangler', 'dev', '--local', *configs, '--ip', '127.0.0.1', '--port', str(self.relay_port),
                    '--persist-to', str(self.base / 'relay')], cwd=ROOT / 'relay', log='relay.log',
                   env=dict(os.environ, WRANGLER_SEND_METRICS='false', CI='1'))
        wait_for_health(self.relay_url + '/health')
        if self.service == 'mac':
            return self.own_mac()
        if not self.mac:
            return
        if self.tunnel == 'node':
            app = ROOT / 'app'
            sidecar = [shutil.which('node'), '--import', (app / 'node_modules/tsx/dist/loader.mjs').as_uri(), str(app / 'service/tunnel.ts')]
        else:
            sidecar = [str(sidecar_binary())]
        subprocess.run([*sidecar, 'setup', '--data-dir', str(scratch.data), '--relay', self.relay_url],
                       check=True, env=scratch.environment, capture_output=True)
        self.spawn([*sidecar, 'run', '--data-dir', str(scratch.data), '--backend',
                    f'127.0.0.1:{scratch.tunnel_port}'], cwd=scratch.base, log='sidecar.log', env=scratch.environment)
        # The steps of `coconuts setup company`, as the routes that the command sends (e2e_support.ScratchCase).
        self.room = scratch.company(COMPANY)['room']
        home = str(scratch.home / 'coconuts' / COMPANY.lower())
        self.home = home
        agent = scratch.mac('POST', '/v1/team/bots', {'name': AGENT, 'home': home})['bot']['id']
        scratch.mac('POST', f'/v1/team/rooms/{self.room}/bots', {'bot_id': agent})

    def own_mac(self) -> None:
        """A Mac of a company with the service from the Expo project: the companies under Node.js (app/service/host.ts)
        behind the tunnel of the Mac (app/service/tunnel.ts). No Python and no Swift."""
        app, data = ROOT / 'app', self.base / 'mac'
        tunnel = [shutil.which('node'), '--import', (app / 'node_modules/tsx/dist/loader.mjs').as_uri(), str(app / 'service/tunnel.ts')]
        subprocess.run([*tunnel, 'setup', '--data-dir', str(data), '--relay', self.relay_url], check=True, capture_output=True)
        ports = []
        for _ in range(2):
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0))
                ports.append(probe.getsockname()[1])
        self.service_url = f'http://127.0.0.1:{ports[0]}'
        self.spawn([shutil.which('node'), str(self.base / 'worker/host.cjs'), '--data', str(data / 'company'), '--port', str(ports[0]),
                    '--web', self.relay_url, '--relay', self.relay_url, '--mac', str(data), '--tunnel-port', str(ports[1])],
                   cwd=self.base, log='service.log', env=dict(os.environ))
        wait_for_health(self.service_url + '/health')
        self.spawn([*tunnel, 'run', '--data-dir', str(data), '--backend', f'127.0.0.1:{ports[1]}'], cwd=self.base, log='sidecar.log',
                   env=dict(os.environ))

    def spawn(self, command: list[str], cwd: Path, log: str, env: dict) -> None:
        output = open(self.base / log, 'wb')
        self.children.append(subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=output,
                                              stderr=subprocess.STDOUT, start_new_session=True))

    def setup(self, member: str, web=None) -> dict:
        def make(who):
            return pairing.member_setup(self.scratch.data, MAC_NAME, who, self.room, web=web, invite=bool(web))

        try:
            return make(member)
        except pairing.ServiceError as error:
            known = re.search(r'member ID ([a-f0-9]{64})', str(error))
            if not known:
                raise
            return make(known.group(1))

    def stop(self) -> None:
        for child in self.children:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGTERM)
        for child in self.children:
            try:
                child.wait(10)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
        self.children = []
        self.scratch.stop()


def serve(stack: Stack, port: int) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

        def do_POST(self):
            if not stack.web or 'Origin' in self.headers or self.headers.get('Content-Type') != 'application/json':
                return self.send_error(404)
            body = json.loads(self.rfile.read(min(1024, int(self.headers['Content-Length']))))
            if self.path == '/widget-data' and re.fullmatch('ask:[a-f0-9]{32}', body['key']):
                stack.scratch.tool('widget', 'data', body['key'], '--json', '-', stdin=json.dumps(body['data']))
            elif self.path == '/remove' and body['device'] in {
                    d['id'] for member in stack.scratch.tool_json('member')['members'] for d in member['phones']}:
                stack.scratch.tool('member', 'remove', body['device'])
            else:
                return self.send_error(404)
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            parts = urlsplit(self.path)
            query = {key: values[0] for key, values in parse_qs(parts.query).items()}
            member = query.get('member', 'Ann')
            try:
                if parts.path == '/link':
                    body = pairing.link(stack.setup(member)) + '\n'
                elif parts.path == '/invite':
                    body = stack.setup(member, query['web'])['link']
                elif parts.path == '/save':
                    where = {'key': query['key']} if 'key' in query else {
                        'title': query.get('title', 'Open issues'), 'question': query.get('question', 'Count open issues')}
                    change = {'working': True} if 'working' in query else {
                        'content': {'tiles': [{'kind': query.get('kind', 'stat'), 'label': 'Open', 'value': query['value']}]},
                        'line': 'Across all repositories.', 'usage': {'cost_usd': 0.01}}
                    body = Server(stack.scratch.data, stack.home, member).run('save_widget', {**where, **change})['key']
                elif parts.path == '/add':
                    # A member's MCP server reads the widgets of another member and adds one of them.
                    server = Server(stack.scratch.data, stack.home, member)
                    body = next(w['id'] for w in server.run('bento', {'member': query['from']})['widgets'] if w['id'].startswith('ask:'))
                    server.run('add_widget', {'key': body})
                elif stack.web and parts.path == '/members':
                    body = json.dumps(stack.scratch.tool_json('member'))
                elif parts.path == '/mac':
                    # A route of the operator, as the `coconuts` command sends it: /mac?path=/v1/team/rooms
                    body = json.dumps(stack.scratch.mac('GET', query['path'])) + '\n'
                else:
                    self.send_error(404)
                    return
            except Exception as error:  # noqa: BLE001 - the answer says what failed
                self.send_error(500, str(error)[:200])
                return
            data = body.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.daemon_threads = True
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--relay-port', type=int, default=8797)
    parser.add_argument('--control-port', type=int, default=8798)
    parser.add_argument('--web', action='store_true')
    parser.add_argument('--no-mac', dest='mac', action='store_false', help='with --web: no service and no Swift')
    parser.add_argument('--data', type=Path, help='with --no-mac: keep the companies in this folder')
    parser.add_argument('--sign-in', metavar='ADDRESS', help='with --no-mac: people sign in with GitHub, which a test plays at this address')
    parser.add_argument('--tunnel', choices=['swift', 'node'], default=os.environ.get('SCRATCH_TUNNEL', 'swift'),
                        help='the tunnel of the Mac: the Swift one of an installed Mac, or app/service/tunnel.ts')
    parser.add_argument('--service', choices=['worker', 'node', 'mac'], default=os.environ.get('SCRATCH_SERVICE', 'worker'),
                        help='with --no-mac: the companies in a local Worker, under Node.js alone (app/service/host.ts), or on a Mac '
                             'of the company that runs that service behind its tunnel (mac)')
    args = parser.parse_args()
    if args.mac:
        args.service = 'worker'
    if not args.mac and not args.web:
        parser.error('--no-mac needs --web.')
    if args.data and args.mac:
        parser.error('--data needs --no-mac.')
    if args.sign_in and args.mac:
        parser.error('--sign-in needs --no-mac.')
    if shutil.which('npx') is None or args.mac and args.tunnel == 'swift' and shutil.which('swiftc') is None:
        raise SystemExit('The scratch service needs swiftc (the tunnel sidecar) and npx (the relay): a Mac with Xcode and Node.')
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    stack = Stack(args.relay_port, args.web, args.mac, args.data and args.data.expanduser().resolve(), args.sign_in, args.tunnel, args.service)
    try:
        if not args.mac:
            # The control server speaks to the service of a Mac. Here it runs until the Workers stop.
            print(json.dumps({'relay': stack.relay_url, 'folder': str(stack.base),
                              **({'service': stack.service_url} if args.service == 'mac' else {})}), flush=True)
            raise SystemExit(stack.children[0].wait())
        with serve(stack, args.control_port) as server:
            print(json.dumps({'relay': stack.relay_url, 'control': f'http://127.0.0.1:{args.control_port}',
                              'company': COMPANY, 'folder': str(stack.base)}), flush=True)
            server.serve_forever(poll_interval=.2)
    except KeyboardInterrupt:
        pass
    finally:
        stack.stop()


if __name__ == '__main__':
    main()

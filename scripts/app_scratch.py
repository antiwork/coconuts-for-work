#!/usr/bin/env python3
"""A scratch Coconuts for the Expo app (docs/app.md).

It starts, in one temporary folder and on this machine only, the web app with the server of the companies: the real
relay Worker of `relay/` and the app's Worker with its connector, with `wrangler dev` on 127.0.0.1. With `--service
node` the companies run under Node.js alone (app/service/host.ts), with no Worker. A company starts in the app.
Nothing here reads or writes outside the temporary folder, and nothing reaches a server of a deployment.

With `--data <folder>`, the companies stay in that folder of this computer and are there at the next start
(docs/company.md, "A company on your own computer"). With `--sign-in <address>`, people sign in with GitHub, and a
test plays GitHub at that address (app/journey/signin.test.ts). With `--checkout <address>`, the Worker sells a plan,
and the test plays the store there. With `--telegram <address>`, the Worker has a bot, and the test plays Telegram there.

    python3 scripts/app_scratch.py --web --no-mac          # runs until Ctrl-C

`--web --no-mac` are kept from when a scratch Mac could run too: the Mac service is retired, so they are the only way.
"""
from __future__ import annotations

import argparse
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
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
# The example company, whatever company file this computer has: a scratch company is never the one of a deployment.
os.environ['COCONUTS_COMPANY'] = str(ROOT / 'company.example.json')
sys.path.insert(0, str(ROOT / 'scripts'))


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


# What the Google client of docs/company.md asks for. It is the block of that guide.
GOOGLE = json.loads('{' + re.search(r'"sources": \{ "clients": \{.*?\n\} \} \}', (ROOT / 'docs/company.md').read_text(), re.S)[0] + '}')['sources']['clients']['https://accounts.google.com']


class Stack:
    def __init__(self, relay_port: int, data: Path | None = None, sign_in: str | None = None, service='worker', checkout: str | None = None,
                 telegram: str | None = None):
        self.relay_port = relay_port
        self.relay_url = f'http://127.0.0.1:{relay_port}'
        self.children: list[subprocess.Popen] = []
        self.service = service
        self.telegram = telegram
        # A second run on the port would take the answers of the first for its own.
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(('127.0.0.1', relay_port))
            except OSError:
                raise SystemExit(f'Port {relay_port} is in use. Stop what runs there or give another --relay-port.')
        self.company = json.loads((ROOT / 'company.example.json').read_text())
        self.company['app_updates']['url'] = self.company['relay']['url'] = self.relay_url
        # People sign in with an account of a GitHub that a test plays, at this address.
        self.sign_in = sign_in
        if sign_in:
            self.company['app_updates']['connector']['sign_in'] = {
                'addresses': 'companies.example', 'github': {'client_id': 'scratch', 'server': sign_in}}
            self.company['app_updates']['connector']['github_app'] = {'client_id': 'scratch-app', 'slug': 'coconuts', 'server': sign_in}
            self.company['app_updates']['connector']['sources'] = {'server': sign_in, 'clients': {'https://accounts.google.com': GOOGLE | {'client_id': 'scratch-google'}}}
        # A company on your own computer has no plan (docs/company.md).
        if checkout and service == 'worker':
            self.company |= {'monthly_price_per_user': '$4', 'checkout_url': checkout + '/checkout?product=plan&option=seat'}
        # A real GitHub App, whose callback is this address: SCRATCH_GITHUB_APP is `slug client_id`.
        self.real_apps = {}
        if given := os.environ.get('SCRATCH_GITHUB_APP'):
            slug, client_id = given.split()
            self.company['app_updates']['connector']['github_app'] = {'slug': slug, 'client_id': client_id}
            self.real_apps = {name: os.environ[name].replace('\n', '') for name in ('GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_PRIVATE_KEY')}
        # A real Google client, with the redirect address of this server: SCRATCH_GOOGLE_CLIENT is its ID.
        if client_id := os.environ.get('SCRATCH_GOOGLE_CLIENT'):
            self.company['app_updates']['connector']['sources'] = {'clients': {'https://accounts.google.com': GOOGLE | {'client_id': client_id}}}
            self.real_apps['SOURCE_CLIENT_SECRETS'] = json.dumps({client_id: os.environ['SCRATCH_GOOGLE_SECRET']})
        # A folder that a person named stays when this stops. The folder of a scratch run goes.
        self.scratch = None if data else Path(tempfile.mkdtemp(prefix='coconuts-scratch-'))
        self.base = data or self.scratch
        self.base.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            self.start()
        except BaseException:
            self.stop()
            raise

    def secrets(self) -> dict:
        if self.real_apps:
            return self.real_apps | ({'GITHUB_CLIENT_SECRET': 'scratch'} if self.sign_in else {})
        if not self.sign_in:
            return {}
        key = subprocess.run(['openssl', 'genrsa', '2048'], check=True, capture_output=True, text=True).stdout
        return {'GITHUB_CLIENT_SECRET': 'scratch', 'GITHUB_APP_CLIENT_SECRET': 'scratch', 'SOURCE_CLIENT_SECRETS': '{"scratch-google":"scratch"}', 'GITHUB_APP_PRIVATE_KEY': key.replace('\n', '')}

    def build(self):
        import app
        import connect

        folder = self.base / 'worker'
        public = folder / 'public'
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(mode=0o700)
        self.company['updates']['url'] = self.relay_url
        subprocess.run(['npx', '--no-install', 'expo', 'export', '--platform', 'web', '--output-dir', str(public)],
                       cwd=ROOT / 'app', check=True, stdout=sys.stderr, env=dict(os.environ, CI='1', EXPO_NO_DOTENV='1',
                           EXPO_PUBLIC_COCONUTS_RELAY=self.relay_url, EXPO_PUBLIC_COCONUTS_WEB=self.relay_url,
                           EXPO_PUBLIC_COCONUTS_DIRECT='', EXPO_PUBLIC_COCONUTS_START='1',
                           EXPO_PUBLIC_COCONUTS_SIGNIN=','.join(app.sign_ins(self.company)),
                           EXPO_PUBLIC_COCONUTS_PERSONAL='1' if app.personal(self.company) else '',
                           EXPO_PUBLIC_COCONUTS_ADDRESSES=app.addresses(self.company), EXPO_PUBLIC_COCONUTS_PRICE=app.price(self.company),
                           EXPO_PUBLIC_COCONUTS_FREE=str(self.company.get('free_days', ''))))
        connect.build(public, self.relay_url, self.relay_url, self.company)
        if self.service == 'node':
            config = self.company['app_updates'].get('connector', {})
            connect.bundle(folder / 'host.cjs', self.relay_url, self.relay_url, callbacks=app.callbacks(self.company),
                           sign_in=config.get('sign_in'), github_app=config.get('github_app'),
                           sources=config.get('sources'), host=True)
            return [str(folder / 'host.cjs'), '--public', str(public)]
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
        (folder / '.dev.vars').touch(mode=0o600)
        (folder / '.dev.vars').write_text('MCP_KEY=' + key.read_text() + ''.join(f"{name}='{value}'\n" for name, value in self.secrets().items())
                                          + ('CHECKOUT_TOKEN=scratch\n' if app.price(self.company) else '')
                                          + (f'TELEGRAM_BOT_TOKEN=scratch\nTELEGRAM_API={self.telegram}\n' if self.telegram else '')
                                          + (f'SCHEDULE_MINUTE_MS={minute}\n' if (minute := os.environ.get('SCRATCH_MINUTE_MS')) else '')
                                          + (f'DEMO_PASSWORD_HASH={demo}\n' if (demo := os.environ.get('DEMO_PASSWORD_HASH')) else ''))
        return ['--config', str(config), '--config', str(ROOT / 'relay/wrangler.toml'), '--log-level', 'warn']

    def start(self) -> None:
        # The Workers keep their Durable Objects inside the folder.
        configs = self.build()
        if self.service == 'node':
            # Node.js alone: no Worker and no relay. The companies are one file in the folder.
            env = dict(os.environ, **self.secrets())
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

    def spawn(self, command: list[str], cwd: Path, log: str, env: dict) -> None:
        output = open(self.base / log, 'wb')
        self.children.append(subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=output,
                                              stderr=subprocess.STDOUT, start_new_session=True))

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
        if self.scratch:
            shutil.rmtree(self.scratch, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--relay-port', type=int, default=8797)
    parser.add_argument('--web', action='store_true', help='the web app with the server of the companies (the only way)')
    parser.add_argument('--no-mac', dest='mac', action='store_false', help='no Mac service (the only way)')
    parser.add_argument('--data', type=Path, help='keep the companies in this folder')
    parser.add_argument('--sign-in', metavar='ADDRESS', help='people sign in with GitHub, which a test plays at this address')
    parser.add_argument('--checkout', metavar='ADDRESS', help='the Worker sells a plan, and a test plays the store at this address')
    parser.add_argument('--telegram', metavar='ADDRESS', help='the Worker sends pictures to chats, and a test plays Telegram at this address')
    parser.add_argument('--service', choices=['worker', 'node'], default=os.environ.get('SCRATCH_SERVICE', 'worker'),
                        help='the companies in a local Worker, or under Node.js alone (app/service/host.ts)')
    args = parser.parse_args()
    if args.mac or not args.web:
        parser.error('The Mac service is retired: run with --web --no-mac.')
    if shutil.which('npx') is None:
        raise SystemExit('The scratch company needs npx (the Workers and the build of the app): install Node.js.')
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    stack = Stack(args.relay_port, args.data and args.data.expanduser().resolve(), args.sign_in, args.service, args.checkout, args.telegram)
    try:
        print(json.dumps({'relay': stack.relay_url, 'folder': str(stack.base)}), flush=True)
        raise SystemExit(stack.children[0].wait())
    except KeyboardInterrupt:
        pass
    finally:
        stack.stop()


if __name__ == '__main__':
    main()

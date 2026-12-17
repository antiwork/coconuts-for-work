#!/usr/bin/env python3
"""A scratch Coconuts for the Expo app (docs/app.md).

It starts, in one temporary folder and on this machine only:

- the real service, with the phones on and no runner (scripts/tests/e2e_support.py), and the company Acme with its
  agent Juno and its starter pages;
- the real relay Worker of `relay/`, with `wrangler dev`, on 127.0.0.1;
- the real tunnel sidecar of the Mac (scripts/tunnel-sidecar.swift), registered with that relay;
- a small control server, which gives a pairing link of a member and answers a pairing code of the phone, and
  stands in for GitHub with three repositories of acme, the owner of the repository of the company.

So the app pairs through the same relay code, the same Noise handshake and the same service as a person's phone
does. Nothing here reads or writes outside the temporary folder, and nothing reaches a relay of a deployment.

    python3 scripts/app_scratch.py                 # runs until Ctrl-C
    curl 'http://127.0.0.1:8798/link?member=Ann'   # a pairing link, as `coconuts member invite` gives
    curl 'http://127.0.0.1:8798/code?code=<code>&member=Ann'   # as `coconuts member pair <code> Ann`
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
import signal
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

from e2e_support import Scratch  # noqa: E402
import pairing  # noqa: E402

SIDECAR_SOURCES = [ROOT / 'scripts/tunnel-sidecar.swift', ROOT / 'tunnel/Noise.swift',
                   ROOT / 'tunnel/TunnelFrames.swift', ROOT / 'scripts/tunnel-events.swift']
MAC_NAME = 'Mac of Acme'
COMPANY, AGENT = 'Acme', 'Juno'
# The repositories of the owner of the company on GitHub, as GitHub answers them, the most recently pushed first.
REPOS = [{'full_name': 'acme/shop', 'private': True, 'archived': False, 'pushed_at': '2026-12-15T10:00:00Z'},
         {'full_name': 'acme/site', 'private': False, 'archived': False, 'pushed_at': '2026-12-14T10:00:00Z'},
         {'full_name': 'acme/books', 'private': True, 'archived': False, 'pushed_at': '2026-12-01T10:00:00Z'}]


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
    def __init__(self, relay_port: int):
        self.relay_port = relay_port
        self.relay_url = f'http://127.0.0.1:{relay_port}'
        self.children: list[subprocess.Popen] = []
        self.scratch = Scratch().start()
        try:
            self.start()
        except BaseException:
            self.stop()
            raise

    def start(self) -> None:
        scratch = self.scratch
        # The relay keeps its Durable Objects inside the scratch folder.
        self.spawn(['npx', 'wrangler', 'dev', '--ip', '127.0.0.1', '--port', str(self.relay_port),
                    '--persist-to', str(scratch.base / 'relay')], cwd=ROOT / 'relay', log='relay.log',
                   env=dict(os.environ, WRANGLER_SEND_METRICS='false', CI='1'))
        wait_for_health(self.relay_url + '/health')
        binary = sidecar_binary()
        subprocess.run([str(binary), 'setup', '--data-dir', str(scratch.data), '--relay', self.relay_url],
                       check=True, env=scratch.environment, capture_output=True)
        self.spawn([str(binary), 'run', '--data-dir', str(scratch.data), '--backend',
                    f'127.0.0.1:{scratch.tunnel_port}'], cwd=scratch.base, log='sidecar.log', env=scratch.environment)
        # The steps of `coconuts setup company`, as the routes that the command sends (e2e_support.ScratchCase).
        self.room = scratch.company(COMPANY)['room']
        home = str(scratch.home / 'coconuts' / COMPANY.lower())
        agent = scratch.mac('POST', '/v1/team/bots', {'name': AGENT, 'home': home})['bot']['id']
        scratch.mac('POST', f'/v1/team/rooms/{self.room}/bots', {'bot_id': agent})
        scratch.mac('PATCH', f'/v1/team/bots/{agent}', {'chat': True})
        # The company works in acme/site (`coconuts github use`), so a new chat may start in a repository of acme,
        # which the control server lists as GitHub would (REPOS).
        Path(home).mkdir(parents=True, exist_ok=True)
        (Path(home) / 'github.json').write_text(json.dumps({'repository': REPOS[1]['full_name']}))

    def spawn(self, command: list[str], cwd: Path, log: str, env: dict) -> None:
        output = open(self.scratch.base / log, 'wb')
        self.children.append(subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=output,
                                              stderr=subprocess.STDOUT, start_new_session=True))

    def setup(self, member: str) -> dict:
        """A version 2 setup for the phone of a member: what scripts/pairing.py makes on a Mac, with a made-up name
        of the Mac in place of the name of this one."""
        scratch = self.scratch
        route = json.loads((scratch.data / 'tunnel/route.json').read_text())
        def ask(who: str) -> subprocess.CompletedProcess:
            return subprocess.run([sys.executable, '-m', 'coconut', '--data-dir', str(scratch.data), '--pair',
                                   '--tunnel', '--member', who, '--team', self.room], cwd=ROOT / 'backend',
                                  env=scratch.environment, capture_output=True, text=True)
        result = ask(member)
        # One more phone of a member that has one: the service wants the ID of the member in place of the name.
        known = re.search(r'member ID ([^\s.]+)', result.stderr)
        if result.returncode and known:
            result = ask(known.group(1))
        if result.returncode:
            raise RuntimeError(f'No pairing for {member}: {(result.stderr.strip() or result.stdout.strip())[-160:]}')
        secret, expires = result.stdout.split()
        ticket_hash, psk = pairing.tunnel_ticket(secret)
        tickets = scratch.data / 'tunnel/tickets'
        tickets.mkdir(mode=0o700, exist_ok=True)
        path = tickets / f'{ticket_hash}.json'
        path.write_text(json.dumps({'psk': psk, 'expires': int(expires)}))
        path.chmod(0o600)
        return pairing.validate(dict(version=2, relay=route['relay'], route=route['route'], mac_key=route['mac_key'],
                                     secret=secret, expires=int(expires), name=MAC_NAME))

    def answer_code(self, code: str, member: str) -> None:
        """Seal a setup into the box of a pairing code of the phone, as `coconuts member pair <code> <name>` does.
        The seal is the TypeScript of the app (scripts/app_seal_box.mts): the command of the Mac is not built here."""
        subprocess.run([*(['bun'] if shutil.which('bun') else ['npx', '--yes', 'tsx']), str(Path(__file__).with_name('app_seal_box.mts')),
                        self.relay_url, code], input=json.dumps(self.setup(member)), text=True, check=True, timeout=30)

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

        def do_GET(self):
            parts = urlsplit(self.path)
            query = {key: values[0] for key, values in parse_qs(parts.query).items()}
            member = query.get('member', 'Ann')
            try:
                if parts.path == '/link':
                    body = pairing.link(stack.setup(member)) + '\n'
                elif parts.path == '/code':
                    stack.answer_code(query['code'], member)
                    body = 'sent\n'
                elif parts.path.startswith(('/github/user/repos', '/github/orgs/acme/repos')):
                    # GitHub for the service (COCONUT_GITHUB_API): the repositories that the sign-in of the Mac reaches,
                    # or with no sign-in those of the owner of the company.
                    body = json.dumps(REPOS)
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
    args = parser.parse_args()
    if shutil.which('swiftc') is None or shutil.which('npx') is None:
        raise SystemExit('The scratch service needs swiftc (the tunnel sidecar) and npx (the relay): a Mac with Xcode and Node.')
    # Set before the service starts, so that it asks the control server, never GitHub, for the repositories.
    os.environ['COCONUT_GITHUB_API'] = f'http://127.0.0.1:{args.control_port}/github'
    stack = Stack(args.relay_port)
    server = serve(stack, args.control_port)
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    print(json.dumps({'relay': stack.relay_url, 'control': f'http://127.0.0.1:{args.control_port}',
                      'company': COMPANY, 'folder': str(stack.scratch.base)}), flush=True)
    try:
        server.serve_forever(poll_interval=.2)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        stack.stop()


if __name__ == '__main__':
    main()

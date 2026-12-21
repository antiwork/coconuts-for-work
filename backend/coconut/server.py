"""Versioned HTTP API with bearer authentication, on loopback only.

The main listener serves the tools on this Mac. The tunnel listener is for the tunnel sidecar
(scripts/tunnel-sidecar.swift), which carries the phone's requests from the relay. The sidecar sets X-Coconut-Peer to
the static key of the phone at the other end of each Noise session. Only that listener reads the header.
"""
from __future__ import annotations

import argparse
from contextlib import suppress
import faulthandler
import gzip
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import os
from pathlib import Path
import re
import secrets
import signal
import tempfile
import socket
import socketserver
import sys
import threading
import time
from urllib.parse import parse_qs, urlsplit

from . import company
from .service_base import ServiceError
from .sessions import TIMEOUT
from .widgets import Picture

PEER_KEY = re.compile(r'[0-9a-f]{64}')
SESSION_ROUTES = {'/v1/sessions/record_usage': 'agent_record_usage',
                  '/v1/sessions/next': 'next_question', '/v1/sessions/display': 'save_display',
                  '/v1/sessions/answer': 'answer_question', '/v1/sessions/bento': 'agent_bento',
                  '/v1/sessions/set_data': 'set_data', '/v1/sessions/webhook': 'webhook',
                  '/v1/sessions/company_settings': 'agent_company_settings',
                  '/v1/sessions/member': 'agent_member', '/v1/sessions/spend': 'agent_spend'}
TEAM_ROUTES = '/v1/team/'


# A path segment with a digit and at least 8 characters is an ID. The log keeps the route, not private IDs.
PATH_ID = re.compile(r'/(?=[^/]*[0-9])[^/]{8,}')


def request_timing(method, target, status, seconds):
    """Log how long the service took to answer one request from the phone, as `coconut.request_timing`.

    A long poll (`wait` in the query) waits for new events on purpose, so its line also gives the wait.
    The line names the route without IDs or query values.
    """
    url = urlsplit(target)
    record = dict(method=method, route=PATH_ID.sub('/:id', url.path), status=status, ms=round(seconds * 1000, 1))
    wait = parse_qs(url.query).get('wait')
    if wait:
        try:
            record['wait_s'] = float(wait[0])
        except ValueError:
            pass
    logging.getLogger(__name__).warning('coconut.request_timing %s', json.dumps(record))


class APIServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    # Only TunnelServer reads X-Coconut-Peer.
    tunnel = False

    def __init__(self, address, service):
        if ':' in address[0]:
            self.address_family = socket.AF_INET6
        super().__init__(address, Handler)
        self.service = service
        self.token = secrets.token_urlsafe(32)
        self.checked = 0.0

    def publish(self):
        folder = self.service.root / 'gateway'
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(folder, 0o700)
        with tempfile.NamedTemporaryFile('w', dir=folder, prefix='.bridge-', delete=False) as handle:
            json.dump({'url': f'http://127.0.0.1:{self.server_address[1]}', 'token': self.token}, handle)
        os.replace(handle.name, folder / 'bridge.json')

    def service_actions(self):
        if self.tunnel or time.monotonic() - self.checked < 1:
            return
        self.checked = time.monotonic()
        service = self.service
        try:
            service._expire_questions(time.time() - TIMEOUT)
            request, drained = service.root / 'drain-request', service.root / 'drained'
            until = float(request.read_text()) if request.is_file() else 0
            with service.questions:
                service._draining = time.time() < until
                if service._draining:
                    service.questions.notify_all()
                    claimed = service.db.execute('SELECT 1 FROM questions WHERE answer IS NULL AND started_at IS NOT NULL')
                    if not claimed.fetchone() and not drained.exists():
                        drained.write_text('1')
                elif until:
                    request.unlink(missing_ok=True)
                    drained.unlink(missing_ok=True)
        except Exception:
            logging.getLogger(__name__).exception('Could not check for unfinished requests or updates.')

    def server_bind(self):
        # HTTPServer.server_bind sets server_name with socket.getfqdn, a reverse name lookup. On a CI Mac that lookup
        # of 127.0.0.1 blocked the start for more than 30 seconds. Each listener is on loopback, and nothing reads
        # server_name, so the bound host is enough.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]

    def process_request_thread(self, request, client_address):
        request.settimeout(35)
        super().process_request_thread(request, client_address)


class TunnelServer(APIServer):
    """The plain HTTP listener on loopback for the tunnel sidecar."""
    tunnel = True

    def __init__(self, port: int, service):
        super().__init__(('127.0.0.1', port), service)

def accepts_gzip(header):
    """Return True when Accept-Encoding names gzip with a quality above zero (RFC 9110, section 12.5.3)."""
    for item in header.split(','):
        name, *parameters = (part.strip() for part in item.split(';'))
        if name.lower() != 'gzip':
            continue
        quality = next((value[2:] for value in parameters if value.lower().startswith('q=')), '1')
        try:
            return float(quality) > 0
        except ValueError:
            return False
    return False


class Handler(BaseHTTPRequestHandler):
    server_version = 'Coconuts/1'
    # A client can keep one connection open for many requests.
    # Every response sets Content-Length, so the client can find the end of each response.
    protocol_version = 'HTTP/1.1'

    def log_message(self, format, *args):
        # Paths can contain private IDs. Keep the default access log quiet.
        pass

    def do_GET(self):
        self._handle('GET')

    def do_POST(self):
        self._handle('POST')

    def do_PATCH(self):
        self._handle('PATCH')

    def do_PUT(self):
        self._handle('PUT')

    def do_DELETE(self):
        self._handle('DELETE')

    def _json(self, status, value, close=False):
        self._send(status, json.dumps(value, separators=(',', ':')).encode(), 'application/json; charset=utf-8', close)

    def _send(self, status, content, content_type, close=False):
        # A large state response compresses about 5 times. URLSession asks for gzip.
        compressed = len(content) > 1024 and accepts_gzip(self.headers.get('Accept-Encoding', ''))
        if compressed:
            content = gzip.compress(content, compresslevel=5)
        self.status = status
        self.send_response(status)
        if close:
            # send_header also marks this connection to close after the response.
            self.send_header('Connection', 'close')
        self.send_header('Content-Type', content_type)
        if compressed:
            self.send_header('Content-Encoding', 'gzip')
        self.send_header('Vary', 'Accept-Encoding')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(content)

    def _bytes(self, content, filename, content_type, fallback):
        """Send the bytes of a file as an attachment. The name in the header keeps only safe ASCII characters."""
        self.status = 200
        safe_filename = ''.join(c for c in filename if c.isascii() and c.isalnum() or c in '._- ')[:160] or fallback
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Disposition', f'attachment; filename="{safe_filename}"')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(content)

    def _body(self, limit=6 * 1024 * 1024):
        if self.headers.get('Transfer-Encoding'):
            raise ServiceError(400, 'Use Content-Length for request bodies.')
        try:
            size = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            raise ServiceError(400, 'The request size is invalid.')
        if size < 0 or size > limit:
            raise ServiceError(413, 'The request is too large.')
        if size and self.headers.get_content_type() != 'application/json':
            raise ServiceError(415, 'Send the request as application/json.')
        try:
            value = json.loads(self.rfile.read(size)) if size else {}
        except (ValueError, RecursionError):
            raise ServiceError(400, 'The request does not contain valid JSON.')
        if not isinstance(value, dict):
            raise ServiceError(400, 'Send a JSON object.')
        return value

    def _team(self, service, method, url):
        """The routes of the spaces for a tool of this Mac. The caller checked the token of the bridge file. See team.py.

        A tool of this Mac sends no `Idempotency-Key`, and its request runs each time. A GET has no body, so its data is
        the query, with the last value of each name."""
        data = ({name: values[-1] for name, values in parse_qs(url.query).items()} if method == 'GET'
                else self._body())
        answer = service.team_request(method, url.path, data)
        if isinstance(answer, Picture):
            self._bytes(answer.content, answer.name, answer.type, 'widget.png')
        else:
            self._json(200, answer)

    def _service_routes(self, service, method, url):
        if self.server.tunnel:
            if method == 'POST' and url.path == '/v1/widget-data' and 'X-Coconut-Peer' not in self.headers:
                auth = re.fullmatch('Webhook ([a-f0-9]{64})', self.headers.get('Authorization', ''))
                if not auth:
                    raise ServiceError(401, 'Use the address of the widget.')
                self._json(200, service.post_data(auth[1], self._body(16384)))
                return
            self._team_phone(service, method, url)
            return
        session = method == 'POST' and SESSION_ROUTES.get(url.path)
        parts = url.path.strip('/').split('/')
        usage = method == 'POST' and len(parts) == 4 and parts[:2] == ['v1', 'agents'] and parts[3] == 'usage'
        read = method == 'GET' and parts == ['v1', 'agents', 'usage']
        spend = method == 'GET' and parts == ['v1', 'agents', 'spend']
        if not session and not usage and not read and not spend and not url.path.startswith(TEAM_ROUTES):
            service.refuse()
        if not hmac.compare_digest(self.headers.get('Authorization', '').encode(), ('Bearer ' + self.server.token).encode()):
            raise ServiceError(401, 'Use the token in <data>/gateway/bridge.json.')
        if session:
            try:
                result = getattr(service, session)(self._body())
            except (TypeError, ValueError, OverflowError):
                raise ServiceError(400, 'Give valid arguments for this request.') from None
            self._json(200, result)
        elif usage:
            self._json(200, service.record_outside_run(parts[2], self._body()))
        elif read:
            # A turn that answers a member reads it too: each member of a space of this Mac may see its spend.
            self._json(200, service.usage_summary(parse_qs(url.query).get('days', [None])[-1]))
        elif spend:
            query = parse_qs(url.query)
            self._json(200, service.spend_report(query.get('range', [None])[-1], query.get('tz', [None])[-1]))
        else:
            self._team(service, method, url)

    def _team_phone(self, service, method, url):
        """The routes of the phone of a member with the setting `team-phones` (team_phones.py):
        the pairing with a code of the operator, then each route with the token of the device and the same phone key."""
        peer = self.headers.get('X-Coconut-Peer', '')
        if not PEER_KEY.fullmatch(peer):
            raise ServiceError(401, 'Pair this phone with the Mac to continue.')
        if method == 'POST' and url.path == '/v1/pair':
            self._json(200, service.phone_pair(self._body(), peer))
            return
        authorization = self.headers.get('Authorization', '')
        if not authorization.startswith('Bearer '):
            raise ServiceError(401, 'Pair this phone with the Mac to continue.')
        place = service.phone_member(authorization[7:], peer)
        data = ({name: values[-1] for name, values in parse_qs(url.query).items()} if method == 'GET'
                else self._body())
        answer = service.phone_request(method, url.path, data, place, self.headers.get('Idempotency-Key', ''))
        if isinstance(answer, Picture):
            self._bytes(answer.content, answer.name, answer.type, 'widget.png')
        else:
            self._json(200, answer)

    def _handle(self, method):
        """Serve one request. Log the time of each request from the phone (see request_timing)."""
        started = time.perf_counter()
        # One connection carries many requests. Each request starts without the status of the one before.
        self.status = None
        try:
            self._serve(method)
        finally:
            if self.server.tunnel:
                request_timing(method, self.path, self.status, time.perf_counter() - started)

    def _serve(self, method):
        self.connection.settimeout(35)
        try:
            url = urlsplit(self.path)
            service = self.server.service
            if method == 'GET' and (self.headers.get('Transfer-Encoding') or self.headers.get('Content-Length', '0') != '0'):
                # GET routes never read a body. Unread bytes would corrupt the next request on this connection.
                raise ServiceError(400, 'Send GET requests without a body.')
            if method == 'GET' and url.path == '/health':
                self._json(200, {'ok': True, 'api_version': 1})
                return
            self._service_routes(service, method, url)
        except ServiceError as error:
            # An error can come before the request body was read. Unread body bytes would corrupt the next request.
            self._json(error.status, {'error': str(error), **getattr(error, 'details', {})}, close=True)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except Exception:
            self._json(500, {'error': 'The Mac could not finish this request. Try again with the same request key.'}, close=True)


def write_process_record(service):
    for name in ('drain-request', 'drained'):
        (service.root / name).unlink(missing_ok=True)
    (service.root / 'process.json').write_text(json.dumps({
        'pid': os.getpid(), 'data_dir': str(service.root),
        'project': str(Path(__file__).resolve().parents[2]),
        'drain': True,
        # An older Mac app and tool read `mode` (service.py). `phones` is the setting that this process serves
        # (team_phones.py), which `coconuts settings phones` checks.
        'mode': 'team', 'phones': service.team_phones,
    }))


def main(argv=None):
    parser = argparse.ArgumentParser(description='Run Coconuts on this Mac.')
    parser.add_argument('--data-dir', type=Path, required=True)
    parser.add_argument('--port', type=int, default=8960, help='The port of the main listener on 127.0.0.1.')
    # The service of the spaces (service.py) is the one service. An installed Mac and an older app still give
    # --team-only, COCONUT_MODE=team and --provider: they change nothing.
    parser.add_argument('--provider', choices=('fixture', 'hermes', 'agent-sdk', 'mote'), default='fixture',
                        help='It has no effect. An older app gives it.')
    parser.add_argument('--team-only', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--tunnel-port', type=int, default=0,
                        help='Also listen with plain HTTP on 127.0.0.1 at this port for the tunnel sidecar. 0 turns it off.')
    parser.add_argument('--pair', action='store_true')
    parser.add_argument('--tunnel', action='store_true',
                        help='With --pair: print the secret for a version 2 pairing link and its expiry in Unix seconds.')
    parser.add_argument('--member', help='With --pair --tunnel and the phones on: the name of the member '
                                         'whose phone pairs.')
    parser.add_argument('--team', help='With --member: the room ID or the name of the company. Needed only when this '
                                       'Mac has more than one active company.')
    parser.add_argument('--of', help='With --member and a new name: the member ID of a member of the company with a Mac. '
                                     'The phone is that person in the list of the company, in place of a second member.')
    args = parser.parse_args(sys.argv[1:] if argv is None else argv)
    # The setting is read here only. Without it, the service pairs no phone and opens no tunnel listener.
    from .team_phones import phones_on
    phones = phones_on(args.data_dir)
    # Each check comes before a secret is made.
    if (args.member is not None or args.team is not None or args.of) and not phones:
        parser.error('--member and --team work only with the phones of this Mac on: coconuts settings phones on.')
    if args.pair and not phones:
        parser.error('The phones of this Mac are off, so it pairs no phone. Run coconuts settings phones on.')
    if args.pair or args.member is not None or args.team is not None:
        if not (args.pair and args.tunnel and args.member):
            parser.error('Give --pair --tunnel --member <name>: a member pairs only a phone, through the tunnel.')
        from .team_phones import phone_pairing
        try:
            codes, note = phone_pairing(args.data_dir, args.member, args.team, of=args.of)
            if note:
                print(note, file=sys.stderr)
            print(*codes[0])
        except ServiceError as error:
            parser.error(str(error))
        return
    try:
        from .service import Service
        service = Service(args.data_dir, phones=phones)
    except ServiceError as error:
        parser.error(str(error))
    server = tunnel = relay = None
    from .team_phone_relay import RelaySidecar, stop_left
    stop_left(service.root)
    try:
        # The phone reaches this Mac only through the tunnel sidecar, so no listener accepts connections from the network.
        server = APIServer(('127.0.0.1', args.port), service)
        if args.tunnel_port and phones:
            tunnel = TunnelServer(args.tunnel_port, service)
    except OSError as error:
        if server:
            server.server_close()
        service.close()
        parser.error(f'The service could not listen: {error}')
    server.publish()
    write_process_record(service)
    service.start()
    # Later errors can be recoverable. Status must not report them as startup failures.
    with suppress(OSError):
        (service.root / 'logs/error.log.start').unlink(missing_ok=True)
    print(f'Coconuts is listening on 127.0.0.1:{args.port}.', flush=True)
    # Which company this service belongs to, and so where it makes a new company and sends a notification.
    print(company.describe(service.root), flush=True)
    if tunnel:
        threading.Thread(target=tunnel.serve_forever, kwargs={'poll_interval': .2}, name='tunnel-listener',
                         daemon=True).start()
        relay = RelaySidecar(service.root, args.tunnel_port)
        reason = relay.start()
        print(reason or f'The phones of the members connect through the relay sidecar of this service to '
                        f'127.0.0.1:{args.tunnel_port}.', flush=True)
    elif args.tunnel_port:
        print('The phones of this Mac are off, so it opens no tunnel listener.', flush=True)

    def stop(signum, frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    if hasattr(signal, 'SIGUSR1'):
        # Local diagnostics show thread stacks without stopping active work.
        faulthandler.register(signal.SIGUSR1, all_threads=True)
    try:
        server.serve_forever(poll_interval=.2)
    except KeyboardInterrupt:
        pass
    finally:
        if relay:
            relay.close()
        if tunnel:
            tunnel.shutdown()
            tunnel.server_close()
        server.server_close()
        service.close()


if __name__ == '__main__':
    main()

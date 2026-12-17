from __future__ import annotations

import hashlib
import heapq
import json
import logging
import re
import threading
import time
from urllib.parse import quote
from uuid import NAMESPACE_URL, uuid5

from .pairing import device_for_token
from .push_relay import RelayTransport, agent_text, body_text, validate_route
from .service_base import ServiceError
from .team_store import ACTIVE

SCHEMA = '''
CREATE TABLE IF NOT EXISTS push_devices (
    device_id TEXT PRIMARY KEY, token TEXT NOT NULL, environment TEXT NOT NULL,
    enabled INTEGER NOT NULL, updated REAL NOT NULL, UNIQUE(token, environment));
CREATE TABLE IF NOT EXISTS push_routes (device_id TEXT PRIMARY KEY, data TEXT NOT NULL);
'''
SETTLE = 2
TRIES = 5
LIFETIME = 86400


class Place(tuple):
    """The space and the member of a device (TeamPhones.phone_member), with the device ID in `device`."""
    device = ''


class TeamPhonePush:
    """The notifications of TeamPhones. Service has this class before TeamPhones."""

    def _init_team_phones(self, phones: bool) -> None:
        super()._init_team_phones(phones)
        if not phones:
            return
        self.db.executescript(SCHEMA)
        self._push_relay = RelayTransport(self.root)
        self._push_due: list[tuple] = []
        self._push_number = 0
        self._push_wake = threading.Condition()
        threading.Thread(target=self._push_run, name='coconut-phone-push', daemon=True).start()

    def phone_member(self, token: str, peer: str) -> tuple[str, str]:
        place = Place(super().phone_member(token, peer))
        with self.lock:
            place.device = device_for_token(self.db, token, peer)
        return place

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = '') -> dict:
        if (method, path) == ('GET', '/v1/push/config'):
            # `device_id` is the ID that each sealed payload names (`coconut.device_id`): the Expo app checks it when it
            # opens a notification, and a phone that paired before it kept the ID learns it here.
            return {**self._push_relay.configuration(), 'fcm': True,
                    'device_id': place.device}
        if (method, path) == ('PUT', '/v1/device/push'):
            return self._phone_replay(place[1], repeat, method, path, data,
                                      lambda: self._push_register(place.device, data))
        if (method, path) == ('GET', '/v1/device/push'):
            with self.lock:
                row = self.db.execute('SELECT enabled FROM push_devices WHERE device_id=?', (place.device,)).fetchone()
                return {'registered': bool(row and row[0]), 'configured': self._push_configured()}
        if (method, path) == ('DELETE', '/v1/device/push'):
            with self.transaction():
                self.db.execute('DELETE FROM push_devices WHERE device_id=?', (place.device,))
                self.db.execute('DELETE FROM push_routes WHERE device_id=?', (place.device,))
                if self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='push_schedules'").fetchone():
                    self.db.execute('DELETE FROM push_schedules WHERE device_id=?', (place.device,))
            self._push_drop(place.device)
            return {'registered': False, 'configured': self._push_configured()}
        return super().phone_request(method, path, data, place, repeat)

    def _notify_session(self, company, member, ident, request):
        if self.team_phones and self._push_configured():
            self._push_later(SETTLE, company, member, ident, request, None, 0)

    def _push_register(self, device: str, data: dict) -> dict:
        token, environment, enabled = data.get('token'), data.get('environment'), data.get('enabled')
        route = data.get('relay')
        if environment == 'fcm':
            # FCM tokens are opaque and case sensitive. Only the relay can deliver to them.
            if (not isinstance(token, str) or not re.fullmatch(r'[!-~]{32,4096}', token)
                    or route is None or type(enabled) is not bool):
                raise ServiceError(400, 'Supply an FCM token, route and notification preference.')
        else:
            if (not isinstance(token, str) or not re.fullmatch(r'[0-9a-fA-F]{32,512}', token)
                    or len(token) % 2 or environment not in ('development', 'production') or type(enabled) is not bool):
                raise ServiceError(400, 'Supply an APNs token, environment, and notification preference.')
            token = token.lower()
        with self.transaction():
            if route is not None:
                if not validate_route(route) or not self._push_relay.configured:
                    phone = 'phone' if environment == 'fcm' else 'iPhone'
                    raise ServiceError(400, f'Register this {phone} with Coconuts notifications first.')
                self.db.execute('INSERT INTO push_routes VALUES (?,?) ON CONFLICT(device_id) DO UPDATE SET '
                                'data=excluded.data', (device, json.dumps(route)))
            elif self.db.execute('SELECT 1 FROM push_routes WHERE device_id=?', (device,)).fetchone():
                raise ServiceError(409, 'This iPhone uses encrypted notifications. Refresh its registration.')
            self.db.execute('DELETE FROM push_devices WHERE token=? AND environment=? AND device_id<>?',
                            (token, environment, device))
            self.db.execute('''INSERT INTO push_devices (device_id,token,environment,enabled,updated) VALUES
                (?,?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET token=excluded.token,environment=excluded.environment,
                enabled=excluded.enabled,updated=excluded.updated''', (device, token, environment, int(enabled),
                                                                        time.time()))
        if not enabled:
            self._push_drop(device)
        if route is None:
            logging.getLogger(__name__).warning('Coconuts has no path to the phone %s (%s). Its notifications stop here.',
                                                device[:8], environment)
        return {'registered': True, 'configured': self._push_configured()}

    def _push_configured(self) -> bool:
        return self._push_relay.configured

    def _push_drop(self, device: str) -> None:
        """Drop the waiting notifications of a phone whose notifications are off (PushDelivery.unregister_jobs), so a
        later registration gets none of them."""
        with self._push_wake:
            self._push_due = [item for item in self._push_due if item[6] != device]
            heapq.heapify(self._push_due)

    def _push_later(self, delay, *item) -> None:
        with self._push_wake:
            self._push_number += 1
            heapq.heappush(self._push_due, (time.time() + delay, self._push_number, *item))
            self._push_wake.notify()

    def _push_run(self) -> None:
        # The due times are of the wall clock, as the openings of the work hours, and a wait is at most 1 second: after
        # a sleep of the Mac, an item that became due goes within that second.
        while not self.stopping.is_set():
            with self._push_wake:
                wait = self._push_due[0][0] - time.time() if self._push_due else 1
                if wait > 0:
                    self._push_wake.wait(min(wait, 1))
                    continue
                item = heapq.heappop(self._push_due)[2:]
            try:
                self._push_send(*item)
            except Exception as error:
                # A failed notification never stops the service, and the log names no text.
                logging.getLogger(__name__).warning('Coconuts could not notify a phone: %s', type(error).__name__)

    def _push_send(self, company, member, ident, request, device, tries, kept=None):
        if self.stopping.is_set() or not self._push_configured():
            return
        with self.lock:
            found = self.team_store.room(company)
            if not found or found['state'] != ACTIVE:
                return
            latest = self.db.execute('''SELECT id, answer FROM questions WHERE company=? AND session=?
                ORDER BY rowid DESC LIMIT 1''', (company, ident)).fetchone()
            if not latest or latest[0] != request or ident not in self.bento_of(company, member):
                return
            item = self._session(company, ident)
            alert = {'title': item['title'], 'subtitle': found['name'], 'body': body_text(agent_text(latest[1]))}
            devices = self.db.execute('''SELECT p.device_id, p.updated, r.data
                FROM push_devices p JOIN devices d ON d.id=p.device_id JOIN push_routes r ON r.device_id=p.device_id
                WHERE d.member=? AND p.enabled=1 AND p.device_id IS COALESCE(?, p.device_id)''',
                                      (member, device)).fetchall()
        for device_id, updated, route in devices:
            notification = str(uuid5(NAMESPACE_URL, f'{device_id}:session:{company}:{request}'))
            collapse = hashlib.sha256(f'{company}:{ident}'.encode()).hexdigest()
            route = json.loads(route)
            sent = kept
            if sent is None:
                payload = {'aps': {'alert': alert, 'sound': 'default', 'thread-id': collapse},
                           'coconut': {'version': 1, 'device_id': device_id, 'kind': 'session', 'session': ident},
                           'navigate': '/session/' + quote(ident, safe='') + '?from=push&device=' + quote(device_id, safe='')}
                sent = {'payload': payload, 'expires': time.time() + LIFETIME}
            if 'envelope' not in sent:
                try:
                    sent = {'envelope': self._push_relay.seal(route['public_key'], sent['payload'], notification,
                                                              sent['expires']), 'expires': sent['expires']}
                except Exception:
                    # The helper failed for this phone only: try it again later, and go on with the others.
                    if tries + 1 < TRIES:
                        self._push_later(30 * 2 ** tries, company, member, ident, request, device_id, tries + 1)
                    continue
            status, reason = self._push_relay.send(route, sent['envelope'], notification, collapse, sent['expires'])
            if status == 410 or (status == 400 and reason in ('BadDeviceToken', 'DeviceTokenNotForTopic')) or status == 401:
                # The provider or relay no longer knows the phone. A registration that changed meanwhile stays.
                with self.transaction():
                    if self.db.execute('DELETE FROM push_devices WHERE device_id=? AND updated=?',
                                       (device_id, updated)).rowcount:
                        self.db.execute('DELETE FROM push_routes WHERE device_id=?', (device_id,))
            elif status in (0, 403, 429, 500, 503) and tries + 1 < TRIES:
                self._push_later(30 * 2 ** tries, company, member, ident, request, device_id, tries + 1, sent)

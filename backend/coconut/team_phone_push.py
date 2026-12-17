from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from uuid import uuid4

from .pairing import device_for_token
from .push_relay import RelayTransport, validate_route
from .service_base import ServiceError
from .team_store import ACTIVE

SCHEMA = '''
CREATE TABLE IF NOT EXISTS push_devices (
    device_id TEXT PRIMARY KEY, token TEXT NOT NULL, environment TEXT NOT NULL,
    enabled INTEGER NOT NULL, updated REAL NOT NULL, UNIQUE(token, environment));
CREATE TABLE IF NOT EXISTS push_routes (device_id TEXT PRIMARY KEY, data TEXT NOT NULL);
'''
SETTLE = 1
LIFETIME = 300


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
        self._push_due: dict[str, tuple[float, int]] = {}
        self._push_after: dict[str, float] = {}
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

    def _push_register(self, device: str, data: dict) -> dict:
        token, environment, enabled = data.get('token'), data.get('environment'), data.get('enabled')
        route = data.get('relay')
        widgets = data.get('widgets', False)
        if type(widgets) is not bool or widgets and not route:
            raise ServiceError(400, 'Give a widget preference and a registered notification route.')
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
                                'data=excluded.data', (device, json.dumps(dict(route, widgets=widgets))))
            elif self.db.execute('SELECT 1 FROM push_routes WHERE device_id=?', (device,)).fetchone():
                raise ServiceError(409, 'This iPhone uses encrypted notifications. Refresh its registration.')
            self.db.execute('DELETE FROM push_devices WHERE token=? AND environment=? AND device_id<>?',
                            (token, environment, device))
            self.db.execute('''INSERT INTO push_devices (device_id,token,environment,enabled,updated) VALUES
                (?,?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET token=excluded.token,environment=excluded.environment,
                enabled=excluded.enabled,updated=excluded.updated''', (device, token, environment, int(enabled),
                                                                        time.time()))
        if not enabled or not widgets:
            self._push_drop(device)
        if route is None:
            logging.getLogger(__name__).warning('Coconuts has no path to the phone %s (%s). Its notifications stop here.',
                                                device[:8], environment)
        return {'registered': True, 'configured': self._push_configured()}

    def _push_configured(self) -> bool:
        return self._push_relay.configured

    def _widget_routes(self, company=None, device=None):
        return self.db.execute('''SELECT d.id, d.member, p.environment, p.updated, r.data
            FROM push_devices p JOIN devices d ON d.id=p.device_id JOIN push_routes r ON r.device_id=d.id
            JOIN team_phones t ON t.member=d.member JOIN team_rooms c ON c.room=t.room
            WHERE c.state=? AND p.enabled=1 AND json_extract(r.data, '$.widgets')=1
            AND c.room=COALESCE(?,c.room) AND d.id=COALESCE(?,d.id)''', (ACTIVE, company, device))

    def _widgets_changed(self, company, member=None, session=None):
        if not self.team_phones or not self._push_configured():
            return self._phones_tell(room=company)
        with self.lock:
            devices = [device for device, owner, *_ in self._widget_routes(company)
                       if (not member or owner == member) and (not session or session in self.bento_of(company, owner))]
        with self._push_wake:
            for device in devices:
                when = max(time.time() + SETTLE, self._push_after.get(device, 0))
                self._push_due.setdefault(device, (when, 0))
            self._push_wake.notify()
        self._phones_tell(room=company)

    def _push_seen(self, device):
        with self._push_wake:
            self._push_due.pop(device, None)

    def _push_drop(self, device):
        with self._push_wake:
            self._push_due.pop(device, None)
            self._push_after.pop(device, None)

    def _push_run(self):
        while not self.stopping.is_set():
            with self._push_wake:
                device = min(self._push_due, key=self._push_due.get, default=None)
                wait = self._push_due[device][0] - time.time() if device else 1
                if wait > 0:
                    self._push_wake.wait(min(wait, 1))
                    continue
                _, tries = self._push_due.pop(device)
            try:
                self._push_send(device, tries)
            except Exception as error:
                logging.getLogger(__name__).warning('Coconuts could not notify a phone: %s', type(error).__name__)

    def _push_send(self, device, tries=0):
        if self.stopping.is_set() or not self._push_configured():
            return
        with self.lock:
            row = self._widget_routes(device=device).fetchone()
        if not row:
            self._push_drop(device)
            return
        _, _, environment, updated, data = row
        route = json.loads(data)
        notification = str(uuid4())
        collapse = hashlib.sha256(f'{device}:widgets'.encode()).hexdigest()
        payload = {'coconut': {'version': 1, 'device_id': device, 'kind': 'widgets'}}
        expires = int(time.time()) + LIFETIME
        try:
            envelope = self._push_relay.seal(route['public_key'], payload, notification, expires)
            status, reason = self._push_relay.send(route, envelope, notification, collapse, expires, widgets=True)
        except Exception:
            status, reason = 0, ''
        if status in (410, 401) or status == 400 and reason in ('BadDeviceToken', 'DeviceTokenNotForTopic'):
            with self.transaction():
                if self.db.execute('DELETE FROM push_devices WHERE device_id=? AND updated=?', (device, updated)).rowcount:
                    self.db.execute('DELETE FROM push_routes WHERE device_id=?', (device,))
                    self._push_drop(device)
        elif status == 200:
            with self._push_wake:
                after = time.time() + (15 if environment == 'fcm' else 1200)
                self._push_after[device] = after
                if device in self._push_due:
                    self._push_due[device] = (after, 0)
        elif status in (0, 403, 429, 500, 503) and tries < 2:
            with self._push_wake:
                self._push_due.setdefault(device, (time.time() + 30 * 2 ** tries, tries + 1))

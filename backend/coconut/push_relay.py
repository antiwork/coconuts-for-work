"""Encrypt on the Mac and send through Coconuts' shared push service."""
from __future__ import annotations

import base64
import http.client
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit

from . import company

MAX_CONTENT_BYTES = 2200


def notification_content(payload):
    if payload.get('coconut', {}).get('kind') == 'widgets':
        return json.dumps({'coconut': {'version': 1, 'device_id': payload['coconut']['device_id'], 'kind': 'widgets'}}).encode()
    # Preserve routing fields while fitting the bytes that PushEnvelope encrypts.
    alert = dict(payload['aps']['alert'])
    payload = dict(payload, aps=dict(payload['aps'], alert=alert))

    def encode():
        return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode()

    content = encode()
    for field in ('body', 'subtitle', 'title'):
        text = alert.get(field, '')
        while text and len(content) > MAX_CONTENT_BYTES:
            text = text[:-1]
            alert[field] = text + '…' if text else ''
            content = encode()
        if len(content) <= MAX_CONTENT_BYTES:
            return content
    raise ValueError('Notification routing fields exceed the content bound.')


class RelayTransport:
    def __init__(self, root):
        self.directory = Path(root) / 'push'
        # A deployment has one relay, the one of its company file. No user supplies Apple credentials.
        self.relay_url = company.relay_url(root)

    @property
    def configured(self):
        return bool(self.relay_url and self._private_file('push-encrypt') and self._private_file('sender.key'))

    def _private_file(self, name):
        path = self.directory / name
        return (not self.directory.is_symlink() and path.is_file() and not path.is_symlink()
                and not path.stat().st_mode & 0o077)

    def configuration(self):
        if not self.configured:
            return {'configured': False}
        result = subprocess.run([str(self.directory / 'push-encrypt'), str(self.directory), 'public'],
                                capture_output=True, timeout=5, check=True)
        return {'configured': True, 'relay_url': self.relay_url, **json.loads(result.stdout)}

    def seal(self, public_key, payload, notification_id, expires):
        request = dict(publicKey=public_key, id=notification_id, expires=int(expires),
                       content=base64.b64encode(notification_content(payload)).decode())
        result = subprocess.run([str(self.directory / 'push-encrypt'), str(self.directory), 'seal'],
                                input=json.dumps(request).encode(), capture_output=True, timeout=5, check=True)
        return json.loads(result.stdout)

    def send(self, route, envelope, notification_id, collapse_id, expires, *, widgets=False):
        if not self.configured:
            return 0, 'PushNotConfigured'
        url = urlsplit(self.relay_url)
        if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment:
            return 0, 'InvalidRelay'
        connection = http.client.HTTPSConnection(url.hostname, url.port or 443, timeout=15)
        request = dict(envelope=envelope, id=notification_id, collapse_id=collapse_id, expires=int(expires))
        if widgets:
            request['widgets'] = True
        try:
            connection.request('POST', f'/v1/routes/{route["route_id"]}/send',
                               json.dumps(request, separators=(',', ':')).encode(),
                               {'Authorization': 'Bearer ' + route['send_token'], 'Content-Type': 'application/json'})
            response = connection.getresponse()
            data = response.read(4097)
            if response.status != 200:
                return response.status, 'RelayRejected'
            result = json.loads(data)
            status, reason = result['status'], result['reason']
            if type(status) is not int or not isinstance(reason, str) or not re.fullmatch(r'[A-Za-z]{1,80}', reason):
                return 0, 'InvalidRelayResponse'
            return status, reason
        except (OSError, ValueError, KeyError, http.client.HTTPException):
            return 0, 'TransportUnavailable'
        finally:
            connection.close()


def validate_route(route):
    if not isinstance(route, dict) or set(route) != {'route_id', 'send_token', 'public_key'}:
        return False
    if not all(isinstance(route.get(key), str) and re.fullmatch(r'[a-f0-9]{64}', route[key]) for key in ('route_id', 'send_token')):
        return False
    try:
        return isinstance(route['public_key'], str) and len(base64.b64decode(route['public_key'], validate=True)) == 32
    except ValueError:
        return False


def notification_text(value, limit=240, byte_limit=960):
    text = str(value or '')
    text = re.sub(r'^\s*(`{3,}|~{3,})[^\n]*$', '', text, flags=re.MULTILINE)
    text = re.sub(r'!?\[([^\]\n]+)\]\([^\n]*?\)', r'\1', text)
    text = re.sub(r'^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)', '', text, flags=re.MULTILINE)
    for marker in ('**', '__', '~~', '`'):
        text = re.sub(re.escape(marker) + r'(?=\S)(.+?)' + re.escape(marker), r'\1', text)
    text = ' '.join(text.split())
    if len(text) > limit or len(text.encode()) > byte_limit:
        text = text[:limit - 1].encode()[:byte_limit - 3].decode(errors='ignore').rstrip() + '…'
    return text

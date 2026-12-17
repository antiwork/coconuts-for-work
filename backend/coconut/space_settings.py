from __future__ import annotations

import copy
import json
import os
import re
import threading
from pathlib import Path
from secrets import token_hex

from . import org_repos
from .service_base import ServiceError
from .team_store import unicode_text

TEXT_FIELDS = ('vision', 'values')
NAME = 'settings.json'
LIMIT = 16 * 1024
DEFAULTS = {'features': {'ai_spend': True, 'release_log': True}}
SPACE_ID = re.compile(r'[a-f0-9]{64}')
NO_SPACE = 'This Mac is in no company with this ID.'
SPEND_OFF = 'The AI spend is off in this company.'
# One writer at a time: a change reads the file and writes it whole.
_LOCK = threading.Lock()


def company_text(value) -> str | None:
    if not unicode_text(value) or len(value) > 1000 or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]', value):
        return None
    return value.replace('\r\n', '\n').replace('\r', '\n').strip()


def resolved(value) -> dict:
    settings = copy.deepcopy(DEFAULTS)
    if not isinstance(value, dict):
        return settings
    features = value.get('features')
    for key in settings['features']:
        if isinstance(features, dict) and isinstance(features.get(key), bool):
            settings['features'][key] = features[key]
    for key in TEXT_FIELDS:
        if text := company_text(value.get(key)):
            settings[key] = text
    return settings


def changed(settings: dict, data) -> dict:
    if not isinstance(data, dict) or not data or set(data) - {'features', *TEXT_FIELDS}:
        raise ServiceError(400, 'Send features, vision or values.')
    settings = copy.deepcopy(settings)
    if 'features' in data:
        features = data['features']
        if not isinstance(features, dict) or not features:
            raise ServiceError(400, 'features is an object of switches.')
        for key, value in features.items():
            if key not in settings['features'] or not isinstance(value, bool):
                raise ServiceError(400, f'A feature is one of {", ".join(settings["features"])}, and it is true or false.')
            settings['features'][key] = value
    for key in TEXT_FIELDS:
        if key in data:
            text = company_text(data[key])
            if text is None:
                raise ServiceError(400, f'{key} must be plain text of at most 1,000 characters.')
            if text:
                settings[key] = text
            else:
                settings.pop(key, None)
    return settings


class SpaceSettings:
    """The settings routes of Service, and what a switch that is off takes from the routes of a phone."""

    def _space_settings_path(self, space: str) -> Path:
        if not isinstance(space, str) or not SPACE_ID.fullmatch(space):
            raise ServiceError(404, NO_SPACE)
        return Path(self.root) / 'spaces' / space / NAME

    def _space_settings_read(self, space: str) -> tuple[dict, str | None]:
        """The settings of a space and, for a file that does not read, why. A link is no file of the service."""
        path = self._space_settings_path(space)
        try:
            if path.is_symlink() or path.parent.is_symlink() or path.parent.parent.is_symlink():
                raise ValueError(NAME)
            with open(path, 'rb') as stream:
                content = stream.read(LIMIT + 1)
            if len(content) > LIMIT:
                raise ValueError(NAME)
            value = json.loads(content.decode('utf-8'))
            if not isinstance(value, dict):
                raise ValueError(NAME)
        except FileNotFoundError:
            return resolved(None), None
        except (OSError, ValueError, RecursionError):
            return resolved(None), f'{NAME} is not a JSON object. The company has the default settings.'
        return resolved(value), None

    def space_settings(self, space: str) -> dict:
        """The settings of a space as each route answers them."""
        settings, error = self._space_settings_read(space)
        answer = {'room': space, 'settings': settings, 'defaults': copy.deepcopy(DEFAULTS)}
        if error:
            answer['error'] = error
        return answer

    def space_feature(self, space: str, feature: str) -> bool:
        """True when the space has the feature on. A space with no file, and a file that does not read, has each."""
        try:
            return self._space_settings_read(space)[0]['features'].get(feature, True)
        except ServiceError:
            return True

    def github_owner(self, company: str) -> str | None:
        with self.lock:
            home = next((agent['home'] for _, agent in self._team_live_agents(company).values()), None)
        return org_repos.owner_of(Path(home) if home else None)

    def company_repos(self, company: str) -> dict:
        return {'room': company, **org_repos.listed(self.github_owner(company))}

    def agent_company_settings(self, data):
        with self.lock:
            _, company = self._agent_company(data)
        if set(data) - {'home', 'company', *TEXT_FIELDS}:
            raise ServiceError(400, 'Send only vision and values.')
        fields = {key: data[key] for key in TEXT_FIELDS if key in data}
        return self.team_request('PUT' if fields else 'GET', f'/v1/team/rooms/{company}/settings', fields)

    def company_words(self, company):
        settings, _ = self._space_settings_read(company)
        return {key: settings[key] for key in TEXT_FIELDS if key in settings}

    def _space_settings_write(self, space: str, settings: dict | None) -> None:
        """Write the file whole (0600) in its folders (0700), or remove it for None."""
        path = self._space_settings_path(space)
        if settings is None:
            path.unlink(missing_ok=True)
            return
        for folder in (path.parent.parent, path.parent):
            folder.mkdir(mode=0o700, exist_ok=True)
            if folder.is_symlink() or not folder.is_dir():
                raise ServiceError(409, 'The folder of the settings is a symbolic link or no folder.')
        part = path.with_name(f'.{token_hex(16)}.part')
        handle = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(handle, 'wb') as stream:
                stream.write((json.dumps(settings, indent=2, ensure_ascii=False) + '\n').encode())
            os.replace(part, path)
        except BaseException:
            part.unlink(missing_ok=True)
            raise

    def _team_route(self, method: str, path: str, data: dict) -> dict:
        parts = path.strip('/').split('/')[2:]
        if len(parts) != 3 or parts[0] != 'rooms' or (parts[2], method) not in (
                ('repos', 'GET'), ('settings', 'GET'), ('settings', 'PUT'), ('settings', 'DELETE')):
            return super()._team_route(method, path, data)
        space = parts[1]
        with self.lock:
            if self.team_store.room(space) is None:
                raise ServiceError(404, NO_SPACE)
        if parts[2] == 'repos':
            return self.company_repos(space)
        with _LOCK:
            if method == 'PUT':
                settings, error = self._space_settings_read(space)
                if error:
                    raise ServiceError(409, error)
                self._space_settings_write(space, changed(settings, data))
            elif method == 'DELETE':
                self._space_settings_write(space, None)
            answer = self.space_settings(space)
        if method != 'GET':
            self._phones_tell(room=space)
        return answer

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = '') -> dict:
        parts = path.strip('/').split('/')
        space = place[0]
        if len(parts) >= 5 and parts[:3] == ['v1', 'team', 'rooms'] and parts[3] == space:
            if parts[4:] == ['settings'] and method == 'GET':
                return self.space_settings(space)
            if parts[4:] == ['repos'] and method == 'GET':
                return self.company_repos(space)
            if parts[4:] == ['spend'] and method == 'GET' and not self.space_feature(space, 'ai_spend'):
                raise ServiceError(404, SPEND_OFF)
        return super().phone_request(method, path, data, place, repeat)

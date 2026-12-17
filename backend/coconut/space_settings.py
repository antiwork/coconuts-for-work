from __future__ import annotations

import copy
import json
import os
import re
import threading
from pathlib import Path
from secrets import token_hex

from .service_base import ServiceError

NAME = 'settings.json'
LIMIT = 16 * 1024
DEFAULTS = {'features': {'ai_spend': True, 'group_chats': True, 'chat_costs': True, 'release_log': True}}
SPACE_ID = re.compile(r'[a-f0-9]{64}')
NO_SPACE = 'This Mac is in no company with this ID.'
SPEND_OFF = 'The AI spend is off in this company.'
COSTS_OFF = 'The costs of a chat are off in this company.'
GROUPS_OFF = 'Group chats are off in this company. The operator of the Mac turns them on with coconuts company settings.'
# One writer at a time: a change reads the file and writes it whole.
_LOCK = threading.Lock()


def resolved(value) -> dict:
    """The settings that a file with `value` gives: each valid switch of it, and the default of each
    other."""
    settings = copy.deepcopy(DEFAULTS)
    features = value.get('features') if isinstance(value, dict) else None
    for key in settings['features']:
        if isinstance(features, dict) and isinstance(features.get(key), bool):
            settings['features'][key] = features[key]
    return settings


def changed(settings: dict, features) -> dict:
    """`settings` with the `features` of a PUT, or 400 for a change that is not valid."""
    if not isinstance(features, dict) or not features:
        raise ServiceError(400, 'features is an object of switches.')
    settings = copy.deepcopy(settings)
    for key, value in features.items():
        if key not in settings['features'] or not isinstance(value, bool):
            raise ServiceError(400, f'A feature is one of {", ".join(settings["features"])}, and it is true or false.')
        settings['features'][key] = value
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
        if len(parts) != 3 or parts[0] != 'rooms' or parts[2] != 'settings' or method not in ('GET', 'PUT', 'DELETE'):
            return super()._team_route(method, path, data)
        space = parts[1]
        with self.lock:
            if self.team_store.room(space) is None:
                raise ServiceError(404, NO_SPACE)
        with _LOCK:
            if method == 'PUT':
                if not isinstance(data, dict) or set(data) != {'features'}:
                    raise ServiceError(400, 'Send features.')
                self._space_settings_write(space, changed(self._space_settings_read(space)[0], data['features']))
            elif method == 'DELETE':
                self._space_settings_write(space, None)
            answer = self.space_settings(space)
        if method != 'GET':
            self._phones_tell(room=space)
        return answer

    def _phone_space(self, space: dict, member: str) -> dict:
        view = super()._phone_space(space, member)
        if not self.space_feature(space['room'], 'group_chats'):
            # As a Mac from before the group chats: an app that reads neither field shows no group chat.
            view.pop('groups', None)
            view.pop('group_people', None)
        return view

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = '') -> dict:
        parts = path.strip('/').split('/')
        space = place[0]
        if len(parts) >= 5 and parts[:3] == ['v1', 'team', 'rooms'] and parts[3] == space:
            if parts[4:] == ['settings'] and method == 'GET':
                return self.space_settings(space)
            if parts[4:] == ['spend'] and method == 'GET' and not self.space_feature(space, 'ai_spend'):
                raise ServiceError(404, SPEND_OFF)
            if parts[4:] == ['groups'] and method == 'POST' and not self.space_feature(space, 'group_chats'):
                raise ServiceError(409, GROUPS_OFF)
            if len(parts) == 7 and parts[6] == 'usage' and method == 'GET' and parts[4] in ('directs', 'groups') \
                    and not self.space_feature(space, 'chat_costs'):
                raise ServiceError(404, COSTS_OFF)
        return super().phone_request(method, path, data, place, repeat)

"""The files of a member on this Mac, and the layout of a member.

The folder of a member is `<data>/members/<member>` (folders 0700, files 0600): _phone_member_write writes a file there
whole, and refuses a link in the chain of folders.

The layout of the member (GET and PUT `/v1/arrangement`, arrangement.py) is `<data>/members/<member>/layout.json`
(_phone_layout). The answer of a GET also has `space`: the layouts of the space and the layout of the member
(space_settings.py), from the space's file `layout.json` in the folder of the space (the folder of the agent that only
this space has, _space_layout_folder). `coconuts company settings` writes the layouts of that file; an agent or a
person can edit it too.

A message has no file since 2026-12-16: a file for a person goes on the GitHub issue.
"""
from __future__ import annotations

import os
from pathlib import Path
from secrets import token_hex

from .service_base import ServiceError


class TeamPhoneFiles:
    """The folder and the layout of a phone member. Service mixes this class in before TeamPhones."""

    def _phone_member_folders(self, path: Path) -> list[Path]:
        """The folders from `<data>/members` down to the folder of `path`, a path in the folder of a member."""
        top = self.root / 'members'
        return [top, *(folder for folder in reversed(path.parents) if folder.is_relative_to(top) and folder != top)]

    def _phone_member_write(self, path: Path, content: bytes) -> None:
        """Write a file of the folder of a member whole (0600), with its folders (0700). The agent can write in the
        folder of a member: a link there could send the bytes elsewhere, so a link in the chain answers 409."""
        for folder in self._phone_member_folders(path):
            try:
                folder.mkdir(mode=0o700)
            except FileExistsError:
                pass
            if folder.is_symlink() or not folder.is_dir():
                raise ServiceError(409, 'A folder of this member is a symbolic link or no folder. Coconuts keeps no '
                                        'file there.')
        # A new name that no link can hold: the open refuses an existing path and a link. The writes use paths, not
        # directory descriptors, by decision: the agent runs as this account with no sandbox and can write anywhere.
        part = path.with_name(f'.{token_hex(16)}.part')
        handle = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(handle, 'wb') as stream:
                stream.write(content)
            os.replace(part, path)
        except BaseException:
            part.unlink(missing_ok=True)
            raise

    def _space_layout_folder(self, room: str, space: dict) -> tuple[str, Path] | None:
        """The agent whose folder holds the layout of the space, and that folder: the starter agent of the space, or an
        agent that only this space has. A shared agent cannot supply another space's layout. The caller holds the
        lock."""
        agents = {agent['id']: agent for agent in self._all('bots')}
        for bot in sorted(self.team_store.shares(room), key=lambda bot: bot != space['layout_agent']):
            folder = agents.get(bot, {}).get('folder') or agents.get(bot, {}).get('home')
            if (folder and not self.team_store.layout_owned_elsewhere(room, bot)
                    and (bot == space['layout_agent'] or self.team_store.rooms_of(bot) == [room])):
                return bot, Path(folder)
        return None

    def _phone_space_layout(self, room: str) -> dict | None:
        """Send only the tab settings from the space's own folder: `tabs`, each with its `kind` when the file says one
        (space_settings.py, which makes the layouts of the space from them)."""
        from .arrangement import NAME, STARTER_LAYOUT, read
        with self.lock:
            space = self.team_store.room(room)
            if space is None:
                return None
            tabs = None
            found = self._space_layout_folder(room, space)
            if found:
                bot, folder = found
                layout = read(folder / NAME)['arrangement']
                tabs = layout.get('tabs') if layout else None
                if tabs is None and bot == space['layout_agent']:
                    # An existing file can hold unrelated settings. Inherit the tabs without changing that file.
                    available, missing = self._starter_tabs(bot)
                    tabs = [tab for tab in available if tab not in missing]
            if tabs is None:
                # Only legacy spaces inherit the old bar without a dedicated agent.
                if space['layout_agent'] is not None:
                    return {'tabs': []}
                # The bar of before: not the tabs of a new company, which also has pages that such a space lacks.
                tabs = read(STARTER_LAYOUT)['arrangement']['legacyTabs']
            if not isinstance(tabs, list):
                return None
            fields = ('kind', 'name', 'symbol', 'key')
            return {'tabs': [{k: tab[k] for k in fields if isinstance(tab.get(k), str)}
                             for tab in tabs if isinstance(tab, dict)]}

    def _phone_layout(self, member: str, method: str, data: dict, repeat: str, room: str | None = None) -> dict:
        """GET and PUT /v1/arrangement of a phone member: `<data>/members/<member>/layout.json`, with the checks of
        arrangement.py. A link in the folder chain reads as a file that is no JSON object. A PUT with an
        Idempotency-Key runs once (TeamPhones._phone_replay)."""
        from .arrangement import NAME, checked, read
        path = self.root / 'members' / member / NAME
        if method == 'GET':
            # The space's file: `layout.json` in the folder of the member's space, with the same checks.
            # SpaceSettings._phone_layout makes the layouts of the space from it. A PUT never writes it.
            space = self._phone_space_layout(room) if room else None
            if any(folder.is_symlink() for folder in self._phone_member_folders(path)):
                return {'arrangement': None, 'error': f'{NAME} is not a JSON object.', 'space': space}
            return dict(read(path), space=space)

        def write():
            value, text = checked(data)
            with self.lock:
                if 'previous' in data:
                    current = self._phone_layout(member, 'GET', {}, '')
                    if 'error' in current or current['arrangement'] != data['previous']:
                        raise ServiceError(409, 'The layout changed. Try again.')
                self._phone_member_write(path, text.encode())
            return {'arrangement': value}
        return self._phone_replay(member, repeat, method, '/v1/arrangement', data, write)

    def phone_request(self, method, path, data, place, repeat=''):
        space, member = place
        if method in ('GET', 'PUT') and path == '/v1/arrangement':
            return self._phone_layout(member, method, data, repeat, space)
        return super().phone_request(method, path, data, place, repeat)

from __future__ import annotations

import json
import math
import os
import stat
from pathlib import Path

from secrets import token_hex

from .service_base import ServiceError

LIMIT = 16 * 1024


def _finite(text: str) -> float:
    if not math.isfinite(value := float(text)):
        raise ValueError(text)
    return value


def read(path: Path) -> dict:
    try:
        # `open` owns the descriptor of the opener, so it closes it also when it refuses a folder.
        with open(path, 'rb', opener=lambda name, flags: os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK)) as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                raise ValueError(path.name)
            content = stream.read(LIMIT + 1)
        if len(content) > LIMIT:
            raise ValueError(path.name)
        # NaN, Infinity and a number that overflows (1e309) would make the answer no JSON, so they refuse the file.
        value = json.loads(content.decode('utf-8'), parse_constant=_finite, parse_float=_finite)
    except (OSError, ValueError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


class MemberFiles:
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

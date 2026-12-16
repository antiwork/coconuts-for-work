"""The small model calls of Coconuts: the title of a new chat (agent_chats.py), and the record of what a call cost.

The provider is a setting: `<data>/connections/decide.json`, readable only by its owner (mode 0600), with the `url` of
an endpoint, the `model`, and the `key` or a `key_file` (with `key_name`, a line of an env file). The key is never
logged, returned or put in an error. This module imports no part of the service.
"""
from __future__ import annotations

import json
import logging
import stat
import threading
import time
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .service_base import ServiceError

# The rows of turn_usage of the call: one agent `decide` in the usage report (usage.py).
DECIDE = 'decide'
# The rows of the chat titles (agent_chats.model_title). Spend counts each of these calls as one agent (usage.py).
TITLE = 'title'
MODEL_CALLS = (DECIDE, TITLE)
SETTINGS = Path('connections') / 'decide.json'
MAX_ANSWER = 256 * 1024
TIMEOUT = 2.0
LOG = logging.getLogger(__name__)


class _NoRedirect(HTTPRedirectHandler):
    """A redirect would send the key to another address, so it ends the call."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = build_opener(_NoRedirect())

# The bars of the rules. An intent or a target under its bar shows the list.
def _settings(root, name: Path = SETTINGS) -> dict:
    """The url, the model and the key of the settings file `name` (also connections/title.json of agent_chats.py), or
    503. A file or a key file that others can read, or that is not a regular file, does not count. The key is `key`, or
    the text of `key_file`. With `key_name`, `key_file` is an env file, and the key is the value of that name
    (runtime_environment._env_values). No message names the key."""
    path = Path(root) / name

    def private(file: Path, name: str) -> str:
        try:
            info = file.stat(follow_symlinks=False)
        except OSError:
            raise ServiceError(503, f'This Mac has no settings for the Decisions call. Put them in {path}.'
                               if file == path else f'The key file {file} is missing.') from None
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_size > 64 * 1024:
            raise ServiceError(503, f'Make {name} a small regular file that only you can read (chmod 600).')
        return file.read_text(encoding='utf-8')

    try:
        data = json.loads(private(path, str(path)))
        if not isinstance(data, dict):
            raise ValueError
        key = data.get('key')
        if key is None and isinstance(data.get('key_file'), str):
            key_file = Path(data['key_file']).expanduser()
            key_file = key_file if key_file.is_absolute() else path.parent / key_file
            key = private(key_file, 'the key file')
            env_name = data.get('key_name')
            if env_name is not None and not isinstance(env_name, str):
                raise ValueError
            if env_name is not None:
                # After the checks of the file: the rules of a .env file of the harness (runtime_environment.py).
                from .runtime_environment import _env_values
                key = _env_values(key_file, key).get(env_name)
            else:
                key = key.strip()
    except (ValueError, UnicodeDecodeError):
        raise ServiceError(503, f'{path} or its key file is not valid.') from None
    url, model = data.get('url'), data.get('model')
    # Plain http only to this Mac, for a stand-in of the model.
    where = urlsplit(url) if isinstance(url, str) else None
    local = where and where.scheme == 'http' and where.hostname in ('127.0.0.1', 'localhost')
    if not (where and (where.scheme == 'https' or local) and isinstance(model, str) and model
            and isinstance(key, str) and key):
        raise ServiceError(503, f'{path} needs a url (https), a model, and a key or a key_file.')
    return {'url': url, 'model': model, 'key': key}


def _call(request: Request, deadline: float, timeout: float = TIMEOUT):
    """The JSON answer of the model, or TimeoutError after `deadline` (time.monotonic) for the whole call. A worker
    thread makes the call; it stops reading at the deadline, and its socket times out at most `timeout` later."""
    box = {}

    def run():
        try:
            with _OPENER.open(request, timeout=timeout) as response:
                body = b''
                while len(body) <= MAX_ANSWER and time.monotonic() < deadline:
                    chunk = response.read1(64 * 1024)
                    if not chunk:
                        box['reply'] = json.loads(body)
                        return
                    body += chunk
            raise ValueError('The answer is too large or too late.')
        except BaseException as fault:
            box['fault'] = fault

    worker = threading.Thread(target=run, name='decide', daemon=True)
    worker.start()
    worker.join(max(0.0, deadline - time.monotonic()))
    if 'reply' in box:
        return box['reply']
    raise box.get('fault') or TimeoutError()


def record(service, usage: dict, model: str, started: float, agent: str = DECIDE, starter: str = 'system') -> None:
    """One row of turn_usage (usage.py) for the call, under the agent `agent` (`decide`, or `title` of agent_chats.py),
    so the Spend page counts it. `starter` is the member ID of the person whose request made the call (TURN_USAGE)."""
    try:
        # A malformed usage block loses the usage row, never the model result.
        cached = int(_number((usage.get('input_tokens_details') or {}).get('cached_tokens')))
        tokens = (max(0, int(_number(usage.get('input_tokens'))) - cached), int(_number(usage.get('output_tokens'))),
                  cached, 0, int(_number((usage.get('output_tokens_details') or {}).get('reasoning_tokens'))))
        if not any(tokens):
            return
        with service.transaction():
            service.db.execute(
                'INSERT INTO turn_usage (turn_id, bot_id, chat_id, harness, model, provider, input_tokens, '
                'output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, cost_usd, started_at, '
                "ended_at, starter) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, NULL, ?, ?, ?)",
                (f'{agent}:{token_hex(8)}', agent, agent, agent, model, *tokens, started, time.time(), starter))
        service.usage_wrote()
    except Exception as fault:
        # Also a closed service while the call ran: one line, never a trace.
        LOG.warning('%s: the usage of a call was not kept (%s).', agent, type(fault).__name__)

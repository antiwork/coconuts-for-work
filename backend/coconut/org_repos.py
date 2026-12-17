from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import threading
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

API = 'https://api.github.com'
FRESH = 300
TIMEOUT = 15
PAGES = 10
FILE = 'github.json'
REPO = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}')
NO_OWNER = ('This company has no repository on GitHub yet, so there is no repository to choose. The operator of the Mac '
            'sets it with coconuts github use <owner>/<name>.')

log = logging.getLogger(__name__)
_lock = threading.Lock()
_lists: dict[str, dict] = {}


def owner_of(folder: Path | None) -> str | None:
    try:
        value = json.loads((folder / FILE).read_text()) if folder else None
    except (OSError, ValueError):
        return None
    repo = value.get('repository') if isinstance(value, dict) else None
    return repo.split('/')[0] if isinstance(repo, str) and REPO.fullmatch(repo) else None


def _token() -> str | None:
    for name in ('GH_TOKEN', 'GITHUB_TOKEN'):
        if os.environ.get(name):
            return os.environ[name]
    try:
        done = subprocess.run(['gh', 'auth', 'token'], capture_output=True, text=True, timeout=10,
                              stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return None
    return (done.stdout.strip() or None) if done.returncode == 0 else None


def _get(url: str, token: str | None) -> list:
    headers = {'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
               'User-Agent': 'coconuts'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    with urlopen(Request(url, headers=headers), timeout=TIMEOUT) as answer:
        value = json.loads(answer.read())
    if not isinstance(value, list):
        raise ValueError('GitHub answered no list')
    return value


def _read(owner: str) -> list[dict]:
    base, token = os.environ.get('COCONUT_GITHUB_API') or API, _token()
    found, kind = [], 'orgs'
    for page in range(1, PAGES + 1):
        url = f'{base}/{kind}/{quote(owner)}/repos?per_page=100&sort=pushed&page={page}'
        try:
            items = _get(url, token)
        except HTTPError as error:
            if error.code == 404 and kind == 'orgs' and page == 1:
                error.close()
                kind = 'users'
                items = _get(f'{base}/{kind}/{quote(owner)}/repos?per_page=100&sort=pushed&page=1', token)
            else:
                raise
        for item in items:
            name = item.get('full_name') if isinstance(item, dict) else None
            if of_owner(name, owner) and not item.get('archived'):
                found.append({'repo': name, 'private': bool(item.get('private')), 'pushed_at': item.get('pushed_at')})
        if len(items) < 100:
            break
    found.sort(key=lambda item: item['pushed_at'] or '', reverse=True)
    return [{'repo': item['repo'], 'private': item['private']} for item in found]


def listed(owner: str | None) -> dict:
    if not owner:
        return {'owner': None, 'repos': [], 'error': NO_OWNER}
    key = owner.lower()
    with _lock:
        kept = _lists.get(key)
        if kept and time.monotonic() - kept['at'] < FRESH:
            return {'owner': owner, 'repos': list(kept['repos']), 'error': kept['error']}
    try:
        repos, error = _read(owner), None
    except (HTTPError, URLError, OSError, ValueError) as failure:
        if isinstance(failure, HTTPError):
            failure.close()
        log.warning('the repositories of %s did not read: %s', owner, failure)
        repos = list(kept['repos']) if kept else []
        error = f'GitHub did not list the repositories of {owner} ({getattr(failure, "code", None) or failure}).'
    with _lock:
        _lists[key] = {'repos': repos, 'error': error, 'at': time.monotonic()}
    return {'owner': owner, 'repos': list(repos), 'error': error}


def of_owner(repo, owner: str | None) -> bool:
    return (isinstance(repo, str) and bool(REPO.fullmatch(repo)) and owner is not None
            and repo.split('/')[0].lower() == owner.lower())

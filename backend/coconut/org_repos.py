"""The GitHub repositories of a company, for the select of a new chat (the owner, 2026-12-16:
"maybe we just remove projects entirely", "select project just lists repos in org", "It is GitHub first after all").

A company has no projects. Its owner on GitHub is the owner of the repository of the work of the company, `repository`
of `github.json` in the folder of its agent (`coconuts github use <owner>/<name>`). The select of a new chat lists the
repositories of that owner that this Mac can read, the most recently pushed first, and a chat may start in one of them
or in none (team_phones.py). Its folder is a checkout of the repository (repo_checkouts.py, space_settings.py).

The list comes from the API of GitHub as the Mac: the token is `GH_TOKEN` or `GITHUB_TOKEN`, else what `gh auth token`
prints, else none (then only public repositories come). An organization answers `/orgs/<owner>/repos`, a person
`/users/<owner>/repos`. Archived repositories are left out. One list is kept FRESH seconds for each owner; a read that
fails keeps the last list and says why in `error`. `COCONUT_GITHUB_API` replaces `https://api.github.com` for the tests.
"""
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
# A GitHub repository, `owner/name`, as GitHub names them.
REPO = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}')
NO_OWNER = ('This company has no repository on GitHub yet, so there is no repository to choose. The operator of the Mac '
            'sets it with coconuts github use <owner>/<name>.')

log = logging.getLogger(__name__)
_lock = threading.Lock()
# owner (lower case) -> {'repos', 'error', 'at'}
_lists: dict[str, dict] = {}


def repository_of(folder: Path | None) -> str | None:
    """The GitHub repository of the work of the company whose agent folder is `folder`: `repository` of its github.json."""
    try:
        value = json.loads((folder / FILE).read_text()) if folder else None
    except (OSError, ValueError):
        return None
    repo = value.get('repository') if isinstance(value, dict) else None
    return repo if isinstance(repo, str) and REPO.fullmatch(repo) else None


def owner_of(folder: Path | None) -> str | None:
    """The GitHub owner of the company whose agent folder is `folder`: the owner of `repository` of its github.json."""
    repo = repository_of(folder)
    return repo.split('/')[0] if repo else None


def _token() -> str | None:
    for name in ('GH_TOKEN', 'GITHUB_TOKEN'):
        if os.environ.get(name):
            return os.environ[name]
    return gh_token()


def gh_token(env: dict | None = None) -> str | None:
    try:
        done = subprocess.run(['gh', 'auth', 'token', '--hostname', 'github.com'], env=env,
                              capture_output=True, text=True, timeout=10,
                              stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        return None
    return (done.stdout.strip() or None) if done.returncode == 0 else None


def _fetch(url: str, token: str | None, *, timeout: float = TIMEOUT) -> tuple[object, str]:
    """One GET of the API of GitHub: the JSON value of the answer and its `Link` header, which names a next page."""
    headers = {'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
               'User-Agent': 'coconuts'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    with urlopen(Request(url, headers=headers), timeout=timeout) as answer:
        return json.loads(answer.read()), answer.headers.get('Link') or ''


def _get(url: str, token: str | None) -> list:
    value = _fetch(url, token)[0]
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
                kind = 'users'
                items = _get(f'{base}/{kind}/{quote(owner)}/repos?per_page=100&sort=pushed&page=1', token)
            else:
                raise
        for item in items:
            name = item.get('full_name') if isinstance(item, dict) else None
            if isinstance(name, str) and REPO.fullmatch(name) and not item.get('archived'):
                found.append({'repo': name, 'private': bool(item.get('private')), 'pushed_at': item.get('pushed_at')})
        if len(items) < 100:
            break
    # The orgs route sorts by `pushed` only when it is asked by type, so the sort is here for each.
    found.sort(key=lambda item: item['pushed_at'] or '', reverse=True)
    return [{'repo': item['repo'], 'private': item['private']} for item in found]


def listed(owner: str | None) -> dict:
    """`{"owner", "repos", "error"}`: the repositories of `owner` for the select, each `{"repo", "private"}`."""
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
        log.warning('the repositories of %s did not read: %s', owner, failure)
        repos = list(kept['repos']) if kept else []
        error = f'GitHub did not list the repositories of {owner} ({getattr(failure, "code", None) or failure}).'
    with _lock:
        _lists[key] = {'repos': repos, 'error': error, 'at': time.monotonic()}
    return {'owner': owner, 'repos': list(repos), 'error': error}


def of_owner(repo, owner: str | None) -> bool:
    """True when `repo` is one GitHub repository `owner/name` of `owner`, as GitHub names are not case sensitive."""
    return (isinstance(repo, str) and bool(REPO.fullmatch(repo)) and owner is not None
            and repo.split('/')[0].lower() == owner.lower())

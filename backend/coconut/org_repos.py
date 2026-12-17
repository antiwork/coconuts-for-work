"""The GitHub repositories of a company, for the select of a new chat (the owner, 2026-12-16:
"maybe we just remove projects entirely", "select project just lists repos in org", "It is GitHub first after all").

A company has no projects, and nobody sets its repositories (the owner, 2026-12-16: "it can list all projects
connected via gh"). The select of a new chat lists each repository that the GitHub sign-in of this Mac reaches: its
own, those that it works on with others, and those of its organizations (`/user/repos`), the most recently pushed
first. A chat may start in one of them or in none (team_phones.py). Its folder is a checkout of the repository
(repo_checkouts.py, space_settings.py).

The list comes from the API of GitHub as the Mac: the token is `GH_TOKEN` or `GITHUB_TOKEN`, else what `gh auth token`
prints. A Mac with no sign-in lists the public repositories of the owner of the repository of the work of the company
(`repository` of `github.json` in the folder of its agent, `coconuts github use <owner>/<name>`): an organization
answers `/orgs/<owner>/repos`, a person `/users/<owner>/repos`. Archived repositories are left out. One list is kept FRESH seconds for each owner; a read that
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
NO_OWNER = ('This Mac is not signed in to GitHub, so there is no repository to choose. The operator of the Mac signs in '
            'with gh auth login.')

log = logging.getLogger(__name__)
_lock = threading.Lock()
# owner (lower case) -> {'repos', 'error', 'at'}
_lists: dict[str, dict] = {}


def owner_of(folder: Path | None) -> str | None:
    """The GitHub owner of the company whose agent folder is `folder`: the owner of `repository` of its github.json."""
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


class NoSignIn(ValueError):
    pass


def _read(owner: str | None) -> list[dict]:
    base, token = os.environ.get('COCONUT_GITHUB_API') or API, _token()
    if not token and not owner:
        raise NoSignIn()
    # With a sign-in: each repository that the account reaches. With none: the public ones of the owner.
    found, kind = [], 'user' if token else 'orgs'
    for page in range(1, PAGES + 1):
        where = 'user' if kind == 'user' else f'{kind}/{quote(owner or "")}'
        url = f'{base}/{where}/repos?per_page=100&sort=pushed&page={page}'
        try:
            items = _get(url, token)
        except HTTPError as error:
            if error.code == 404 and kind == 'orgs' and page == 1:
                kind = 'users'
                items = _get(f'{base}/{kind}/{quote(owner or "")}/repos?per_page=100&sort=pushed&page=1', token)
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
    """`{"owner", "repos", "error"}`: the repositories for the select, each `{"repo", "private"}`. `owner` is the
    owner of the repository of the work of the company, or None: a Mac with no GitHub sign-in lists only its public
    repositories."""
    key = (owner or '').lower()
    with _lock:
        kept = _lists.get(key)
        if kept and time.monotonic() - kept['at'] < FRESH:
            return {'owner': owner, 'repos': list(kept['repos']), 'error': kept['error']}
    try:
        repos, error = _read(owner), None
    except NoSignIn:
        repos, error = [], NO_OWNER
    except (HTTPError, URLError, OSError, ValueError) as failure:
        log.warning('the repositories of %s did not read: %s', owner, failure)
        repos = list(kept['repos']) if kept else []
        error = f'GitHub did not list the repositories{f" of {owner}" if owner else ""} ({getattr(failure, "code", None) or failure}).'
    with _lock:
        _lists[key] = {'repos': repos, 'error': error, 'at': time.monotonic()}
    return {'owner': owner, 'repos': list(repos), 'error': error}


def of_owner(repo, owner: str | None) -> bool:
    """True when `repo` is one GitHub repository `owner/name` of `owner`, as GitHub names are not case sensitive."""
    return (isinstance(repo, str) and bool(REPO.fullmatch(repo)) and owner is not None
            and repo.split('/')[0].lower() == owner.lower())


def allowed(repo, owner: str | None) -> bool:
    """True when a chat may be in `repo`: one GitHub repository `owner/name` that the select lists, or one of the owner
    of the company. It reads the list that is kept, of any age, and asks GitHub only when none was ever kept, so a
    caller that holds a lock waits for GitHub at most once."""
    if not isinstance(repo, str) or not REPO.fullmatch(repo):
        return False
    if of_owner(repo, owner):
        return True
    with _lock:
        kept = _lists.get((owner or '').lower())
    names = kept['repos'] if kept else listed(owner)['repos']
    return repo.lower() in {item['repo'].lower() for item in names}

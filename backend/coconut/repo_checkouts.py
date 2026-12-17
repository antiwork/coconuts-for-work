"""The checkout of the GitHub repository of a chat (org_repos.py, `repo` of the first message of a chat).

The folder of a chat in a repository, `repos/<owner>/<name>` in the folder of the company (space_settings.py), is a
checkout of it (the owner, 2026-12-16, #801: "Should the folder of a project be a checkout of its repository?" "Yes",
kept when projects went). The service makes it and keeps it fresh, so the agent of the chat works
in the code of the repository:

- Before each turn of a chat in the repository, the service starts one refresh of the folder in the background. A
  turn waits for it at most WAIT seconds, then goes on with the folder as it is.
- An empty folder: `git clone` of `https://github.com/<owner>/<name>.git` into it, with the git of this Mac and its
  credentials (the keychain or `gh auth`). Git never asks for a password here: a repository that the Mac cannot read
  fails, and the rules of the turn say so.
- A checkout of that repository: `git fetch --prune`, at most once each FRESH seconds. When the folder is on the
  default branch with no change of its own, the branch moves to the fetched one (`--ff-only`). Work of the agent, on a
  branch or not yet committed, stays as it is.
- A folder with files of its own, or a checkout of another repository, is left as it is: the service never deletes or
  moves a file of a chat. The rules of the turn say that it is no checkout.

`COCONUT_GIT_BASE` replaces `https://github.com/` for the tests. The state of each folder is in memory only.
"""
from __future__ import annotations

import logging
import os
import shutil
import subprocess
import threading
import time
from pathlib import Path
from secrets import token_hex

BASE = 'https://github.com/'
FRESH = 300
WAIT = 20
CLONE_TIMEOUT = 900
FETCH_TIMEOUT = 120
# Files of the Mac that do not make a folder hold files of its own.
IGNORED = {'.DS_Store'}

log = logging.getLogger(__name__)
_lock = threading.Lock()
# folder -> {'repo', 'state', 'error', 'at', 'thread'}
_folders: dict[str, dict] = {}


def remote(repo: str) -> str:
    return f"{os.environ.get('COCONUT_GIT_BASE') or BASE}{repo}.git"


def _git(folder: Path | None, *words: str, timeout: int = FETCH_TIMEOUT) -> subprocess.CompletedProcess:
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0', GIT_ASKPASS='/usr/bin/false', SSH_ASKPASS='/usr/bin/false',
               GCM_INTERACTIVE='never')
    where = ['-C', str(folder)] if folder else []
    return subprocess.run(['git', *where, *words], capture_output=True, text=True, timeout=timeout, env=env,
                          stdin=subprocess.DEVNULL)


def _same(url: str, repo: str) -> bool:
    """True when `url` is the remote of `repo`, with or without `.git`, as GitHub names are not case sensitive."""
    url = url.strip().rstrip('/')
    want = remote(repo)
    return url.lower() in (want.lower(), want[:-len('.git')].lower())


def _own_files(folder: Path) -> bool:
    return any(path.name not in IGNORED for path in folder.iterdir())


def _short(result: subprocess.CompletedProcess) -> str:
    """The last line that git wrote, for the rules of a turn: never a URL with a secret, as the remote has none."""
    lines = [line.strip() for line in (result.stderr or result.stdout or '').splitlines() if line.strip()]
    return (lines[-1] if lines else f'git ended with {result.returncode}')[:200]


def _refresh(folder: Path, repo: str) -> tuple[str, str | None]:
    """One refresh of the folder. Returns the state and, for `failed`, what git said."""
    if (folder / '.git').exists():
        found = _git(folder, 'remote', 'get-url', 'origin')
        if found.returncode != 0 or not _same(found.stdout, repo):
            return 'other', None
        fetched = _git(folder, 'fetch', '--prune', '--quiet', 'origin')
        if fetched.returncode != 0:
            return 'stale', _short(fetched)
        head = _git(folder, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
        if head.returncode != 0:
            _git(folder, 'remote', 'set-head', 'origin', '--auto')
            head = _git(folder, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
        branch = _git(folder, 'symbolic-ref', '--quiet', '--short', 'HEAD')
        default = head.stdout.strip().removeprefix('origin/')
        clean = _git(folder, 'status', '--porcelain', '--untracked-files=no')
        if head.returncode == 0 and branch.returncode == 0 and branch.stdout.strip() == default \
                and clean.returncode == 0 and not clean.stdout.strip():
            _git(folder, 'merge', '--ff-only', '--quiet', head.stdout.strip())
        return 'ready', None
    if _own_files(folder):
        return 'other', None
    # The clone goes into a folder beside it, and only its `.git` comes in, so a file of the Mac in the folder
    # (IGNORED) does not stop it, and a clone that failed leaves nothing behind.
    part = folder.with_name(f'.{folder.name}.{token_hex(8)}.clone')
    try:
        cloned = _git(None, 'clone', '--quiet', '--no-checkout', remote(repo), str(part), timeout=CLONE_TIMEOUT)
        if cloned.returncode != 0:
            return 'failed', _short(cloned)
        os.rename(part / '.git', folder / '.git')
    finally:
        shutil.rmtree(part, ignore_errors=True)
    indexed = _git(folder, 'reset', '--quiet')
    if indexed.returncode != 0:
        return 'failed', _short(indexed)
    # Without --force, a file that the agent wrote while the clone ran stays as it is (git names it a change).
    _git(folder, 'checkout-index', '--all', '--quiet')
    return 'ready', None


def _run(key: str, folder: Path, repo: str) -> None:
    try:
        state, error = _refresh(folder, repo)
    except (OSError, subprocess.SubprocessError) as fault:
        state, error = 'failed', str(fault)[:200]
    if state != 'ready':
        log.warning('repository checkout %s: %s %s', folder.name, state, error or '')
    with _lock:
        entry = _folders.get(key)
        if entry and entry['repo'] == repo:
            entry.update(state=state, error=error, thread=None)


def refresh(folder: Path, repo: str, wait: float = 0) -> dict:
    """Start one refresh of the folder when none runs and the last one is older than FRESH seconds (or was for another
    repository), wait for it at most `wait` seconds, and return the state: `state` is `cloning`, `ready`, `stale` (a
    checkout whose fetch failed), `failed` (no clone), or `other` (no checkout of the repository), with `error`."""
    key = str(folder)
    with _lock:
        entry = _folders.get(key)
        if entry is None or entry['repo'] != repo:
            entry = _folders[key] = {'repo': repo, 'state': 'cloning', 'error': None, 'at': None, 'thread': None}
        thread = entry['thread']
        if thread is None and (entry['at'] is None or time.monotonic() - entry['at'] >= FRESH):
            entry['at'] = time.monotonic()
            if not (folder / '.git').exists() and entry['state'] != 'other':
                entry['state'] = 'cloning'
            thread = entry['thread'] = threading.Thread(target=_run, args=(key, folder, repo),
                                                        name='repo-checkout', daemon=True)
            thread.start()
    if thread is not None and wait > 0:
        thread.join(wait)
    with _lock:
        return {'state': entry['state'], 'error': entry['error']}

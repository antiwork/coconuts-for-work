"""Read GitHub as the Mac operator. Use the repository set by coconuts github use."""
from __future__ import annotations

import json
import os
import re
import subprocess
import time
from http.client import HTTPException
from itertools import count
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

from .profiles import ProfileError, read_regular
from .runner.base import base_env
from .service_base import ServiceError

API = os.environ.get('COCONUT_GITHUB_API') or 'https://api.github.com'
REPO = re.compile(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}')
LOGIN = re.compile(r'[A-Za-z0-9_-]{1,100}(?:\[bot\])?')
READ_ERRORS = (OSError, HTTPException, ValueError)
SECONDS = 45
REVIEW = 'review'
ASSIGNMENT = 'assignment'


def repository(folder):
    try:
        value = json.loads(read_regular(Path(folder) / 'github.json', 'github.json', 4096)) if folder else None
    except (OSError, ValueError, ProfileError):
        return None
    repo = value.get('repository') if isinstance(value, dict) else None
    return repo if isinstance(repo, str) and REPO.fullmatch(repo) else None


def gh_token(env=None):
    try:
        return subprocess.check_output(['gh', 'auth', 'token', '--hostname', 'github.com'], env=env,
                                       stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, text=True).strip()
    except (OSError, subprocess.SubprocessError):
        return None


class GitHub:
    def __init__(self, repo, token):
        self.repo = repo
        self.url = f'{API}/repos/{repo}'
        self.headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
                        'X-GitHub-Api-Version': '2022-11-28'}
        self.until = time.monotonic() + SECONDS
        user = self.get('/user')
        self.login, self.ident = user.get('login'), user.get('id')
        if (not isinstance(self.login, str) or not LOGIN.fullmatch(self.login)
                or type(self.ident) is not int or self.ident <= 0):
            raise ValueError('GitHub did not identify the account')

    def page(self, path):
        left = self.until - time.monotonic()
        if left <= 0:
            raise ValueError('GitHub took too long to answer')
        url = API + path if path == '/user' else self.url + path
        with urlopen(Request(url, headers=self.headers), timeout=min(15, left)) as reply:
            return json.load(reply), reply.headers.get('Link', '')

    def get(self, path):
        item, _ = self.page(path)
        if not isinstance(item, dict):
            raise ValueError('GitHub returned an incomplete record')
        return item

    def items(self, path):
        previous = None
        for page in count(1):
            rows, link = self.page(f'{path}&per_page=100&page={page}')
            if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
                raise ValueError('GitHub returned an incomplete list')
            if previous is not None:
                # Closing an earlier item can shift the next item onto a page we already read.
                edge, _ = self.page(f'{path}&per_page=1&page={(page - 1) * 100}')
                if (not isinstance(edge, list) or len(edge) != 1 or not isinstance(edge[0], dict)
                        or edge[0].get('number') != previous):
                    raise ValueError('the list changed during the read')
            yield from rows
            if 'rel="next"' not in link:
                return
            if len(rows) != 100:
                raise ValueError('GitHub returned a short page before the last page')
            previous = rows[-1]['number']

    def names_me(self, item, field):
        people = item.get(field)
        if (type(item.get('number')) is not int or item['number'] <= 0 or not isinstance(people, list)
                or any(not isinstance(p, dict) or type(p.get('id')) is not int for p in people)):
            raise ValueError('GitHub returned an incomplete request')
        return any(p['id'] == self.ident for p in people)

    def pulls(self):
        for pull in self.items('/pulls?state=open&sort=created&direction=asc'):
            if pull.get('state') != 'open' or type(pull.get('draft')) is not bool:
                raise ValueError('GitHub returned an incomplete pull request')
            if self.names_me(pull, 'requested_reviewers'):
                yield pull


def requested(room, folder):
    if not folder:
        raise ServiceError(409, 'The selected company needs its own agent on this Mac.')
    repo = repository(folder)
    if not repo:
        raise ServiceError(409, f'Set "repository" to "<owner>/<name>" in {folder}/github.json for this company.')
    token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN') or gh_token()
    if not token:
        raise ServiceError(409, 'Sign in with gh or set GH_TOKEN for the service.')
    try:
        gh = GitHub(repo, token)
        requests = [{'number': p['number'], 'url': f'https://github.com/{repo}/pull/{p["number"]}', 'draft': p['draft']}
                    for p in gh.pulls()]
        return {'room': room, 'repository': repo, 'account': gh.login, 'requests': sorted(requests, key=lambda p: p['number'])}
    except HTTPError as error:
        raise ServiceError(502, f'GitHub returned {error.code}. Check the account and repository access.') from None
    except READ_ERRORS as error:
        raise ServiceError(502, f'Cannot read all reviews for {repo} ({type(error).__name__}). Try again later.') from None


class Held(Exception):
    """A mismatch that requires the Mac operator's attention."""


class AgentGitHub(GitHub):
    """One check or one turn. Trust decisions never carry over to the next check."""

    def __init__(self, bound):
        # The service can have a token the runner cannot use. Check the runner's CLI login.
        token = gh_token(base_env())
        if not token:
            raise Held('Sign in to gh on the Mac to enable automatic GitHub work.')
        super().__init__(bound['repository'], token)
        if self.login.lower() != bound['account'].lower():
            raise Held('The GitHub CLI account differs from the configured account.')
        repo = self.get('')
        if repo.get('private') is not True or str(repo.get('full_name')).lower() != self.repo.lower():
            raise Held('Automatic GitHub work requires the configured private repository.')
        self.trust = {}

    def newest(self, path):
        # GitHub orders events and comments oldest first. Walk back from the last page.
        first, link = self.page(path + '?per_page=100&page=1')
        last = re.search(r'[?&]page=(\d+)[^>]*>; rel="last"', link)
        if 'rel="next"' in link and not last:
            raise ValueError('GitHub did not identify the last page')
        end = int(last[1]) if last else 1
        for page in range(end, 0, -1):
            rows = first
            if page > 1:
                rows, more = self.page(f'{path}?per_page=100&page={page}')
                if page == end and 'rel="next"' in more:
                    raise ValueError('GitHub added a page during the read')
            if not isinstance(rows, list) or any(not isinstance(item, dict) for item in rows):
                raise ValueError('GitHub returned an incomplete list')
            yield from reversed(rows)

    def can_write(self, actor):
        login, ident = actor.get('login'), actor.get('id')
        if type(ident) is not int or not isinstance(login, str) or not LOGIN.fullmatch(login):
            raise ValueError('GitHub did not identify the requester')
        if ident == self.ident:
            return False
        if ident not in self.trust:
            try:
                info = self.get(f'/collaborators/{quote(login, safe="")}/permission')
            except HTTPError as error:
                if error.code != 404:
                    raise
                info = {}
            self.trust[ident] = (info.get('permission') in ('admin', 'write')
                                 and isinstance(info.get('user'), dict) and info['user'].get('id') == ident)
        return self.trust[ident]

    def event(self, number, kind):
        if kind == REVIEW:
            made, removed = 'review_requested', 'review_request_removed'
            target, author = 'requested_reviewer', 'review_requester'
        else:
            made, removed, target, author = 'assigned', 'unassigned', 'assignee', 'assigner'
        for item in self.newest(f'/issues/{number}/events'):
            who = item.get(target)
            if item.get('event') not in (made, removed) or not isinstance(who, dict) or who.get('id') != self.ident:
                continue
            if item['event'] == removed:
                return None
            # For assignments GitHub can name the assignee as actor.
            by = item.get(author) or item.get('actor')
            if not isinstance(by, dict) or type(item.get('id')) is not int or item['id'] <= 0:
                raise ValueError('GitHub returned an incomplete event')
            return item['id'] if self.can_write(by) else None
        return None

    def result(self, event, number, head, kind):
        path = f'/pulls/{number}/reviews' if kind == REVIEW else f'/issues/{number}/comments'
        for row in self.newest(path):
            if kind == REVIEW and (not row.get('submitted_at') or row.get('commit_id') != head):
                continue
            user = row.get('user')
            if (isinstance(user, dict) and user.get('id') == self.ident and type(row.get('id')) is int and row['id'] > 0
                    and str(row.get('body') or '').strip().endswith(f'<!-- coconuts-request:{event} -->')):
                return row['id']
        return None

    def head(self, pull):
        head = pull.get('head')
        sha = head.get('sha') if isinstance(head, dict) else None
        if not isinstance(sha, str) or not re.fullmatch('[0-9a-f]{40}(?:[0-9a-f]{24})?', sha):
            raise ValueError('GitHub did not identify the head commit')
        return sha

    def pending(self, kind):
        if kind == REVIEW:
            for pull in self.pulls():
                yield pull['number'], self.head(pull), pull['draft']
        else:
            for issue in self.items(f'/issues?state=open&assignee={quote(self.login, safe="")}&sort=created&direction=asc'):
                if issue.get('state') != 'open':
                    raise ValueError('GitHub returned an incomplete issue')
                if 'pull_request' not in issue and self.names_me(issue, 'assignees'):
                    yield issue['number'], '', False

    def current(self, number, kind):
        """Return the current head, or None after a withdrawal. A draft can become ready later."""
        review = kind == REVIEW
        item = self.get(f'/{"pulls" if review else "issues"}/{number}')
        if item.get('number') != number or item.get('state') not in ('open', 'closed'):
            raise ValueError('GitHub returned a different or incomplete request')
        if not review:
            if str(item.get('repository_url')).lower() != self.url.lower():
                raise ValueError('GitHub returned another repository')
            if item['state'] == 'open' and 'pull_request' not in item and self.names_me(item, 'assignees'):
                return ''
            return None
        if item['state'] != 'open' or not self.names_me(item, 'requested_reviewers'):
            return None
        if item.get('draft') is not False:
            raise Held('The pull request is a draft.')
        sha = self.head(item)
        base = item.get('base')
        target = base.get('repo') if isinstance(base, dict) else None
        if not isinstance(target, dict) or str(target.get('full_name')).lower() != self.repo.lower():
            raise ValueError('GitHub returned another repository')
        source = item['head'].get('repo')
        if isinstance(source, dict) and target.get('id') and source.get('id') == target['id']:
            return sha
        return None  # A fork is outside the trusted repository.

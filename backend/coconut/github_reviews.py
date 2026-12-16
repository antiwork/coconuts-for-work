"""Read direct review requests for the GitHub account of this Mac.

The operator calls GET /v1/team/rooms/<space>/github/reviews. Read each page of open PRs in the configured
repository. Match by account ID, so a request for a team never counts. Keep no copy of the results.
"""
from __future__ import annotations

import os
import re
import time
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import quote

from . import org_repos
from .service_base import ServiceError

PAGES = 30
SECONDS = 45
# A login of GitHub, also of a managed user (`ada_acme`) and of an app (`juno[bot]`).
LOGIN = re.compile(r'[A-Za-z0-9_-]{1,100}(?:\[bot\])?')
SHA = re.compile(r'[0-9a-f]{40}(?:[0-9a-f]{24})?')
NO_REPOSITORY = 'Choose a repository first. Run coconuts github use <owner>/<name>.'
NO_TOKEN = 'The service needs a GitHub account. Sign in with gh or set GH_TOKEN for the service.'


def _page(url: str, token: str, until: float) -> tuple:
    left = until - time.monotonic()
    if left <= 0:
        raise ValueError(f'the read took more than {SECONDS} seconds')
    return org_repos._fetch(url, token, timeout=min(org_repos.TIMEOUT, left))


def account(token: str, until: float) -> tuple[str, int]:
    base = os.environ.get('COCONUT_GITHUB_API') or org_repos.API
    user = _page(f'{base}/user', token, until)[0]
    login, ident = (user.get('login'), user.get('id')) if isinstance(user, dict) else (None, None)
    if not isinstance(login, str) or not LOGIN.fullmatch(login) or type(ident) is not int or ident <= 0:
        raise ValueError('GitHub did not identify the account')
    return login, ident


def pages(url: str, token: str, until: float, limit: int):
    """Read open issues or pull requests in creation order. Check for shifts at page boundaries."""
    previous = None
    for page in range(1, limit + 1):
        items, link = _page(f'{url}&per_page=100&page={page}', token, until)
        if not isinstance(items, list):
            raise ValueError('GitHub returned no list')
        # Closing an item can shift the page boundary. Recheck the last
        # position of the previous page after reading this one. Only fetch the one PR at that position.
        if previous is not None:
            boundary, _ = _page(f'{url}&per_page=1&page={(page - 1) * 100}', token, until)
            if (not isinstance(boundary, list) or len(boundary) != 1 or not isinstance(boundary[0], dict)
                    or boundary[0].get('number') != previous):
                raise ValueError('the list changed during the read')
        yield items
        if 'rel="next"' not in link:
            return
        if len(items) != 100:
            raise ValueError('GitHub returned a short page before the last page')
        previous = items[-1]['number']
    raise ValueError(f'GitHub returned more than {limit} pages')


def requests(repo: str, ident: int, token: str, until: float, full: bool = False) -> list[dict]:
    base = os.environ.get('COCONUT_GITHUB_API') or org_repos.API
    owner, name = repo.split('/')
    pulls = f'{base}/repos/{quote(owner)}/{quote(name)}/pulls?state=open&sort=created&direction=asc'
    found = {}
    for items in pages(pulls, token, until, PAGES):
        for item in items:
            number = item.get('number') if isinstance(item, dict) else None
            asked = item.get('requested_reviewers') if isinstance(item, dict) else None
            if (type(number) is not int or number < 1 or item.get('state') != 'open'
                    or type(item.get('draft')) is not bool or not isinstance(asked, list)
                    or any(not isinstance(person, dict) or type(person.get('id')) is not int for person in asked)):
                raise ValueError('GitHub returned an incomplete pull request')
            if any(person['id'] == ident for person in asked):
                found[number] = {'number': number, 'url': f'https://github.com/{repo}/pull/{number}',
                                 'draft': item['draft']}
                if full:
                    head = item['head'].get('sha') if isinstance(item.get('head'), dict) else None
                    if not isinstance(head, str) or not SHA.fullmatch(head):
                        raise ValueError('GitHub did not identify the head commit')
                    found[number]['head'] = head
    return [found[number] for number in sorted(found)]


def requested(repo: str | None) -> dict:
    if not repo:
        raise ServiceError(409, NO_REPOSITORY)
    token = org_repos._token()
    if not token:
        raise ServiceError(409, NO_TOKEN)
    try:
        until = time.monotonic() + SECONDS
        login, ident = account(token, until)
        return {'repository': repo, 'account': login, 'requests': requests(repo, ident, token, until)}
    except HTTPError as failure:
        why = {401: 'Check the GitHub credentials of the service.',
               404: 'Check the repository and access for the GitHub account.'}.get(failure.code, 'Try again later.')
        raise ServiceError(502, f'Cannot read reviews for {repo}. GitHub returned {failure.code}. {why}') from None
    except (OSError, HTTPException, ValueError) as failure:
        raise ServiceError(502, f'Cannot read all reviews for {repo} ({failure}). Try again later.') from None

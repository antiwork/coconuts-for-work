"""The open review requests of the GitHub account of this Mac in the repository of a company.

`GET /v1/team/rooms/<space>/github/reviews`, for a tool of this Mac only (`coconuts github reviews`, the token of the
bridge file; space_settings.py): `{"room", "repository", "account", "requests"}`. `repository` is `repository` of
`github.json` in the folder of the company (`coconuts github use <owner>/<name>`), and no other repository is read.
`account` is the login that GitHub gives for the token of this Mac (org_repos._token: `GH_TOKEN` or `GITHUB_TOKEN`,
else `gh auth token`), never the token of a phone (team_phone_github.py). `requests` has each open pull request of
the repository that still names that account itself as a requested reviewer, a draft too, by number:
`{"number", "url", "draft"}`. A request to a team of the account is not one.

The read is the list of the open pull requests of the repository (`GET /repos/<owner>/<name>/pulls`), each page of
it, not the search index. It changes nothing on GitHub and keeps nothing. An answer is whole or it is an error: no
repository and no token answer 409, and a refusal of GitHub, an answer that does not read, more than PAGES pages or
more than SECONDS answer 502, each with what to do. `COCONUT_GITHUB_API` replaces the API as in org_repos.py.
"""
from __future__ import annotations

import os
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote

from . import org_repos
from .service_base import ServiceError

PAGES = 30
SECONDS = 45
# A login of GitHub, also of a managed user (`ada_acme`) and of an app (`juno[bot]`).
LOGIN = re.compile(r'[A-Za-z0-9_-]{1,100}(?:\[bot\])?')
NO_REPOSITORY = ('This company has no repository on GitHub yet, so there are no review requests to read. The operator '
                 'of the Mac sets it with coconuts github use <owner>/<name>.')
NO_TOKEN = ('The Coconuts service has no GitHub account on this Mac. Run gh auth login, or give the service GH_TOKEN, '
            'then try again.')


def _page(url: str, token: str, until: float) -> tuple:
    if time.monotonic() > until:
        raise ValueError(f'the read took more than {SECONDS} seconds')
    return org_repos._fetch(url, token)


def _read(repo: str, token: str) -> dict:
    base, until = os.environ.get('COCONUT_GITHUB_API') or org_repos.API, time.monotonic() + SECONDS
    user = _page(f'{base}/user', token, until)[0]
    login, ident = (user.get('login'), user.get('id')) if isinstance(user, dict) else (None, None)
    if not isinstance(login, str) or not LOGIN.fullmatch(login) or type(ident) is not int:
        raise ValueError('GitHub did not say which account the token is of')
    owner, name = repo.split('/')
    found = {}
    for page in range(1, PAGES + 1):
        items, link = _page(f'{base}/repos/{quote(owner)}/{quote(name)}/pulls?state=open&sort=created&direction=asc'
                            f'&per_page=100&page={page}', token, until)
        if not isinstance(items, list):
            raise ValueError('GitHub answered no list')
        for item in items:
            number = item.get('number') if isinstance(item, dict) else None
            asked = item.get('requested_reviewers') if isinstance(item, dict) else None
            if type(number) is not int or number < 1 or not isinstance(asked, list) or item.get('state') != 'open':
                raise ValueError('GitHub answered a pull request that does not read')
            if any(isinstance(person, dict) and person.get('id') == ident for person in asked):
                found[number] = {'number': number, 'url': f'https://github.com/{repo}/pull/{number}',
                                 'draft': item.get('draft') is True}
        if 'rel="next"' not in link and len(items) < 100:
            return {'repository': repo, 'account': login, 'requests': [found[number] for number in sorted(found)]}
    raise ValueError(f'the repository has more than {PAGES * 100} open pull requests')


def requested(repo: str | None) -> dict:
    """`{"repository", "account", "requests"}` for the repository `repo` of a company, or a ServiceError that says
    why the read is not whole."""
    if not repo:
        raise ServiceError(409, NO_REPOSITORY)
    token = org_repos._token()
    if not token:
        raise ServiceError(409, NO_TOKEN)
    try:
        return _read(repo, token)
    except HTTPError as failure:
        why = {401: 'GitHub refused the token of this Mac. Run gh auth login again.',
               404: 'GitHub shows no such repository to the account of this Mac. Check coconuts github status.'}.get(
                   failure.code, 'Try again later.')
        raise ServiceError(502, f'GitHub did not list the pull requests of {repo} ({failure.code}), so no review '
                                f'request is shown. {why}') from None
    except (URLError, OSError, ValueError) as failure:
        raise ServiceError(502, f'The read of the pull requests of {repo} is not whole ({failure}), so no review '
                                'request is shown. Try again later.') from None

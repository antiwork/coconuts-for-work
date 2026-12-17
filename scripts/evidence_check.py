#!/usr/bin/env python3
"""Check that a pull request that changes what a person sees shows it: a picture or a video of before and of after.

    PR_BODY="$(gh pr view --json body --jq .body)" \\
    PR_ARTIFACTS="$(gh api repos/OWNER/REPO/pulls/NUMBER/artifacts)" python3 scripts/evidence_check.py origin/main

The argument is the base that the pull request merges into. The check reads the names of the changed files, the
description and the pull request artifacts (the report with the pictures, `gh pr-artifact publish`), nothing else.
PR_ARTIFACTS is the answer of GitHub as JSON; without it, or when it is not a list, only the description counts.
CONTRIBUTING.md ("Show a change that a person can see") has the rule.
"""
import json
import os
import re
import subprocess
import sys

# A change under one of these is a change that a person can see.
SEEN = ('app/', 'site/', 'links/src/', 'relay/src/review.js', 'relay/src/published.js')
# Under them, these are not: tests, tools and notes.
NOT_SEEN = ('.test.ts', '.md', 'app/lib/', 'app/package.json', 'app/package-lock.json', 'app/tsconfig.json', 'app/app.config.ts',
            'wrangler.toml', '_redirects')
MEDIA = re.compile(r'!\[[^\]]*\]\([^)\s]+\)|<(?:img|video)\b[^>]*\bsrc=|https://github\.com/user-attachments/assets/[\w-]+'
                   r'|https://\S+\.(?:png|jpe?g|gif|webp|mp4|mov)\b', re.I)
NOTHING = re.compile(r'^Before/After: nothing a person sees changes \((?!<why>)[^)\n]{8,}\)\s*$', re.M)


def seen(names: list[str]) -> list[str]:
    return [name for name in names if name.startswith(SEEN) and not name.endswith(NOT_SEEN)]


def reports(answer: str) -> str:
    """The text of each pull request artifact, from the answer of GitHub. '' when there is none or it cannot be read."""
    try:
        found = json.loads(answer or '[]')
    except ValueError:
        return ''
    if not isinstance(found, list):
        return ''
    return '\n'.join(str(one.get('body') or '') for one in found if isinstance(one, dict))


def fault(names: list[str], body: str, artifacts: str = '') -> str:
    """Why the pull request is not ready, or '' when it is."""
    shown = seen(names)
    if not shown:
        return ''
    body = re.sub(r'<!--.*?-->', '', body, flags=re.S)
    if NOTHING.search(body):
        return ''
    count = len(MEDIA.findall(body + '\n' + reports(artifacts)))
    if count >= 2:
        return ''
    files = ', '.join(shown[:5]) + (f' and {len(shown) - 5} more' if len(shown) > 5 else '')
    return (f'This pull request changes what a person sees ({files}), and its artifacts and description have {count} '
            'picture(s) or video(s). Publish a report with a screenshot or a video of before and of after '
            '(gh pr-artifact publish <number> report.md --attach ./before.png --attach ./after.png), then put its link '
            'under "Before / After": the check runs again when the description changes. When nothing that a person '
            'sees changes, write the line: Before/After: nothing a person sees changes (<why>)')


if __name__ == '__main__':
    base = sys.argv[1] if len(sys.argv) > 1 else 'origin/main'
    changed = subprocess.run(['git', 'diff', '--name-only', f'{base}...HEAD'], capture_output=True, text=True, check=True)
    problem = fault(changed.stdout.split('\n'), os.environ.get('PR_BODY', ''), os.environ.get('PR_ARTIFACTS', ''))
    if problem:
        print(problem, file=sys.stderr)
        sys.exit(1)
    print('The pull request shows what a person sees, or changes nothing that a person sees.')

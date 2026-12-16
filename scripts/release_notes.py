#!/usr/bin/env python3
"""The "What to Test" text of a TestFlight build: what changed in the app since the build before it.

    release_notes.py --since <commit> [--until HEAD] [--version 2026.12.16] [--build 357] [--path exact]

The text is the first lines of the commits between the two that changed the app (`--path`, more than once for more),
newest first, each as one point. A commit title in this repository is a plain sentence about the change
(CONTRIBUTING.md), so the list reads as notes. Without --since, or when no commit changed the app, the text says so:
a build always has a text. TestFlight takes at most 4000 characters; the list stops at MOST points and says how many
more there are.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys

LIMIT = 4000
MOST = 30
ASK = ('Please try what changed, on your own company. When something looks wrong, take a screenshot and choose '
       '"Share Beta Feedback".')


def titles(since: str | None, until: str, paths: list[str]) -> list[str]:
    """The first lines of the commits of the range that changed one of the paths, newest first."""
    if not since:
        return []
    found = subprocess.run(['git', 'log', '--no-merges', '--format=%s', f'{since}..{until}', '--', *paths],
                           capture_output=True, text=True)
    if found.returncode != 0:
        raise SystemExit(f'git log {since}..{until}: {found.stderr.strip()}')
    return [line for line in found.stdout.splitlines() if line.strip()]


def point(title: str) -> str:
    """A commit title as a point of the notes: no pull request number, and a full stop at the end."""
    text = re.sub(r'\s*\(#\d+\)\s*$', '', title.strip())
    return text if text.endswith(('.', '!', '?')) else text + '.'


def notes(found: list[str], version: str = '', build: str = '', known: bool = True) -> str:
    """The text for TestFlight. `known` is False when the build before this one is not known."""
    head = ' '.join(part for part in ('Coconuts', version, f'({build})' if build else '') if part)
    points, seen = [], set()
    for title in found:
        text = point(title)
        if text.lower() not in seen:
            seen.add(text.lower())
            points.append(text)
    if not known:
        body = ['This is the first build with notes. From the next one on, this text lists what changed.']
    elif not points:
        body = ['Nothing that a person sees changed in the app since the build before this one. It carries the '
                'current code.']
    else:
        shown = points[:MOST]
        body = ['New since the build before this one:', *('• ' + text for text in shown)]
        if len(points) > len(shown):
            body.append(f'And {len(points) - len(shown)} more changes.')
    text = '\n'.join([head, '', *body, '', ASK])
    while len(text) > LIMIT and len(body) > 2:
        # Take points from the end until the text fits, and say how many are left out.
        cut = [line for line in body if line.startswith('• ')][:-1]
        body = ['New since the build before this one:', *cut, f'And {len(points) - len(cut)} more changes.']
        text = '\n'.join([head, '', *body, '', ASK])
    return text[:LIMIT]


def main(arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n', 1)[0])
    parser.add_argument('--since', default='', help='The commit of the build before this one. Empty: not known.')
    parser.add_argument('--until', default='HEAD')
    parser.add_argument('--version', default='')
    parser.add_argument('--build', default='')
    parser.add_argument('--path', action='append', default=[])
    options = parser.parse_args(arguments)
    found = titles(options.since or None, options.until, options.path or ['exact'])
    print(notes(found, options.version, options.build, known=bool(options.since)))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

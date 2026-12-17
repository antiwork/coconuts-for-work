from __future__ import annotations

import json
import re
from pathlib import Path

FILE = 'github.json'
REPO = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}')


def owner_of(folder: Path | None) -> str | None:
    try:
        value = json.loads((folder / FILE).read_text()) if folder else None
    except (OSError, ValueError):
        return None
    repo = value.get('repository') if isinstance(value, dict) else None
    return repo.split('/')[0] if isinstance(repo, str) and REPO.fullmatch(repo) else None


def of_owner(repo, owner: str | None) -> bool:
    return (isinstance(repo, str) and bool(REPO.fullmatch(repo)) and owner is not None
            and repo.split('/')[0].lower() == owner.lower())

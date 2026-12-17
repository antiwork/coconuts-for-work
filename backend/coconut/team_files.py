"""The bytes that a route answers in place of JSON."""
from __future__ import annotations

from typing import NamedTuple


class FileContent(NamedTuple):
    content: bytes
    name: str
    type: str

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from .team_phone_admin import write_private


V2_FIELDS = {"version", "relay", "route", "mac_key", "secret", "expires", "name"}
LINK_VERSION = 3


def unpadded(value: str, size: int) -> bytes | None:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", value):
        return None
    data = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    return data if len(data) == size else None


def validate(payload: dict) -> dict:
    if not isinstance(payload, dict) or set(payload) != V2_FIELDS or type(payload["version"]) is not int or payload["version"] != 2:
        raise ValueError("The setup data uses an unsupported format.")
    relay, route, name, expires = payload["relay"], payload["route"], payload["name"], payload["expires"]
    if not isinstance(relay, str) or not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?|http://127\.0\.0\.1:[0-9]+", relay):
        raise ValueError("The relay address is invalid.")
    if not isinstance(route, str) or not re.fullmatch(r"[0-9a-f]{64}", route):
        raise ValueError("The route is invalid.")
    if unpadded(payload["mac_key"], 32) is None or unpadded(payload["secret"], 32) is None:
        raise ValueError("The Mac key or the pairing secret is invalid.")
    if type(expires) is not int or not isinstance(name, str) or not name.strip() or len(name) > 80:
        raise ValueError("The expiry or the Mac name is invalid.")
    return dict(payload, name=name.strip())


def hkdf(secret: bytes, label: str) -> bytes:
    key = hmac.new(bytes(32), secret, hashlib.sha256).digest()
    return hmac.new(key, label.encode() + b"\x01", hashlib.sha256).digest()


def tunnel_ticket(secret: str) -> tuple[str, str]:
    data = unpadded(secret, 32)
    if data is None:
        raise ValueError("The pairing secret is invalid.")
    ticket = hkdf(data, "coconut pairing ticket").hex()
    return hashlib.sha256(ticket.encode()).hexdigest(), hkdf(data, "coconut pairing psk").hex()


def setup(data: Path, name: str, secret: str, expires: int) -> dict:
    route = json.loads((data / "tunnel/route.json").read_text())
    payload = validate(dict(version=2, relay=route["relay"], route=route["route"], mac_key=route["mac_key"],
                            secret=secret, expires=expires, name=name))
    ticket_hash, psk = tunnel_ticket(secret)
    tickets = data / "tunnel/tickets"
    if tickets.is_symlink():
        raise ValueError("The tunnel folder must not be a symbolic link.")
    tickets.mkdir(mode=0o700, exist_ok=True)
    tickets.chmod(0o700)
    write_private(tickets / f"{ticket_hash}.json", {"psk": psk, "expires": expires})
    return payload


def link(payload: dict) -> str:
    payload = validate(payload)
    token = base64.b32encode(pack(payload)).decode().rstrip("=").lower()
    return f"coconut://pair/{token}"


def pack(payload: dict) -> bytes:
    relay, name = payload["relay"].encode(), payload["name"].encode()
    if not 0 <= payload["expires"] < 2**32 or len(relay) >= 2**16:
        raise ValueError("The expiry or the relay address is out of range.")
    return (bytes([LINK_VERSION]) + bytes.fromhex(payload["route"]) + unpadded(payload["mac_key"], 32)
            + unpadded(payload["secret"], 32) + payload["expires"].to_bytes(4, "big") + len(relay).to_bytes(2, "big") + relay + name)


def read_link(text: str) -> dict:
    parts = urlsplit(text.strip())
    if parts.scheme != "coconut" or parts.netloc != "pair":
        raise ValueError("This is not a Coconuts setup link.")
    token = parts.path.removeprefix("/")
    if not re.fullmatch(r"[a-z2-7]+", token):
        raise ValueError("The setup link is damaged.")
    data = base64.b32decode(token.upper() + "=" * (-len(token) % 8))
    size = int.from_bytes(data[101:103], "big")
    if len(data) < 103 or data[0] != LINK_VERSION or len(data) < 103 + size:
        raise ValueError("The setup link is damaged.")
    encode = lambda value: base64.urlsafe_b64encode(value).decode().rstrip("=")
    return validate(dict(version=2, route=data[1:33].hex(), mac_key=encode(data[33:65]), secret=encode(data[65:97]),
                            expires=int.from_bytes(data[97:101], "big"), relay=data[103:103 + size].decode(),
                            name=data[103 + size:].decode()))

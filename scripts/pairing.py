#!/usr/bin/env python3
"""Print a private, one-time setup link for the iPhone.

The setup is for the relay transport of the tunnel sidecar (scripts/tunnel.py): a version 2 setup in a version 3 link.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys

import host

sys.path.insert(0, str(host.ROOT / "backend"))
from coconut.company import URL
from coconut.pairing_link import link, read_link, setup
from coconut.service_base import ServiceError
from coconut.team_phones import phone_pairing


def mac_name() -> str:
    result = subprocess.run(["scutil", "--get", "ComputerName"], capture_output=True, text=True, check=False)
    return (result.stdout.strip() or socket.gethostname().removesuffix(".local"))[:80]


def member_setup(data: Path, mac: str, member: str, team=None, of=None, web=None, invite=False) -> dict:
    if not (data / "tunnel/route.json").is_file():
        raise ServiceError(409, "Turn the phones of this Mac on before pairing: coconuts settings phones on.")
    if web and not URL.fullmatch(web):
        raise ValueError("The app address is invalid.")
    codes, note = phone_pairing(data, member, team, of=of, computer=bool(web and invite))
    if note:
        print(note, file=sys.stderr)
    payload = setup(data, mac, *codes[0])
    if not invite:
        return payload
    result = dict(setup=payload, link=link(payload))
    if web:
        computer = setup(data, mac, *codes[1])
        tokens = [link(item).split("/")[-1] for item in (payload, computer)]
        result.update(link=f"{web}/setup#invite/{tokens[0]}/{tokens[1]}", computer=computer["secret"])
    return result


def local_payload(member=None, team=None, of=None, invite=False) -> dict:
    path = host.company_file()
    web = json.loads(path.read_text()).get("app_updates", {}).get("url") if path and invite else None
    try:
        return member_setup(host.DEFAULT_DATA, mac_name(), member, team, of, web, invite)
    except ServiceError as error:
        raise SystemExit(str(error)) from None


def render(payload: dict) -> None:
    print("Setup link: " + link(payload))
    print("Open Coconuts on the iPhone and paste the link. The link holds a one-time code.")
    print("This setup code expires after ten minutes. Generate another code if it expires.")


def main() -> None:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stdin", action="store_true", help="Read setup JSON privately from standard input.")
    parser.add_argument("--share", action="store_true", help="Accepted for older callers. The command always prints the link.")
    args = parser.parse_args()
    try:
        payload = json.load(sys.stdin) if args.stdin else local_payload()
        render(payload)
    except (ValueError, KeyError, OSError):
        raise SystemExit("Coconuts could not create the setup link. Check the host.") from None


if __name__ == "__main__":
    main()

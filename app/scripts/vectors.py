#!/usr/bin/env python3
"""Write tests/vectors.json: what the Mac's own code (scripts/pairing.py) derives from fixed inputs.

The tests of the app (tests/core.test.ts) hold the TypeScript of the phone to these values, so the two ends of a
pairing cannot drift apart unseen. Run it again when scripts/pairing.py changes on purpose:

    python3 app/scripts/vectors.py
"""
import base64
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
os.environ['COCONUTS_COMPANY'] = str(ROOT / 'company.example.json')
sys.path.insert(0, str(ROOT / 'scripts'))

import pairing  # noqa: E402


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def main() -> None:
    secret, mac_key, route = bytes(range(32, 64)), bytes(range(64, 96)), bytes(range(96, 128)).hex()
    setup = dict(version=2, relay='https://coconuts-relay.acme.example', route=route, mac_key=b64(mac_key),
                 secret=b64(secret), expires=1797400000, name='Mac of Acme')
    ticket_hash, psk = pairing.tunnel_ticket(setup['secret'])
    code = bytes(range(16))
    vectors = {
        'setup': setup,
        'link': pairing.link(setup),
        'ticket': pairing.hkdf(secret, 'coconut pairing ticket').hex(),
        'ticket_hash': ticket_hash,
        'psk': psk,
        'client': pairing.hkdf(bytes(range(32)), 'coconut relay client').hex(),
        'code': base64.b32encode(code).decode().rstrip('=').lower(),
        'box_id': pairing.hkdf(code, 'coconut rendezvous id').hex(),
        'box_key': pairing.hkdf(code, 'coconut rendezvous key').hex(),
    }
    path = ROOT / 'app/tests/vectors.json'
    path.write_text(json.dumps(vectors, indent=2) + '\n')
    print(path)


if __name__ == '__main__':
    main()

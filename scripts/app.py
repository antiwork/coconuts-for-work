#!/usr/bin/env python3
"""The Expo app of app/: its over-the-air updates and its build for an iPhone on a cable.

    python3 scripts/app.py update     Publish app/ as an update. Each installed app takes it the next time it is open.
    python3 scripts/app.py iphone     Build the app and install it on the iPhone that is connected to this Mac.
    python3 scripts/app.py env        Write app/.env.local from the company file, for `npx expo start`.

An update is a Cloudflare Worker with static assets, in the Expo Updates protocol: the bundles and the assets of
`expo export`, and a script that answers `/manifest` with the manifest of the platform and the runtime version that
the app names, and with the signature of that manifest. The same Worker serves the app for a browser at `/`, and
passes `/relay/...` on to the relay of the company (a service binding to `relay.worker`), which a page of another
origin cannot call. The key that signs is outside the repository
(`COCONUTS_APP_UPDATES_KEY`, else ~/.config/coconuts/app-updates/private-key.pem); the app has its certificate from
the company file (`app_updates.certificate`) and takes no update that the key did not sign. `wrangler deploy` puts
the Worker `app_updates.worker` online in the Cloudflare account of the company.

A change of native code (a new native module, a new Expo SDK) needs a new build and a new `runtimeVersion` in
app/app.config.ts: an app takes only the updates of its own runtime version.
"""
from pathlib import Path
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone

sys.path.insert(0, str(Path(__file__).resolve().parent))
import company as company_file  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'app'
OUT = APP / 'dist' / 'updates'
KEY = Path(os.environ.get('COCONUTS_APP_UPDATES_KEY') or Path.home() / '.config/coconuts/app-updates/private-key.pem')
WORKER = '''import manifests from './manifests.json';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/relay/')) return env.RELAY.fetch(new Request(`RELAY_URL${url.pathname.slice(6)}${url.search}`, request));
    if (url.pathname === '/') return env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
    if (url.pathname !== '/manifest') return env.ASSETS.fetch(request);
    const found = manifests[`${request.headers.get('expo-platform')}-${request.headers.get('expo-runtime-version')}`];
    if (!found) return new Response('No update for this app.', { status: 404 });
    return new Response(found.body, {
      headers: {
        'content-type': 'application/json', 'cache-control': 'private, max-age=0', 'expo-protocol-version': '1',
        'expo-sfv-version': '0', 'expo-signature': `sig="${found.signature}", keyid="main"`,
      },
    });
  },
};
'''
TYPES = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif', 'ttf': 'font/ttf',
         'otf': 'font/otf', 'json': 'application/json', 'svg': 'image/svg+xml'}


def run(*command: str, cwd: Path = APP, **more) -> subprocess.CompletedProcess:
    return subprocess.run(command, cwd=cwd, check=True, **more)


def company() -> dict:
    path = company_file.source()
    found = json.loads(path.read_text())
    if company_file.made_up(found):
        sys.exit('No company is set: write company.json or set COCONUTS_COMPANY (docs/company.md).')
    return found


def env(found: dict) -> None:
    direct = os.environ.get('COCONUTS_APP_DIRECT')
    (APP / '.env.local').write_text(f'EXPO_PUBLIC_COCONUTS_RELAY={found["relay"]["url"]}\n'
                                    + (f'EXPO_PUBLIC_COCONUTS_DIRECT={direct}\n' if direct else ''))


def digest(data: bytes) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')


def asset(export: Path, path: str, kind: str, extension: str | None) -> dict:
    data = (export / path).read_bytes()
    out = {'hash': digest(data), 'key': hashlib.md5(data).hexdigest(), 'contentType': kind, 'url': path}
    if extension is not None:
        out['fileExtension'] = '.' + extension
    return out


def update(found: dict) -> None:
    updates = found.get('app_updates')
    if not updates:
        sys.exit('The company file has no app_updates (docs/company.md).')
    if not KEY.is_file():
        sys.exit(f'The key that signs the updates is not at {KEY}.')
    env(found)
    shutil.rmtree(OUT, ignore_errors=True)
    public = OUT / 'public'
    run('npx', 'expo', 'export', '--platform', 'ios', '--platform', 'android', '--platform', 'web', '--output-dir', str(public))
    config = json.loads(run('npx', 'expo', 'config', '--type', 'public', '--json', capture_output=True, text=True).stdout)
    runtime = config['runtimeVersion']
    metadata = json.loads((public / 'metadata.json').read_text())['fileMetadata']
    manifests = {}
    for platform, files in metadata.items():
        if platform == 'web':
            continue
        manifest = {
            'id': str(uuid.uuid4()), 'createdAt': datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z'),
            'runtimeVersion': runtime, 'metadata': {}, 'extra': {},
            'launchAsset': asset(public, files['bundle'], 'application/javascript', None),
            'assets': [asset(public, item['path'], TYPES.get(item['ext'], 'application/octet-stream'), item['ext'])
                       for item in files['assets']],
        }
        body = json.dumps(manifest, separators=(',', ':'))
        signature = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', str(KEY)], input=body.encode(),
                                   capture_output=True, check=True).stdout
        manifests[f'{platform}-{runtime}'] = {'body': body, 'signature': base64.b64encode(signature).decode()}
        print(f'{platform}: update {manifest["id"]} of runtime version {runtime}')
    (OUT / 'manifests.json').write_text(json.dumps(manifests))
    (OUT / 'worker.js').write_text(WORKER.replace('RELAY_URL', found['relay']['url']))
    (OUT / 'wrangler.toml').write_text(
        f'name = "{updates["worker"]}"\naccount_id = "{found["cloudflare_account_id"]}"\nmain = "worker.js"\n'
        'compatibility_date = "2026-09-10"\nworkers_dev = true\npreview_urls = false\n\n'
        '[assets]\ndirectory = "./public"\nbinding = "ASSETS"\nhtml_handling = "none"\nnot_found_handling = "none"\n'
        f'\n[[services]]\nbinding = "RELAY"\nservice = "{found["relay"]["worker"]}"\n')
    run('npx', '--yes', 'wrangler@4', 'deploy', cwd=OUT)


def iphone(found: dict) -> None:
    env(found)
    # A build by cable has a development profile, so its device token is one of the APNs sandbox (docs/app.md, Notifications).
    os.environ['COCONUTS_PUSH_ENVIRONMENT'] = 'development'
    run('npx', 'expo', 'prebuild', '--platform', 'ios', '--clean')
    devices = json.loads(run('xcrun', 'devicectl', 'list', 'devices', '--json-output', '/dev/stdout', '--quiet',
                             capture_output=True, text=True).stdout)['result']['devices']
    ready = [d for d in devices if d['hardwareProperties'].get('platform') == 'iOS'
             and d['connectionProperties'].get('tunnelState') != 'unavailable']
    if not ready:
        sys.exit('No iPhone is connected. Connect it with a cable, unlock it, and run this again.')
    device = ready[0]['hardwareProperties']['udid']
    built = APP / 'ios' / 'build'
    run('xcodebuild', '-workspace', 'Coconuts.xcworkspace', '-scheme', 'Coconuts', '-configuration', 'Release',
        '-destination', f'id={device}', '-derivedDataPath', str(built), '-allowProvisioningUpdates',
        f'DEVELOPMENT_TEAM={found["apple_team_id"]}', 'CODE_SIGN_STYLE=Automatic', 'build', cwd=APP / 'ios')
    run('xcrun', 'devicectl', 'device', 'install', 'app', '--device', device,
        str(built / 'Build/Products/Release-iphoneos/Coconuts.app'))
    print(f'Coconuts is on {ready[0]["deviceProperties"]["name"]}.')


if __name__ == '__main__':
    action = sys.argv[1] if len(sys.argv) == 2 else ''
    if action not in ('update', 'iphone', 'env'):
        sys.exit(__doc__)
    {'update': update, 'iphone': iphone, 'env': env}[action](company())

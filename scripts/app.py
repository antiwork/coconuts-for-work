#!/usr/bin/env python3
"""The Expo app of app/: its over-the-air updates and its build for an iPhone on a cable.

    python3 scripts/app.py update     Publish app/ as an update. Each installed app takes it the next time it is open.
    python3 scripts/app.py iphone     Build the app and install it on the iPhone that is connected to this Mac.
    python3 scripts/app.py env        Write app/.env.local from the company file, for `npx expo start`.

An update is a folder of static files in the Expo Updates protocol: the bundles and the assets of `expo export`, one
manifest for each platform, and `vercel.json`, which answers `/manifest` with the manifest of the platform and the
runtime version that the app names, and with the signature of that manifest. The key that signs is outside the
repository (`COCONUTS_APP_UPDATES_KEY`, else ~/.config/coconuts/app-updates/private-key.pem); the app has its
certificate from the company file (`app_updates.certificate`) and takes no update that the key did not sign. The
command of `app_updates.deploy` puts the folder online; `{dir}` in it is the folder.

A change of native code (a new native module, a new Expo SDK) needs a new build and a new `runtimeVersion` in
app/app.config.ts: an app takes only the updates of its own runtime version.
"""
from pathlib import Path
import base64
import hashlib
import json
import os
import shlex
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone

sys.path.insert(0, str(Path(__file__).resolve().parent))
import company as company_file  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'app'
OUT = APP / 'dist' / 'coconuts-app-updates'
KEY = Path(os.environ.get('COCONUTS_APP_UPDATES_KEY') or Path.home() / '.config/coconuts/app-updates/private-key.pem')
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
    run('npx', 'expo', 'export', '--platform', 'ios', '--platform', 'android', '--output-dir', str(OUT))
    config = json.loads(run('npx', 'expo', 'config', '--type', 'public', '--json', capture_output=True, text=True).stdout)
    runtime = config['runtimeVersion']
    metadata = json.loads((OUT / 'metadata.json').read_text())['fileMetadata']
    rewrites, headers = [], []
    for platform, files in metadata.items():
        manifest = {
            'id': str(uuid.uuid4()), 'createdAt': datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z'),
            'runtimeVersion': runtime, 'metadata': {}, 'extra': {},
            'launchAsset': asset(OUT, files['bundle'], 'application/javascript', None),
            'assets': [asset(OUT, item['path'], TYPES.get(item['ext'], 'application/octet-stream'), item['ext'])
                       for item in files['assets']],
        }
        body = json.dumps(manifest, separators=(',', ':')).encode()
        name = f'manifests/{platform}-{runtime}.json'
        (OUT / name).parent.mkdir(exist_ok=True)
        (OUT / name).write_bytes(body)
        signature = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', str(KEY)], input=body, capture_output=True,
                                   check=True).stdout
        has = [{'type': 'header', 'key': 'expo-platform', 'value': platform},
               {'type': 'header', 'key': 'expo-runtime-version', 'value': runtime}]
        rewrites.append({'source': '/manifest', 'has': has, 'destination': '/' + name})
        headers.append({'source': '/manifest', 'has': has, 'headers': [
            {'key': 'expo-protocol-version', 'value': '1'}, {'key': 'expo-sfv-version', 'value': '0'},
            {'key': 'cache-control', 'value': 'private, max-age=0'}, {'key': 'content-type', 'value': 'application/json'},
            {'key': 'expo-signature', 'value': f'sig="{base64.b64encode(signature).decode()}", keyid="main"'}]})
        print(f'{platform}: update {manifest["id"]} of runtime version {runtime}')
    (OUT / 'vercel.json').write_text(json.dumps({'rewrites': rewrites, 'headers': headers}))
    run(*[part.replace('{dir}', str(OUT)) for part in shlex.split(updates['deploy'])])


def iphone(found: dict) -> None:
    env(found)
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

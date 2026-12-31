#!/usr/bin/env python3
"""The Expo app of app/: its over-the-air updates and its build for an iPhone on a cable.

    python3 scripts/app.py update     Publish app/ as an update. Each installed app takes it the next time it is open.
    python3 scripts/app.py iphone     Build the app and install it on the iPhone that is connected to this Mac.
    python3 scripts/app.py android    Build the app and install it on the Android phone that is connected to this Mac.
    python3 scripts/app.py mac        Build the app for this Mac, with its desktop widgets, put it in ~/Applications and open it.
    python3 scripts/app.py env        Write app/.env.local from the company file, for `npx expo start`.
    python3 scripts/app.py ipa        Build the app for the App Store: app/ios/build/store/Coconuts.ipa.
    python3 scripts/app.py store      Build the app for the App Store and upload it to App Store Connect.
    python3 scripts/app.py aab        Build the app for Google Play: app/android/build/store/Coconuts.aab, signed with the upload key.
    python3 scripts/app.py play       Build the app for Google Play and upload it to the internal testing track.

An update is a Cloudflare Worker with static assets, in the Expo Updates protocol: the bundles and the assets of
`expo export`, and a script that answers `/manifest` with the manifest of the platform and the runtime version that
the app names, and with the signature of that manifest. The same Worker serves the app for a browser at `/`, and
passes `/relay/...` on to the relay of the company (a service binding to `relay.worker`), which a page of another
origin cannot call. The key that signs is outside the repository
(`COCONUTS_APP_UPDATES_KEY`, else ~/.config/coconuts/app-updates/private-key.pem); the app has its certificate from
the company file (`app_updates.certificate`) and takes no update that the key did not sign. `wrangler deploy` puts
the Worker `app_updates.worker` online in the Cloudflare account of the company.

A company whose updates are at http://127.0.0.1:<port> (a scratch company, docs/app.md) gets the same Worker with
`wrangler dev` on that port of this Mac, in place of `wrangler deploy`.

A build for the App Store has the bundle ID `bundle_ids.phone` of the company file, the date of the day as its version
and the minute as its build number. Xcode signs it for the team of the company with an App Store Connect API key:
`COCONUTS_ASC_KEY` (the .p8 file), `COCONUTS_ASC_KEY_ID` and `COCONUTS_ASC_ISSUER`. When that key may not make
the profiles of the store, `COCONUTS_STORE_PROFILES` names the installed ones (`<bundle ID>=<profile name>,...`). `store` uploads the build and
nothing else: the listing, the screenshots and the submission for review are steps of a person.

A build for Google Play has the same package (`bundle_ids.phone`) and version. Its version code is the minute since
2026-01-01 UTC, as Play allows no more than 2100000000. It is signed with the upload key: `COCONUTS_UPLOAD_KEYSTORE`
(the keystore file), `COCONUTS_UPLOAD_KEYSTORE_PASSWORD`, and `COCONUTS_UPLOAD_KEY_ALIAS` and
`COCONUTS_UPLOAD_KEY_PASSWORD` when they differ from `upload` and the store password. `play` uploads it to the internal
testing track with the service account key in `COCONUTS_PLAY_KEY` (its JSON file), and nothing else.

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
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import quote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import company as company_file  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'app'
OUT = APP / 'dist' / 'updates'
KEY = Path(os.environ.get('COCONUTS_APP_UPDATES_KEY') or Path.home() / '.config/coconuts/app-updates/private-key.pem')
WORKER = '''import manifests from './manifests.json';
import { connector } from './connector.js';
export { ConnectorGrant, Company } from './connector.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const result = await connector(request, env);
    if (result) return result;
    if (url.pathname === '/setup') {
      const html = request.headers.get('accept')?.includes('text/html') && !/curl/i.test(request.headers.get('user-agent'));
      const file = await env.ASSETS.fetch(new URL(html ? '/setup.html' : '/setup.txt', url));
      return new Response(file.body, { status: file.status, headers: {
        'content-type': (html ? 'text/html' : 'text/plain') + '; charset=utf-8', vary: 'Accept, User-Agent',
        'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'", 'x-frame-options': 'DENY',
      } });
    }
    if (url.pathname.startsWith('/relay/')) return env.RELAY.fetch(new Request(`RELAY_URL${url.pathname.slice(6)}${url.search}`, request));
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const file = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
      const result = new Response(file.body, file);
      result.headers.set('Content-Security-Policy', "frame-ancestors 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'");
      result.headers.set('Referrer-Policy', 'no-referrer');
      result.headers.set('X-Frame-Options', 'DENY');
      return result;
    }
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
    try:
        found = company_file.read(path)
    except company_file.CompanyError as error:
        sys.exit(str(error))
    if company_file.made_up(found):
        sys.exit('No company is set: write company.json or set COCONUTS_COMPANY (docs/company.md).')
    os.environ[company_file.ENVIRONMENT] = str(path.resolve())
    return found


def sign_ins(found: dict) -> list[str]:
    """The accounts that a person can sign in with at the server, in the order of the buttons."""
    given = found.get('app_updates', {}).get('connector', {}).get('sign_in', {})
    return [name for name in ('github', 'google') if name in given]


def personal(found: dict) -> bool:
    """Does a personal Google account sign in here? A server of one domain refuses it."""
    google = found.get('app_updates', {}).get('connector', {}).get('sign_in', {}).get('google')
    return google is not None and 'domain' not in google


def addresses(found: dict) -> str:
    """The zone in which each company has its address, or ''."""
    return found.get('app_updates', {}).get('connector', {}).get('sign_in', {}).get('addresses', '')


def env(found: dict) -> None:
    direct = os.environ.get('COCONUTS_APP_DIRECT')
    updates = found.get('app_updates', {})
    # Expo reads `$4` in this file as the name of a variable.
    path, cost = (text.replace('$', r'\$') for text in (os.environ[company_file.ENVIRONMENT], price(found)))
    quote = next((mark for mark in ("'", '"', '`') if mark not in path), '')
    (APP / '.env.local').write_text(f'EXPO_PUBLIC_COCONUTS_RELAY={found["relay"]["url"]}\n'
                                    f'EXPO_PUBLIC_COCONUTS_WEB={updates.get("url", "")}\n'
                                    f'EXPO_PUBLIC_COCONUTS_START={1 if updates.get("connector", {}).get("companies") else ""}\n'
                                    f'EXPO_PUBLIC_COCONUTS_SIGNIN={",".join(sign_ins(found))}\n'
                                    f'EXPO_PUBLIC_COCONUTS_PERSONAL={1 if personal(found) else ""}\n'
                                    f'EXPO_PUBLIC_COCONUTS_ADDRESSES={addresses(found) if sign_ins(found) else ""}\n'
                                    f'EXPO_PUBLIC_COCONUTS_PRICE={cost}\n'
                                    f'EXPO_PUBLIC_COCONUTS_FREE={found.get("free_days", "")}\n'
                                    f'EXPO_PUBLIC_COCONUTS_SITE={found.get("site", {}).get("url", "")}\n'
                                    f'EXPO_PUBLIC_COCONUTS_IPHONE={found.get("site", {}).get("iphone_url", "")}\n'
                                    f'EXPO_PUBLIC_COCONUTS_ANDROID={found.get("android_url", "")}\n'
                                    f'{company_file.ENVIRONMENT}={quote}{path}{quote}\n'
                                    + (f'EXPO_PUBLIC_COCONUTS_DIRECT={direct}\n' if direct else ''))


def digest(data: bytes) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')


def asset(export: Path, path: str, kind: str, extension: str | None) -> dict:
    data = (export / path).read_bytes()
    out = {'hash': digest(data), 'key': hashlib.md5(data).hexdigest(), 'contentType': kind, 'url': path}
    if extension is not None:
        out['fileExtension'] = '.' + extension
    return out


def settings(found: dict) -> str:
    """The wrangler.toml of the Worker of the updates. An address of the company's own (not *.workers.dev, not this
    computer) becomes a custom domain of the Worker, and then the Worker has no workers.dev address beside it."""
    updates = found['app_updates']
    config = updates.get('connector', {})
    host = urlsplit(updates['url']).hostname or ''
    own = host != '127.0.0.1' and not host.endswith('.workers.dev')
    limits = (f'\n[[ratelimits]]\nname = "MCP_LIMIT"\nnamespace_id = "{config["rate_limit"]}"\n'
              'simple = { limit = 120, period = 60 }\n') if config else ''
    if config.get('companies'):
        limits += (f'\n[[ratelimits]]\nname = "START_LIMIT"\nnamespace_id = "{config["companies"]}"\n'
                   'simple = { limit = 5, period = 60 }\n')
    return (
        f'name = "{updates["worker"]}"\naccount_id = "{found["cloudflare_account_id"]}"\nmain = "worker.js"\n'
        f'compatibility_date = "2026-09-10"\nworkers_dev = {"false" if own else "true"}\npreview_urls = false\n\n'
        '[observability]\nenabled = false\n\n'
        '[[durable_objects.bindings]]\nname = "GRANTS"\nclass_name = "ConnectorGrant"\n\n'
        '[[durable_objects.bindings]]\nname = "COMPANIES"\nclass_name = "Company"\n\n'
        '[[migrations]]\ntag = "v1"\nnew_sqlite_classes = ["ConnectorGrant"]\n\n'
        '[[migrations]]\ntag = "v2"\nnew_sqlite_classes = ["Company"]\n\n'
        '[assets]\nrun_worker_first = ["/", "/index.html", "/setup", "/mcp", "/oauth/*", "/.well-known/*", "/webhook/*", "/connect/*", "/company", "/company/*", "/signin/*", "/delete-account"]\ndirectory = "./public"\nbinding = "ASSETS"\nhtml_handling = "none"\nnot_found_handling = "none"\n'
        '\n[browser]\nbinding = "BROWSER"\n'  # Draws the pictures of widgets for a chat (app/connector/pictures.tsx).
        f'\n[[services]]\nbinding = "WIDGETS"\nservice = "{found["relay"]["worker"]}"\nentrypoint = "WidgetData"\n'
        f'\n[[services]]\nbinding = "RELAY"\nservice = "{found["relay"]["worker"]}"\n' + limits
        + (f'\n[[routes]]\npattern = "{host}"\ncustom_domain = true\n' if own else '')
        # The address of each company. A custom domain of another Worker in the zone keeps its own address.
        + (f'\n[[routes]]\npattern = "*.{addresses(found)}/*"\nzone_name = "{addresses(found)}"\n' if own and addresses(found) else ''))


def callbacks(found: dict) -> dict:
    """The address that each AI client of the company file returns to after a person approves it."""
    config = found['app_updates'].get('connector', {})
    return {name: config[name.lower()] for name in ('Claude', 'ChatGPT', 'Codex') if config.get(name.lower())}


def plan(found: dict) -> dict | None:
    """What a company pays on this server, and where. Without `checkout_url` the server asks for no payment."""
    if 'checkout_url' not in found:
        if 'free_days' in found:
            sys.exit('free_days says when a new person needs a seat, and only checkout_url sells one. Give both (docs/company.md).')
        return None
    if 'monthly_price_per_user' not in found:
        sys.exit('checkout_url sells the plan at monthly_price_per_user. Give both (docs/company.md).')
    return {'price': found['monthly_price_per_user'], 'checkout': found['checkout_url'], 'app': found.get('bundle_ids', {}).get('phone'),
            'free': found.get('free_days')}


def price(found: dict) -> str:
    """The price that the app shows, or '' where the server sells no plan."""
    return (plan(found) or {}).get('price', '')


def worker(folder: Path, found: dict, manifests: dict) -> None:
    from connect import bundle
    updates = found['app_updates']
    (folder / 'manifests.json').write_text(json.dumps(manifests))
    config = updates.get('connector', {})
    bundle(folder / 'connector.js', updates['url'], found['relay']['url'], callbacks=callbacks(found), sign_in=config.get('sign_in'),
           plan=plan(found), github_app=config.get('github_app'), sources=config.get('sources'))
    source = WORKER.replace('RELAY_URL', found['relay']['url'])
    if sold := plan(found):  # The checkout of the store opens in a frame of the app.
        source = source.replace("frame-src 'none'", 'frame-src {0.scheme}://{0.netloc}'.format(urlsplit(sold['checkout'])))
    (folder / 'worker.js').write_text(source)
    (folder / 'wrangler.toml').write_text(settings(found))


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
    run(sys.executable, str(ROOT / 'scripts/connect.py'), str(public), updates['url'], found['relay']['url'])
    config = json.loads(run('npx', 'expo', 'config', '--type', 'public', '--json', capture_output=True, text=True).stdout)
    metadata = json.loads((public / 'metadata.json').read_text())['fileMetadata']
    manifests = {}
    for platform, files in metadata.items():
        if platform == 'web':
            continue
        runtime = config[platform]['runtimeVersion']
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
    worker(OUT, found, manifests)
    local = urlsplit(updates['url'])
    if local.hostname == '127.0.0.1':
        print(f'Serving the update at {updates["url"]} until Ctrl-C.')
        run('npx', '--yes', 'wrangler@4', 'dev', '--ip', '127.0.0.1', '--port', str(local.port or 80), cwd=OUT)
    else:
        run('npx', '--yes', 'wrangler@4', 'deploy', cwd=OUT)


def iphone(found: dict) -> None:
    env(found)
    # A build by cable has a development profile, so its device token is one of the APNs sandbox (docs/app.md, Notifications).
    os.environ['COCONUTS_PUSH_ENVIRONMENT'] = 'development'
    run('npx', 'expo', 'prebuild', '--platform', 'ios', '--clean')
    devices = json.loads(run('xcrun', 'devicectl', 'list', 'devices', '--json-output', '/dev/stdout', '--quiet',
                             capture_output=True, text=True).stdout)['result']['devices']
    ready = [d for d in devices if d['hardwareProperties'].get('platform') == 'iOS'
             and d['hardwareProperties'].get('reality') != 'simulated'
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


def mac(found: dict) -> None:
    """The same app on this Mac, with Mac Catalyst (app/plugins/mac.js), so its widget goes on the desktop."""
    env(found)
    os.environ['COCONUTS_MAC'] = '1'
    run('npx', 'expo', 'prebuild', '--platform', 'ios', '--clean')
    built = APP / 'ios' / 'build'
    # A development build for this Mac. Xcode makes its Mac Catalyst profile, with the App Group, from the account of the
    # team in Xcode (Settings, Accounts), or from the App Store Connect API key when COCONUTS_ASC_KEY is set.
    run('xcodebuild', '-workspace', 'Coconuts.xcworkspace', '-scheme', 'Coconuts', '-configuration', 'Release',
        '-destination', 'platform=macOS,variant=Mac Catalyst', '-derivedDataPath', str(built), '-allowProvisioningUpdates',
        *connect_key(), f'DEVELOPMENT_TEAM={found["apple_team_id"]}', 'CODE_SIGN_STYLE=Automatic', 'build', cwd=APP / 'ios')
    # macOS lists the widgets of an app that is in a folder of applications.
    into = Path(os.environ.get('COCONUTS_MAC_APPS') or Path.home() / 'Applications') / 'Coconuts.app'
    into.parent.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(into, ignore_errors=True)
    run('ditto', str(built / 'Build/Products/Release-maccatalyst/Coconuts.app'), str(into))
    run('open', str(into))
    print(f'Coconuts is in {into}. Add its widget from Edit Widgets in Notification Center or on the desktop.')


def android(found: dict) -> None:
    env(found)
    sdk = os.environ.setdefault('ANDROID_HOME', str(Path.home() / 'Library/Android/sdk'))
    adb = shutil.which('adb') or str(Path(sdk) / 'platform-tools/adb')
    # A phone, not an emulator; ANDROID_SERIAL chooses one when several are on the cable.
    listed = [line.split() for line in run(adb, 'devices', capture_output=True, text=True).stdout.splitlines()[1:]]
    ready = [fields[0] for fields in listed if len(fields) == 2 and fields[1] == 'device'
             and not fields[0].startswith('emulator-')]
    serial = os.environ.get('ANDROID_SERIAL') or (ready[0] if ready else '')
    if not serial:
        sys.exit('No Android phone is connected. Connect it with a cable, allow USB debugging on it, and run this again.')
    abi = run(adb, '-s', serial, 'shell', 'getprop', 'ro.product.cpu.abi', capture_output=True, text=True).stdout.strip()
    run('npx', 'expo', 'prebuild', '--platform', 'android', '--clean')
    # The release variant of the template is signed with the debug key of the project: right for a phone on the cable,
    # and a store build is signed elsewhere. It has the bundle in it and takes updates, as a store build does.
    if not (APP / 'android/app/google-services.json').is_file():
        print('No google-services.json was found (docs/app.md, Notifications): this build gets no notifications.')
    run('./gradlew', 'assembleRelease', f'-PreactNativeArchitectures={abi}', cwd=APP / 'android')
    run(adb, '-s', serial, 'install', '-r', str(APP / 'android/app/build/outputs/apk/release/app-release.apk'))
    # A scratch company has its relay and its updates on this Mac: the phone reaches them on the same ports.
    for url in (found['relay']['url'], (found.get('app_updates') or {}).get('url', '')):
        where = urlsplit(url)
        if where.hostname == '127.0.0.1' and where.port:
            run(adb, '-s', serial, 'reverse', f'tcp:{where.port}', f'tcp:{where.port}')
    model = run(adb, '-s', serial, 'shell', 'getprop', 'ro.product.model', capture_output=True, text=True).stdout.strip()
    print(f'Coconuts is on {model} ({serial}).')


def connect_key() -> list[str]:
    """The arguments with which Xcode makes the profiles of a build with the App Store Connect API key, or [] with no key."""
    if not os.environ.get('COCONUTS_ASC_KEY'):
        return []
    return ['-authenticationKeyPath', str(Path(os.environ['COCONUTS_ASC_KEY']).expanduser().resolve()),
            '-authenticationKeyID', os.environ['COCONUTS_ASC_KEY_ID'], '-authenticationKeyIssuerID', os.environ['COCONUTS_ASC_ISSUER']]


def ipa(found: dict) -> Path:
    missing = [name for name in ('COCONUTS_ASC_KEY', 'COCONUTS_ASC_KEY_ID', 'COCONUTS_ASC_ISSUER') if not os.environ.get(name)]
    if missing:
        sys.exit(f'Set {", ".join(missing)}: the App Store Connect API key that signs and uploads the build.')
    key = connect_key()
    now = datetime.now(timezone.utc)
    os.environ.update(COCONUTS_STORE='1', COCONUTS_STORE_VERSION=os.environ.get('COCONUTS_STORE_VERSION') or now.strftime('%Y.%-m.%-d'),
                      COCONUTS_STORE_BUILD=now.strftime('%Y%m%d%H%M'))
    env(found)
    run('npx', 'expo', 'prebuild', '--platform', 'ios', '--clean')
    out = APP / 'ios' / 'build' / 'store'
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    archive = out / 'Coconuts.xcarchive'
    run('xcodebuild', '-workspace', 'Coconuts.xcworkspace', '-scheme', 'Coconuts', '-configuration', 'Release',
        '-destination', 'generic/platform=iOS', '-archivePath', str(archive), *key,
        f'DEVELOPMENT_TEAM={found["apple_team_id"]}', 'CODE_SIGN_STYLE=Automatic', 'archive', cwd=APP / 'ios')
    # Xcode makes the profiles of the store itself when the key may (an Admin key). With another key, name the
    # profiles that are installed on this Mac: COCONUTS_STORE_PROFILES="<bundle ID>=<profile name>,...".
    profiles = [pair.split('=', 1) for pair in os.environ.get('COCONUTS_STORE_PROFILES', '').split(',') if '=' in pair]
    signing = '<key>signingStyle</key><string>automatic</string>' if not profiles else (
        '<key>signingStyle</key><string>manual</string>\n  <key>provisioningProfiles</key><dict>'
        + ''.join(f'<key>{bundle.strip()}</key><string>{name.strip()}</string>' for bundle, name in profiles) + '</dict>')
    options = out / 'ExportOptions.plist'
    options.write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>{found["apple_team_id"]}</string>
  {signing}
</dict></plist>
''')
    run('xcodebuild', '-exportArchive', '-archivePath', str(archive), '-exportOptionsPlist', str(options),
        '-exportPath', str(out), *key, cwd=APP / 'ios')
    print(f'{out / "Coconuts.ipa"}: version {os.environ["COCONUTS_STORE_VERSION"]}, build {os.environ["COCONUTS_STORE_BUILD"]}.')
    return out / 'Coconuts.ipa'


def store(found: dict) -> None:
    # altool finds the key file by its ID in ~/.appstoreconnect/private_keys, or in the folder that API_PRIVATE_KEYS_DIR names.
    os.environ.setdefault('API_PRIVATE_KEYS_DIR', str(Path(os.environ.get('COCONUTS_ASC_KEY', '')).expanduser().resolve().parent))
    run('xcrun', 'altool', '--upload-app', '-f', str(ipa(found)), '--type', 'ios',
        '--apiKey', os.environ['COCONUTS_ASC_KEY_ID'], '--apiIssuer', os.environ['COCONUTS_ASC_ISSUER'])
    print('Uploaded to App Store Connect. The build shows there when Apple has processed it.')


def aab(found: dict) -> Path:
    keystore = os.environ.get('COCONUTS_UPLOAD_KEYSTORE', '')
    password = os.environ.get('COCONUTS_UPLOAD_KEYSTORE_PASSWORD', '')
    if not keystore or not password:
        sys.exit('Set COCONUTS_UPLOAD_KEYSTORE and COCONUTS_UPLOAD_KEYSTORE_PASSWORD: the upload key that signs the build.')
    keystore = str(Path(keystore).expanduser().resolve())
    alias = os.environ.get('COCONUTS_UPLOAD_KEY_ALIAS') or 'upload'
    key_password = os.environ.get('COCONUTS_UPLOAD_KEY_PASSWORD') or password
    expected = certificate_sha256(run('keytool', '-exportcert', '-rfc', '-keystore', keystore, '-alias', alias,
                                      '-storepass:env', 'COCONUTS_UPLOAD_KEYSTORE_PASSWORD',
                                      capture_output=True, text=True).stdout)
    now = datetime.now(timezone.utc)
    # Play takes a version code of at most 2100000000, so the minute of the iPhone build (202612171030) cannot be one.
    # The minute since 2026 grows with each build and stays below that for thousands of years.
    code = int((now - datetime(2026, 1, 1, tzinfo=timezone.utc)).total_seconds() // 60)
    os.environ.update(COCONUTS_STORE='1', COCONUTS_STORE_VERSION=os.environ.get('COCONUTS_STORE_VERSION') or now.strftime('%Y.%-m.%-d'),
                      COCONUTS_STORE_VERSION_CODE=str(code))
    env(found)
    os.environ.setdefault('ANDROID_HOME', str(Path.home() / 'Library/Android/sdk'))
    run('npx', 'expo', 'prebuild', '--platform', 'android', '--clean')
    package = found['bundle_ids']['phone']
    services = APP / 'android/app/google-services.json'
    if not services.is_file() or package not in services.read_text():
        sys.exit(f'No google-services.json with the Android app {package} was found (docs/app.md, Notifications). '
                 'A store build without it gets no notifications.')
    # The template signs the release variant with the debug key. The injected properties, which Android Studio uses
    # for a signed bundle, sign it with the upload key instead; Gradle reads them from the environment, not argv.
    signing = {'store.file': keystore, 'store.password': password, 'key.alias': alias, 'key.password': key_password}
    gradle = {**os.environ, **{f'ORG_GRADLE_PROJECT_android.injected.signing.{name}': value for name, value in signing.items()}}
    run('./gradlew', 'bundleRelease', cwd=APP / 'android', env=gradle)
    out = APP / 'android' / 'build' / 'store'
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    bundle = out / 'Coconuts.aab'
    shutil.copy(APP / 'android/app/build/outputs/bundle/release/app-release.aab', bundle)
    signed = certificate_sha256(run('keytool', '-printcert', '-rfc', '-jarfile', str(bundle), capture_output=True, text=True).stdout)
    if signed != expected:
        sys.exit(f'{bundle} is not signed with the upload key ({signed or "no signature"}, expected {expected}).')
    print(f'{bundle}: {package}, version {os.environ["COCONUTS_STORE_VERSION"]}, version code {code}, upload key {expected}.')
    return bundle


def certificate_sha256(pem: str) -> str:
    """The SHA-256 of the first certificate in keytool's -rfc output."""
    body = pem.split('-----BEGIN CERTIFICATE-----', 1)[-1].split('-----END CERTIFICATE-----', 1)[0]
    if '-----END' in pem and body.strip():
        return hashlib.sha256(base64.b64decode(''.join(body.split()))).hexdigest().upper()
    return ''


def play(found: dict) -> None:
    key_file = os.environ.get('COCONUTS_PLAY_KEY', '')
    if not key_file:
        sys.exit('Set COCONUTS_PLAY_KEY: the JSON key of a service account that may release the app in the Play Console.')
    account = json.loads(Path(key_file).expanduser().read_text())
    bundle = aab(found)
    token = google_token(account, 'https://www.googleapis.com/auth/androidpublisher')
    package = quote(found['bundle_ids']['phone'])
    api = f'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{package}/edits'
    edit = google(token, 'POST', api, {})['id']
    uploaded = google(token, 'POST', f'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/{package}'
                      f'/edits/{edit}/bundles?uploadType=media', bundle.read_bytes(), 'application/octet-stream')
    code = str(uploaded['versionCode'])
    # A Play app that has never been published takes only draft releases; a person rolls the draft out once.
    for status in ('completed', 'draft'):
        release = {'track': 'internal', 'releases': [{'versionCodes': [code], 'status': status}]}
        try:
            google(token, 'PUT', f'{api}/{edit}/tracks/internal', release)
            google(token, 'POST', f'{api}/{edit}:commit', {})
            break
        except GoogleError as error:
            if status == 'draft' or 'draft' not in str(error).lower():
                raise
    print(f'Uploaded version code {code} to the internal testing track of Google Play ({status}).')


class GoogleError(Exception):
    pass


def google_token(account: dict, scope: str) -> str:
    def part(value: dict) -> str:
        return base64.urlsafe_b64encode(json.dumps(value, separators=(',', ':')).encode()).decode().rstrip('=')
    now = int(time.time())
    claims = {'iss': account['client_email'], 'scope': scope, 'aud': account['token_uri'], 'iat': now, 'exp': now + 3600}
    unsigned = part({'alg': 'RS256', 'typ': 'JWT'}) + '.' + part(claims)
    with tempfile.TemporaryDirectory() as folder:
        key = Path(folder) / 'key.pem'
        key.touch(mode=0o600)
        key.write_text(account['private_key'])
        signature = run('openssl', 'dgst', '-sha256', '-sign', str(key), input=unsigned.encode(), capture_output=True).stdout
    assertion = unsigned + '.' + base64.urlsafe_b64encode(signature).decode().rstrip('=')
    form = f'grant_type={quote("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion={assertion}'.encode()
    return google('', 'POST', account['token_uri'], form, 'application/x-www-form-urlencoded')['access_token']


def google(token: str, method: str, url: str, body: dict | bytes, kind: str = 'application/json') -> dict:
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, method=method, headers={'Content-Type': kind})
    if token:
        request.add_header('Authorization', f'Bearer {token}')
    try:
        with urllib.request.urlopen(request, timeout=600) as answer:
            return json.loads(answer.read() or b'{}')
    except urllib.error.HTTPError as error:
        raise GoogleError(f'{method} {url.split("?")[0]}: {error.code} {error.read().decode(errors="replace")}') from None


if __name__ == '__main__':
    actions = {'update': update, 'iphone': iphone, 'mac': mac, 'android': android, 'env': env, 'ipa': ipa, 'store': store,
               'aab': aab, 'play': play}
    action = sys.argv[1] if len(sys.argv) == 2 else ''
    if action not in actions:
        sys.exit(__doc__)
    actions[action](company())

#!/usr/bin/env python3
"""The store video and the store screenshots of the app, made by one command (docs/app.md, "Store media").

It starts the scratch server (scripts/app_scratch.py) and the made-up company Acme on it, lets in an agent of the member
Ann through MCP, as Claude is let in, and the agent fills her list with made-up numbers. It builds the release app for a
simulator against that server, joins Acme there with an invite of Ann, and records a story. Ann sees a widget arrive
through MCP and opens it as the figures change. The same run takes the screenshots. Nothing here reads a
real company, and nothing is sent to a store.

    python3 scripts/store_media.py --out out/store                       # iPhone 6.9"
    python3 scripts/store_media.py --out out/store --device 'iPad Pro 13-inch (M5)' --kind ipad
    python3 scripts/store_media.py --out out/store --kind android        # Google Play, on a running emulator
    python3 scripts/store_media.py --out out/store --skip-build          # the app of the last run is on the simulator

It needs a Mac with Xcode, Node 22, `npm ci` in `relay/` and `app/`, Maestro and ffmpeg. `--kind android` needs the
Android SDK and Java 17 in place of Xcode, and an emulator that runs (`--device` takes its serial). Google Play takes
a phone screenshot of 9:16, so a higher one gets its own background on both sides.
"""
from __future__ import annotations

import argparse
import base64
from datetime import date, timedelta
import hashlib
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import subprocess
import threading
import time
from urllib.parse import parse_qs, urlencode, urlsplit

from app_scratch import ROOT, Stack

APP = ROOT / 'app'
MEMBER = 'Ann'
QUESTION = 'How many sales came in today?'
BEAT = 1.2      # seconds that the story rests on a screen (the flow calls /beat)
LONGEST = 30    # seconds: the longest App Preview that Apple takes
# The size of an App Preview and the least size of a screenshot, by the kind of device.
KINDS = {'iphone': {'video': (886, 1920), 'device': 'iPhone 18 Pro Max'},
         'ipad': {'video': (1200, 1600), 'device': 'iPad Pro 13-inch (M5)'},
         'android': {'video': (1080, 1920), 'device': ''}}
ANDROID_PACKAGE = 'com.acme.coconuts.media'   # its own package: the run clears the data of the app it drives

BARS = [38, 41, 36, 44, 47, 43, 52, 49, 55, 58, 54, 61, 66, 63]
TOMORROW = (date.today() + timedelta(days=1)).isoformat()
# A color of its own for each subject, as docs/mcp.md says. A task list has none.
SEED = [
    ({'key': 'finance', 'color': 'green'}, 'large', 'Updated a minute ago.', [
        {'kind': 'hero', 'label': 'GMV · 30 days', 'value': '$184,200', 'bars': BARS,
         'delta': {'text': '12%', 'label': 'since last month', 'up': True}},
        {'label': 'GMV · 365 days', 'value': '$1.9M'},
        {'label': 'Revenue', 'value': '$22,104', 'delta': {'text': '9%', 'up': True}},
        {'label': 'Net income', 'value': '$8,410'}]),
    ({'key': 'support', 'color': 'teal'}, 'small', 'Two tickets wait longer than a day.', [
        {'kind': 'hero', 'label': 'Incoming · 7 days', 'value': '212', 'bars': [31, 28, 35, 22, 30, 37, 29],
         'delta': {'text': '8%', 'label': 'since last week', 'up': True, 'rise': False}},
        {'label': 'Open', 'value': '14'},
        {'label': 'Unassigned', 'value': '2'},
        {'label': 'Closed · 24 hours', 'value': '36'}]),
    ({'key': 'product', 'color': 'violet'}, 'small', 'The release of Thursday is on time.', [
        {'kind': 'hero', 'label': 'Waiting on a person', 'value': '3', 'squares': [
            {'label': 'Waiting', 'value': 3}, {'label': 'In work', 'value': 5}, {'label': 'Done', 'value': 9}]},
        {'label': 'To-dos', 'value': '17'},
        {'label': 'Releases', 'value': '4', 'note': 'this week'}]),
    ({'key': 'marketing', 'color': 'pink'}, 'medium', 'The launch post is the best of the month.', [
        {'kind': 'hero', 'label': 'Visitors · 7 days', 'value': '18,430', 'bars': [22, 25, 24, 28, 31, 27, 33],
         'delta': {'text': '6%', 'label': 'since last week', 'up': True}},
        {'label': 'Signups', 'value': '412'},
        {'label': 'Emails sent', 'value': '3'},
        {'label': 'Posts', 'value': '5'}]),
    ({'title': 'Needs me'}, 'medium', 'From the calendar and the inbox of the shop.', [
        {'kind': 'list', 'label': 'Needs me', 'tasks': True, 'rows': [
            {'title': 'Approve the sale email', 'detail': 'Can it go out?', 'due': TOMORROW},
            {'title': 'Pick the shirt photos', 'detail': 'Which five?'},
            {'title': 'Name the new color', 'detail': 'Sand or stone?'}]}]),
    ({'title': 'Open issues', 'color': 'violet'}, 'small', 'From acme/shop and acme/site.', [
        {'kind': 'hero', 'label': 'Open', 'value': '12', 'bars': [21, 19, 20, 17, 16, 14, 12],
         'delta': {'text': '9 in a week', 'up': True, 'rise': False}}]),
    ({'title': 'Checkout', 'color': 'orange'}, 'small', 'Of the carts of the last hour.', [
        {'kind': 'hero', 'label': 'Paid', 'value': '72%', 'delta': {'text': '4 points', 'up': True}}]),
    ({'title': 'Pull requests to review', 'color': 'blue'}, 'medium', 'From acme/shop and acme/site.', [
        {'kind': 'list', 'label': 'Waiting for a review', 'rows': [
            {'title': 'Keep the cart', 'detail': 'shop · 2 days', 'urgent': True},
            {'title': 'Faster search', 'detail': 'site · 5 hours'},
            {'title': 'Invoices as PDF', 'detail': 'shop · 1 hour'}]}]),
]
ANSWERS = [('From all stores, refunds included.', '42', [3, 5, 4, 7, 6, 8, 9]),
           ('From all stores. Three refunds are left out.', '39', [3, 4, 4, 6, 6, 7, 9])]


def run(command: list[str], **more) -> subprocess.CompletedProcess:
    return subprocess.run(command, check=True, **more)


def device_id(name: str) -> str:
    listed = json.loads(run(['xcrun', 'simctl', 'list', 'devices', 'available', '-j'], capture_output=True).stdout)
    for devices in listed['devices'].values():
        for device in devices:
            if name in (device['name'], device['udid']):
                return device['udid']
    raise SystemExit(f'No simulator is named {name}. `xcrun simctl list devices available` lists them.')


def company_file(folder: Path, relay: str, android: bool = False) -> Path:
    """The example company with the scratch server, and no updates: the build keeps to this server."""
    company = json.loads((ROOT / 'company.example.json').read_text())
    company['relay']['url'] = relay
    company.pop('app_updates', None)
    if android:
        company['bundle_ids']['exact'] = ANDROID_PACKAGE
    path = folder / 'company.json'
    path.write_text(json.dumps(company))
    return path


def app_env(company: Path, relay: str) -> dict:
    """The app of the scratch server, which is its relay and its address. A value set here wins over app/.env.local."""
    return dict(os.environ, COCONUTS_COMPANY=str(company), EXPO_PUBLIC_COCONUTS_RELAY=relay, EXPO_PUBLIC_COCONUTS_WEB=relay,
                EXPO_PUBLIC_COCONUTS_START='1', CI='1')


def build(udid: str, company: Path, relay: str, log: Path) -> None:
    env = app_env(company, relay)
    with open(log, 'wb') as output:
        for command in (['npx', 'expo', 'prebuild', '--platform', 'ios', '--clean'],
                        ['npx', 'expo', 'run:ios', '--configuration', 'Release', '--device', udid, '--no-bundler']):
            if subprocess.run(command, cwd=APP, env=env, stdin=subprocess.DEVNULL, stdout=output, stderr=output).returncode:
                raise SystemExit(f'The build failed: {log}')


def adb_tool() -> str:
    return shutil.which('adb') or str(Path(os.environ.get('ANDROID_HOME') or Path.home() / 'Library/Android/sdk') / 'platform-tools/adb')


def adb(serial: str, *command: str, **more) -> subprocess.CompletedProcess:
    return run([adb_tool(), '-s', serial, *command], **more)


def emulator(name: str | None) -> str:
    listed = [line.split() for line in run([adb_tool(), 'devices'], capture_output=True, text=True).stdout.splitlines()[1:]]
    ready = [fields[0] for fields in listed if len(fields) == 2 and fields[1] == 'device']
    if name:
        if name not in ready:
            raise SystemExit(f'No Android device {name} is ready. `adb devices` lists them.')
        return name
    emulators = [serial for serial in ready if serial.startswith('emulator-')]
    if not emulators:
        raise SystemExit('No Android emulator runs. Start one, or name a device with --device.')
    return emulators[0]


def build_android(serial: str, company: Path, relay: str, log: Path) -> None:
    """The release app of scripts/app.py for this device: it also forwards the port of the scratch server."""
    env = dict(app_env(company, relay), ANDROID_SERIAL=serial)
    with open(log, 'wb') as output:
        if subprocess.run(['python3', str(ROOT / 'scripts/app.py'), 'android'], env=env, stdin=subprocess.DEVNULL,
                          stdout=output, stderr=output).returncode:
            raise SystemExit(f'The build failed: {log}')


def demo_bar(serial: str, on: bool) -> None:
    """The status bar of a store picture: 9:41, full signal, full battery, no notification."""
    send = ['shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command']
    if not on:
        adb(serial, *send, 'exit', capture_output=True, timeout=30)
        return
    adb(serial, 'shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1')
    for words in (['enter'], ['clock', '-e', 'hhmm', '0941'], ['notifications', '-e', 'visible', 'false'],
                  ['battery', '-e', 'level', '100', '-e', 'plugged', 'false'],
                  ['network', '-e', 'wifi', 'show', '-e', 'level', '4'],
                  ['network', '-e', 'mobile', 'show', '-e', 'datatype', 'none', '-e', 'level', '4']):
        adb(serial, *send, *words, capture_output=True)


def fit_play(shot: Path) -> None:
    """Google Play takes a phone screenshot of 9:16: a higher one gets the color of its own edge on both sides."""
    size = run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0',
                str(shot)], capture_output=True, text=True).stdout.strip().split(',')
    width, height = int(size[0]), int(size[1])
    wide = (height * 9 // 16 + 1) // 2 * 2
    if wide <= width:
        return
    color = run(['ffmpeg', '-v', 'error', '-i', str(shot), '-vf', f'crop=1:1:2:{height // 2}', '-f', 'rawvideo', '-pix_fmt',
                 'rgb24', '-'], capture_output=True).stdout[:3].hex()
    padded = shot.with_suffix('.fit.png')
    run(['ffmpeg', '-y', '-v', 'error', '-i', str(shot), '-vf', f'pad={wide}:{height}:(ow-iw)/2:0:color=0x{color}', str(padded)])
    padded.replace(shot)


def send(site: str, method: str, path: str, body: dict | None = None, headers: dict | None = None,
         form: bool = False) -> tuple[int, dict, dict]:
    """One request to the scratch server, which follows no redirect: the status, the headers and the JSON answer."""
    where = urlsplit(site)
    connection = HTTPConnection(where.hostname, where.port, timeout=30)
    data = None if body is None else (urlencode(body) if form else json.dumps(body)).encode()
    kind = 'application/x-www-form-urlencoded' if form else 'application/json'
    try:
        connection.request(method, path, data, {'Content-Type': kind, **(headers or {})})
        answer = connection.getresponse()
        text = answer.read().decode()
        try:
            found = json.loads(text) if text else {}
        except ValueError:
            found = {'text': text[:500]}
        return answer.status, {name.lower(): value for name, value in answer.getheaders()}, found
    finally:
        connection.close()


class Agent:
    """The agent of Ann, an MCP client of the scratch server. Ann starts Acme from her computer and lets the agent in
    as she lets in Claude (docs/mcp.md): the same registration, the same approval and the same token."""

    VERSION = '2026-07-28'

    def __init__(self, site: str, callback: str):
        self.site, self.number, self.lock = site, 0, threading.Lock()
        made = self.ask('POST', '/company', {'name': 'Acme', 'member': MEMBER, 'device_name': f'Computer of {MEMBER}'})
        self.route, self.device = made['route'], made['token']
        resource = site + '/mcp'
        client = self.ask('POST', '/oauth/register', {
            'client_name': 'Store media', 'token_endpoint_auth_method': 'none', 'scope': 'widgets', 'redirect_uris': [callback],
            'grant_types': ['authorization_code', 'refresh_token'], 'response_types': ['code']}, expect=201)['client_id']
        verifier = secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        status, headers, _ = send(site, 'GET', '/oauth/authorize?' + urlencode({
            'client_id': client, 'redirect_uri': callback, 'state': secrets.token_urlsafe(16), 'response_type': 'code',
            'scope': 'widgets', 'resource': resource, 'code_challenge_method': 'S256', 'code_challenge': challenge}))
        if status != 303:
            raise SystemExit(f'The scratch server did not ask Ann to approve the agent ({status}).')
        # Ann allows it on her computer, as the app does: the app makes the link of a device for the agent.
        link = self.company('/v1/device/invite', {})['link']
        decided = self.ask('POST', '/oauth/decide', {'request': headers['location'].split('#approve/')[1], 'approve': True,
                                                     'link': link}, {'Cookie': headers['set-cookie'].split(';')[0]})
        code = parse_qs(urlsplit(decided['redirect']).query)['code'][0]
        self.access = self.ask('POST', '/oauth/token', {
            'grant_type': 'authorization_code', 'code': code, 'redirect_uri': callback, 'code_verifier': verifier,
            'client_id': client, 'resource': resource}, form=True)['access_token']

    def ask(self, method: str, path: str, body: dict, headers: dict | None = None, form: bool = False, expect: int = 200) -> dict:
        status, _, answer = send(self.site, method, path, body, headers, form)
        if status != expect:
            raise SystemExit(f'The scratch server answered {path} with {status}: {answer}')
        return answer

    def company(self, path: str, body: dict) -> dict:
        """A route of Acme, with the device of Ann's computer."""
        return self.ask('POST', f'/company/{self.route}{path}', body, {'Authorization': 'Bearer ' + self.device})

    def invite(self) -> str:
        """The address of an invite of Ann: the simulator joins Acme with it. The app joins as soon as the typed text
        reads as an invite, and by then the first link of the address, the one it uses, is complete."""
        made = self.company('/v1/device/invite', {'phone': True})
        phone, link = (made[part].removeprefix('coconut://pair/') for part in ('phone', 'link'))
        return f'{self.site}/setup#invite/{phone}/{link}'

    def call(self, name: str, arguments: dict) -> dict:
        with self.lock:
            self.number += 1
            number = self.number
        meta = {'io.modelcontextprotocol/protocolVersion': self.VERSION, 'io.modelcontextprotocol/clientCapabilities': {},
                'io.modelcontextprotocol/clientInfo': {'name': 'store-media', 'version': '1'}}
        answer = self.ask('POST', '/mcp', {
            'jsonrpc': '2.0', 'id': number, 'method': 'tools/call', 'params': {'name': name, 'arguments': arguments, '_meta': meta}}, {
            'Accept': 'application/json, text/event-stream', 'Authorization': 'Bearer ' + self.access,
            'MCP-Protocol-Version': self.VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': name})
        result = answer.get('result') or {}
        if result.get('isError') is not False:
            raise SystemExit(f'The tool {name} failed: {answer}')
        return json.loads(result['content'][0]['text'])


def seed(agent: Agent) -> None:
    for where, size, line, tiles in SEED:
        saved = agent.call('save_widget', {**where, 'content': {'tiles': tiles}, 'line': line, 'usage': {'cost_usd': 0.04}})
        agent.call('resize_widget', {'key': saved['key'], 'size': size})


class Story:
    """The agent of the story, and the clock of the video: the flow calls /mark when the story starts and ends,
    and /beat to rest on a screen."""

    def __init__(self, agent: Agent):
        self.agent = agent
        self.key, self.marks = None, []
        story = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_GET(self):
                status = 200
                try:
                    if self.path == '/beat':
                        time.sleep(BEAT)
                    elif self.path == '/start':
                        story.key = story.agent.call('save_widget', {'title': 'Sales today', 'color': 'green', 'question': QUESTION,
                                                                      'working': True})['key']
                    elif self.path in ('/first', '/change'):
                        line, value, bars = ANSWERS[int(self.path == '/change')]
                        story.agent.call('save_widget', {
                            'key': story.key, 'line': line, 'usage': {'cost_usd': 0.03},
                            'content': {'tiles': [{'kind': 'hero', 'label': 'Sales', 'value': value, 'bars': bars}]}})
                    else:
                        story.marks.append(time.monotonic())
                except SystemExit as error:   # The flow then waits in vain and fails with its log.
                    print(error, flush=True)
                    status = 500
                self.send_response(status)
                self.send_header('Content-Length', '0')
                self.end_headers()

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.server.daemon_threads = True
        self.url = f'http://127.0.0.1:{self.server.server_address[1]}/mark'
        threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': .1}, daemon=True).start()


def flows(folder: Path, bundle: str, link: str, mark: str, kind: str) -> tuple[Path, Path]:
    head = f'appId: {bundle}\n---\n'
    pair = folder / 'pair.yaml'
    # A busy emulator takes minutes to type the long link, so Android pastes it, as a person does.
    enter = f'- setClipboard: "{link}"\n- pasteText\n' if kind == 'android' else f'- inputText: "{link}"\n'
    pair.write_text(head + f'''- launchApp:
    clearState: true
- tapOn:
    text: "Allow"
    optional: true
- tapOn: "Or paste a pairing link"
{enter}- extendedWaitUntil:
    visible: "(?s).*Pull requests to review.*"
    timeout: 60000
- waitForAnimationToEnd
''')
    story = folder / 'story.yaml'
    def step(name):
        return f"- evalScript: ${{http.get('{mark.replace('/mark', '/' + name)}').status}}\n"

    beat = step('beat')
    wait = '''- extendedWaitUntil:
    visible: "(?s).*%s.*"
    timeout: 30000
'''
    story.write_text(head + f'''- evalScript: ${{http.get('{mark}').status}}
- takeScreenshot: {kind}-1-bento
{beat}- swipe:
    start: "50%, 62%"
    end: "50%, 22%"
    duration: 500
- waitForAnimationToEnd
- takeScreenshot: {kind}-2-company
{beat}- swipe:
    start: "50%, 30%"
    end: "50%, 80%"
    duration: 400
{step('start')}{wait % 'Sales today'}- waitForAnimationToEnd:
    timeout: 1500
- takeScreenshot: {kind}-3-working
{beat}{step('first')}{wait % ANSWERS[0][1]}{beat}- tapOn: "(?s)Sales today.*"
- extendedWaitUntil:
    visible:
      id: "full-widget"
    timeout: 10000
- waitForAnimationToEnd
- takeScreenshot: {kind}-4-widget
{step('change')}{wait % ANSWERS[1][1]}{beat}- takeScreenshot: {kind}-5-change
- tapOn:
    id: "session-close"
- waitForAnimationToEnd
- takeScreenshot: {kind}-6-bento
{beat}- evalScript: ${{http.get('{mark}').status}}
''')
    return pair, story


def maestro(udid: str, flow: Path, log: Path) -> None:
    tool = shutil.which('maestro') or str(Path.home() / '.maestro/bin/maestro')
    with open(log, 'wb') as output:
        if subprocess.run([tool, '--device', udid, 'test', '--test-output-dir', str(flow.parent / 'shots'), str(flow)], stdin=subprocess.DEVNULL, stdout=output,
                          stderr=output, cwd=flow.parent).returncode:
            raise SystemExit(f'The flow {flow.name} failed: {log}')


def cut(raw: Path, video: Path, start: float, length: float, size: tuple[int, int], longest: float = LONGEST) -> float:
    """The story out of the recording, at the size of an App Preview, with the silent sound that Apple asks for.
    A story longer than the longest preview plays faster by what it takes, and never by more than half."""
    speed = max(1.0, length / (longest - .5))
    if speed > 1.5:
        raise SystemExit(f'The story took {length:.0f} seconds: too long for a preview of {longest:.0f} seconds.')
    width, height = size
    run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{start:.2f}', '-t', f'{length:.2f}', '-i', str(raw),
         '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
         '-vf', f'setpts=PTS/{speed:.4f},scale={width}:{height}:force_original_aspect_ratio=increase,'
                f'crop={width}:{height},fps=30',
         '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-pix_fmt', 'yuv420p', '-b:v', '10M',
         '-c:a', 'aac', '-b:a', '256k', '-t', f'{min(length / speed, longest - .5):.2f}', '-shortest', '-movflags', '+faststart', str(video)])
    return speed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', type=Path, required=True, help='the folder for the video and the screenshots')
    parser.add_argument('--kind', choices=sorted(KINDS), default='iphone')
    parser.add_argument('--device', help='the name or the ID of the simulator, or the serial of the Android device')
    parser.add_argument('--skip-build', action='store_true', help='the simulator has the app of a run on these ports')
    parser.add_argument('--relay-port', type=int, default=8837, help='the port of the scratch server')
    args = parser.parse_args()
    android = args.kind == 'android'
    for tool in ('npx', 'ffmpeg', 'ffprobe', *(() if android else ('xcrun',))):
        if shutil.which(tool) is None:
            raise SystemExit(f'This needs {tool}.')
    kind = KINDS[args.kind]
    udid = emulator(args.device) if android else device_id(args.device or kind['device'])
    out = args.out.resolve()
    work = out / 'work'
    work.mkdir(parents=True, exist_ok=True)
    stack = Stack(args.relay_port)
    recorder = None
    try:
        # Acme and its agent first: a server that refuses fails the run before the long build.
        agent = Agent(stack.relay_url, stack.company['app_updates']['connector']['claude'])
        company = company_file(work, stack.relay_url, android)
        bundle = json.loads(company.read_text())['bundle_ids']['exact']
        if android:
            adb(udid, 'shell', 'cmd', 'uimode', 'night', 'no', capture_output=True)
            if not args.skip_build:
                build_android(udid, company, stack.relay_url, work / 'build.log')
            adb(udid, 'reverse', f'tcp:{args.relay_port}', f'tcp:{args.relay_port}', capture_output=True)
            demo_bar(udid, True)
        else:
            subprocess.run(['xcrun', 'simctl', 'boot', udid], capture_output=True)
            run(['xcrun', 'simctl', 'bootstatus', udid], capture_output=True)
            run(['xcrun', 'simctl', 'ui', udid, 'appearance', 'light'])
            run(['xcrun', 'simctl', 'status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged',
                 '--batteryLevel', '100', '--cellularBars', '4', '--wifiBars', '3'])
            if not args.skip_build:
                build(udid, company, stack.relay_url, work / 'build.log')
        if not android:
            # The app keeps its pairing in the keychain, which clearState leaves: a run before paired the company that is gone.
            run(['xcrun', 'simctl', 'keychain', udid, 'reset'], capture_output=True)
        seed(agent)   # after the build, so the list says that it was updated just now
        story = Story(agent)
        pair, flow = flows(work, bundle, agent.invite(), story.url, args.kind)
        maestro(udid, pair, work / 'pair.log')
        shutil.rmtree(work / 'shots', ignore_errors=True)
        raw = work / f'{args.kind}.{"mp4" if android else "mov"}'
        raw.unlink(missing_ok=True)
        if android:
            recorder = subprocess.Popen([adb_tool(), '-s', udid, 'shell', 'screenrecord', '--time-limit', '170', '/sdcard/store-media.mp4'],
                                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1.5)   # screenrecord says nothing when it starts
        else:
            recorder = subprocess.Popen(['xcrun', 'simctl', 'io', udid, 'recordVideo', '--codec=h264', str(raw)],
                                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
            for line in recorder.stderr:
                if 'Recording started' in line:
                    break
        began = time.monotonic()
        maestro(udid, flow, work / 'story.log')
        time.sleep(1)
        ended = time.monotonic()
        if android:
            # The file is whole only after screenrecord ends by itself on the device.
            adb(udid, 'shell', 'pkill', '-INT', 'screenrecord', capture_output=True)
            recorder.wait(30)
            time.sleep(2)
            adb(udid, 'pull', '/sdcard/store-media.mp4', str(raw), capture_output=True)
        else:
            recorder.send_signal(signal.SIGINT)
            recorder.wait(30)
        recorder = None
        if len(story.marks) != 2:
            raise SystemExit('The story did not finish recording.')
        first, last = story.marks
        video = out / f'{args.kind}-preview.mp4'
        # The clock of the recording is not the clock of this script: a simulator that draws slowly stretches it.
        took = float(run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(raw)],
                         capture_output=True, text=True).stdout)
        scale = took / (ended - began)
        # Only Apple limits the length of the video. A video of Google Play is a link, and an emulator is slower.
        speed = cut(raw, video, (first - began) * scale, (last - first + 1) * scale, kind['video'], 120 if android else LONGEST)
        shots = sorted((work / 'shots').rglob(f'{args.kind}-*.png'))
        for shot in shots:
            shutil.copy(shot, out / shot.name)
            if android:
                fit_play(out / shot.name)
        print(json.dumps({'video': str(video), 'seconds': round((last - first + 1) * scale / speed, 1), 'speed': round(speed, 2),
                          'screenshots': [str(out / shot.name) for shot in shots]}))
    finally:
        try:
            if recorder is not None:
                recorder.send_signal(signal.SIGINT)
            if android:
                demo_bar(udid, False)
            else:
                subprocess.run(['xcrun', 'simctl', 'status_bar', udid, 'clear'], capture_output=True)
        finally:
            stack.stop()   # also when a busy device does not answer


if __name__ == '__main__':
    main()

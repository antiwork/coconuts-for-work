#!/usr/bin/env python3
"""The store video and the store screenshots of the app, made by one command (docs/app.md, "Store media").

It starts a scratch Mac (scripts/app_scratch.py) with the made-up company Acme, fills the bento of the member Ann with
made-up numbers, builds the release app for a simulator against that Mac, pairs it, and records a story. Ann sees a widget
arrive through MCP and opens it as the figures change. The same run takes the screenshots. Nothing here reads a
real company, and nothing is sent to a store.

    python3 scripts/store_media.py --out out/store                       # iPhone 6.9"
    python3 scripts/store_media.py --out out/store --device 'iPad Pro 13-inch (M5)' --kind ipad
    python3 scripts/store_media.py --out out/store --skip-build          # the app of the last run is on the simulator

It needs a Mac with Xcode, Node 22, `npm ci` in `relay/` and `app/`, Maestro and ffmpeg.
"""
from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import threading
import time

import app_scratch
from app_scratch import ROOT, Stack, serve
from coconut.mcp import Server

APP = ROOT / 'app'
MEMBER = 'Ann'
QUESTION = 'How many sales came in today?'
BEAT = 1.2      # seconds that the story rests on a screen (the flow calls /beat)
LONGEST = 30    # seconds: the longest App Preview that Apple takes
# The size of an App Preview and the least size of a screenshot, by the kind of device.
KINDS = {'iphone': {'video': (886, 1920), 'device': 'iPhone 18 Pro Max'},
         'ipad': {'video': (1200, 1600), 'device': 'iPad Pro 13-inch (M5)'}}

BARS = [38, 41, 36, 44, 47, 43, 52, 49, 55, 58, 54, 61, 66, 63]
SEED = [
    ({'key': 'finance'}, 'Updated a minute ago.', [
        {'kind': 'hero', 'label': 'GMV · 30 days', 'value': '$184,200', 'bars': BARS,
         'delta': {'text': '12% on the 30 days before', 'up': True}},
        {'label': 'GMV · 365 days', 'value': '$1.9M'},
        {'label': 'Revenue', 'value': '$22,104', 'delta': {'text': '9%', 'up': True}},
        {'label': 'Net income', 'value': '$8,410', 'tone': 'good'}]),
    ({'key': 'support'}, 'Two tickets wait longer than a day.', [
        {'kind': 'hero', 'label': 'Incoming · 7 days', 'value': '212', 'bars': [31, 28, 35, 22, 30, 37, 29],
         'delta': {'text': '8% on the week before', 'up': True, 'rise': False}},
        {'label': 'Open', 'value': '14'},
        {'label': 'Unassigned', 'value': '2', 'tone': 'warm'},
        {'label': 'Closed · 24 hours', 'value': '36', 'tone': 'good'}]),
    ({'key': 'product'}, 'The release of Thursday is on time.', [
        {'kind': 'hero', 'label': 'Waiting on a person', 'value': '3'},
        {'label': 'To-dos', 'value': '17'},
        {'label': 'Releases', 'value': '4', 'note': 'this week'}]),
    ({'key': 'marketing'}, 'The launch post is the best of the month.', [
        {'kind': 'hero', 'label': 'Visitors · 7 days', 'value': '18,430', 'bars': [22, 25, 24, 28, 31, 27, 33],
         'delta': {'text': '6% on the week before', 'up': True}},
        {'label': 'Signups', 'value': '412'},
        {'label': 'Emails sent', 'value': '3'},
        {'label': 'Posts', 'value': '5'}]),
    ({'member': MEMBER, 'title': 'Pull requests to review'}, 'From acme/shop and acme/site.', [
        {'kind': 'list', 'label': 'Waiting for a review', 'rows': [
            {'title': 'Checkout: keep the cart after sign-in', 'detail': 'acme/shop · 2 days', 'urgent': True},
            {'title': 'Faster search on the home page', 'detail': 'acme/site · 5 hours'},
            {'title': 'Invoices as PDF', 'detail': 'acme/shop · 1 hour'}]}]),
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


def company_file(folder: Path, relay: str) -> Path:
    """The example company with the relay of the scratch Mac, and no updates: the build keeps to this Mac."""
    company = json.loads((ROOT / 'company.example.json').read_text())
    company['relay']['url'] = relay
    company.pop('app_updates', None)
    path = folder / 'company.json'
    path.write_text(json.dumps(company))
    return path


def build(udid: str, company: Path, relay: str, log: Path) -> None:
    env = dict(os.environ, COCONUTS_COMPANY=str(company), EXPO_PUBLIC_COCONUTS_RELAY=relay, CI='1')
    with open(log, 'wb') as output:
        for command in (['npx', 'expo', 'prebuild', '--platform', 'ios', '--clean'],
                        ['npx', 'expo', 'run:ios', '--configuration', 'Release', '--device', udid, '--no-bundler']):
            if subprocess.run(command, cwd=APP, env=env, stdin=subprocess.DEVNULL, stdout=output, stderr=output).returncode:
                raise SystemExit(f'The build failed: {log}')


def seed(stack: Stack) -> None:
    agent = Server(stack.scratch.data, stack.home, MEMBER)
    for where, line, tiles in SEED:
        args = {**where, 'content': {'tiles': tiles}, 'line': line, 'usage': {'cost_usd': 0.04}}
        if 'key' in where:
            agent.call('display', args)
        else:
            agent.run('save_widget', args)


class Story:
    """The agent of the story, and the clock of the video: the flow calls /mark when the story starts and ends,
    and /beat to rest on a screen."""

    def __init__(self, stack: Stack):
        self.agent = Server(stack.scratch.data, stack.home, MEMBER)
        self.key, self.marks = None, []
        story = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_GET(self):
                if self.path == '/beat':
                    time.sleep(BEAT)
                elif self.path == '/start':
                    story.key = story.agent.run('save_widget', {'title': 'Sales today', 'question': QUESTION,
                                                                  'working': True})['key']
                elif self.path in ('/first', '/change'):
                    line, value, bars = ANSWERS[int(self.path == '/change')]
                    story.agent.run('save_widget', {
                        'key': story.key, 'line': line, 'usage': {'cost_usd': 0.03},
                        'content': {'tiles': [{'kind': 'hero', 'label': 'Sales', 'value': value, 'bars': bars}]}})
                else:
                    story.marks.append(time.monotonic())
                self.send_response(200)
                self.send_header('Content-Length', '0')
                self.end_headers()

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.server.daemon_threads = True
        self.url = f'http://127.0.0.1:{self.server.server_address[1]}/mark'
        threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': .1}, daemon=True).start()


def flows(folder: Path, bundle: str, link: str, mark: str, kind: str) -> tuple[Path, Path]:
    head = f'appId: {bundle}\n---\n'
    pair = folder / 'pair.yaml'
    pair.write_text(head + f'''- launchApp:
    clearState: true
- tapOn:
    text: "Allow"
    optional: true
- tapOn: "Or paste a pairing link"
- inputText: "{link}"
- extendedWaitUntil:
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
{step('start')}{wait % 'Sales today'}- takeScreenshot: {kind}-3-working
{beat}{step('first')}{wait % ANSWERS[0][1]}{beat}- tapOn: "(?s).*Sales today.*"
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


def cut(raw: Path, video: Path, start: float, length: float, size: tuple[int, int]) -> float:
    """The story out of the recording, at the size of an App Preview, with the silent sound that Apple asks for.
    A story longer than the longest preview plays faster by what it takes, and never by more than half."""
    speed = max(1.0, length / (LONGEST - .5))
    if speed > 1.5:
        raise SystemExit(f'The story took {length:.0f} seconds: too long for a preview of {LONGEST} seconds.')
    width, height = size
    run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{start:.2f}', '-t', f'{length:.2f}', '-i', str(raw),
         '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
         '-vf', f'setpts=PTS/{speed:.4f},scale={width}:{height}:force_original_aspect_ratio=increase,'
                f'crop={width}:{height},fps=30',
         '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-pix_fmt', 'yuv420p', '-b:v', '10M',
         '-c:a', 'aac', '-b:a', '256k', '-t', f'{min(length / speed, LONGEST - .5):.2f}', '-shortest', '-movflags', '+faststart', str(video)])
    return speed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', type=Path, required=True, help='the folder for the video and the screenshots')
    parser.add_argument('--kind', choices=sorted(KINDS), default='iphone')
    parser.add_argument('--device', help='the name or the ID of the simulator')
    parser.add_argument('--skip-build', action='store_true', help='the simulator has the app of a run on these ports')
    parser.add_argument('--relay-port', type=int, default=8837)
    parser.add_argument('--control-port', type=int, default=8838)
    args = parser.parse_args()
    for tool in ('xcrun', 'npx', 'swiftc', 'ffmpeg', 'ffprobe'):
        if shutil.which(tool) is None:
            raise SystemExit(f'This needs {tool}.')
    kind = KINDS[args.kind]
    udid = device_id(args.device or kind['device'])
    out = args.out.resolve()
    work = out / 'work'
    work.mkdir(parents=True, exist_ok=True)
    os.environ['COCONUT_GITHUB_API'] = f'http://127.0.0.1:{args.control_port}/github'
    stack = Stack(args.relay_port)
    control = serve(stack, args.control_port)
    threading.Thread(target=control.serve_forever, kwargs={'poll_interval': .2}, daemon=True).start()
    recorder = None
    try:
        company = company_file(work, stack.relay_url)
        bundle = json.loads(company.read_text())['bundle_ids']['exact']
        subprocess.run(['xcrun', 'simctl', 'boot', udid], capture_output=True)
        run(['xcrun', 'simctl', 'bootstatus', udid], capture_output=True)
        run(['xcrun', 'simctl', 'ui', udid, 'appearance', 'light'])
        run(['xcrun', 'simctl', 'status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged',
             '--batteryLevel', '100', '--cellularBars', '4', '--wifiBars', '3'])
        if not args.skip_build:
            build(udid, company, stack.relay_url, work / 'build.log')
        link = app_scratch.pairing.link(stack.setup(MEMBER))
        seed(stack)
        story = Story(stack)
        pair, flow = flows(work, bundle, link, story.url, args.kind)
        maestro(udid, pair, work / 'pair.log')
        shutil.rmtree(work / 'shots', ignore_errors=True)
        raw = work / f'{args.kind}.mov'
        raw.unlink(missing_ok=True)
        recorder = subprocess.Popen(['xcrun', 'simctl', 'io', udid, 'recordVideo', '--codec=h264', str(raw)],
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        for line in recorder.stderr:
            if 'Recording started' in line:
                break
        began = time.monotonic()
        maestro(udid, flow, work / 'story.log')
        time.sleep(1)
        ended = time.monotonic()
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
        speed = cut(raw, video, (first - began) * scale, (last - first + 1) * scale, kind['video'])
        shots = sorted((work / 'shots').rglob(f'{args.kind}-*.png'))
        for shot in shots:
            shutil.copy(shot, out / shot.name)
        print(json.dumps({'video': str(video), 'seconds': round((last - first + 1) * scale / speed, 1), 'speed': round(speed, 2),
                          'screenshots': [str(out / shot.name) for shot in shots]}))
    finally:
        if recorder is not None:
            recorder.send_signal(signal.SIGINT)
        subprocess.run(['xcrun', 'simctl', 'status_bar', udid, 'clear'], capture_output=True)
        control.shutdown()
        control.server_close()
        stack.stop()


if __name__ == '__main__':
    main()

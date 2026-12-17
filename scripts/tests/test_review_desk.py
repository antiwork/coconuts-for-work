"""The desk of the review Mac (scripts/review_desk.py), with a `coconuts` command, a relay and a service that are fakes.

    python3 -m unittest discover -s scripts/tests
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import contextlib
import io
import json
import os
import stat
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import review_desk  # noqa: E402
from e2e_support import ScratchCase  # noqa: E402

LINK = 'coconut://pair/' + 'a2b3c4d5' * 30
TOKEN = 'ab' * 32

# The fake tool keeps the members in a JSON file, and writes each call there.
FAKE_COCONUT = r'''#!/usr/bin/env python3
import json, os, sys
path = os.environ['FAKE_COCONUT']
state = json.load(open(path))
words = sys.argv[1:]
state['calls'].append(words)
state['installs'].append(os.environ.get('COCONUT_INSTALL_DIR'))
code = 0
if words == ['member', '--json']:
    print(json.dumps({'members': state['members']}))
elif words[:2] == ['member', 'remove']:
    state['members'] = [member for member in state['members'] if member['member'] != words[2]]
    print('{}')
elif words[0] == 'pair-link':
    name, company = words[1:3]
    if state.get('fail'):
        sys.stderr.write('The phones of the members are off on this Mac.\n')
        code = 1
    elif any(member['name'] == name for member in state['members']):
        sys.stderr.write('A phone member of this company has the name %s: member ID x.\n' % name)
        code = 1
    else:
        number = len(state['calls'])
        state['members'].append({'team': company, 'room': 'room1', 'member': '%064x' % number, 'name': name,
                                 'created_at': state['now'], 'phones': []})
        picture = os.path.join(os.path.dirname(path), 'coconut-pair-%d.png' % number)
        open(picture, 'w').write('picture')
        print(json.dumps({'link': state['link'], 'png': picture, 'expires': 1}))
json.dump(state, open(path, 'w'))
sys.exit(code)
'''


class Fake(BaseHTTPRequestHandler):
    """The relay and the service in one server. `world` is shared with the test."""
    world: dict = {}

    def log_message(self, *words):
        pass

    def answer(self, status, body=None):
        data = b'' if body is None else json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_one(self):
        world = self.world
        length = int(self.headers.get('Content-Length') or 0)
        body = json.loads(self.rfile.read(length)) if length else None
        world['seen'].append((self.command, self.path, self.headers.get('Authorization'), body))
        if self.path.startswith('/v1/review/requests?'):
            if world.get('relay_status'):
                return self.answer(world['relay_status'])
            waiting, world['requests'] = world['requests'], []
            return self.answer(200, {'requests': waiting}) if waiting else self.answer(204)
        if self.path.startswith('/v1/review/requests/'):
            world['answers'][self.path.rsplit('/', 1)[1]] = body
            return self.answer(world.get('answer_status', 204))
        if self.path.startswith('/v1/sessions/'):
            if world.get('service_status'):
                return self.answer(world['service_status'])
            world['sessions'].append((self.path.rsplit('/', 1)[1], body))
            if self.path.endswith('/next'):
                waiting, world['questions'] = world['questions'][:1], world['questions'][1:]
                return self.answer(200, waiting[0] if waiting else {'id': None})
            return self.answer(200, {})
        self.answer(404)

    do_GET = do_POST = handle_one


class DeskTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.world = Fake.world = {'seen': [], 'requests': [], 'answers': {}, 'sessions': [], 'questions': []}
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Fake)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        address = f'http://127.0.0.1:{self.server.server_address[1]}'
        self.now = 1796893200.0  # 2026-12-10T09:00:00Z
        # The install with the bridge file of its service, the agent folder and the fake tool.
        self.install = self.folder / 'install'
        gateway = self.install / '.runtime' / 'host' / 'gateway'
        gateway.mkdir(parents=True)
        (gateway / 'bridge.json').write_text(json.dumps({'url': address, 'token': 'bridge'}))
        (gateway / 'bridge.json').chmod(0o600)
        self.home = self.folder / 'agent'
        self.home.mkdir()
        tool = self.folder / 'coconut'
        tool.write_text(FAKE_COCONUT.replace('#!/usr/bin/env python3', '#!' + sys.executable))
        tool.chmod(0o700)
        self.tool_state = self.folder / 'tool.json'
        self.write_tool(members=[], calls=[], installs=[], link=LINK, now='2026-12-10T09:00:00.000000Z')
        os.environ['FAKE_COCONUT'] = str(self.tool_state)
        self.addCleanup(os.environ.pop, 'FAKE_COCONUT', None)
        # The folder of the desk.
        self.data = self.folder / 'desk'
        self.data.mkdir(mode=0o700)
        self.settings = {'space': 'Review', 'agent_home': str(self.home), 'install': str(self.install),
                         'coconut': str(tool), 'broker': address}
        (self.data / 'host-token').write_text(TOKEN + '\n')
        (self.data / 'host-token').chmod(0o600)

    def write_tool(self, **values):
        state = json.loads(self.tool_state.read_text()) if self.tool_state.exists() else {}
        self.tool_state.write_text(json.dumps({**state, **values}))

    def tool(self) -> dict:
        return json.loads(self.tool_state.read_text())

    def desk(self, **settings) -> tuple[review_desk.Desk, io.StringIO]:
        (self.data / 'desk.json').write_text(json.dumps({**self.settings, **settings}))
        return review_desk.Desk(self.data, clock=lambda: self.now), self.enterContext(
            contextlib.redirect_stdout(io.StringIO()))

    def member(self, name, created, paired=None, member=None):
        return {'team': 'Review', 'room': 'room1', 'member': member or name.replace(' ', '-'), 'name': name,
                'created_at': created, 'phones': [{'id': 'phone', 'name': 'iPhone', 'paired_at': paired}] if paired else []}

    def test_example_uses_the_command_and_relay_of_the_review_account(self):
        relay = 'https://relay.acme.test'
        company = self.folder / 'company.json'
        company.write_text(json.dumps({'relay': {'url': relay}}))
        self.enterContext(patch.dict(os.environ, HOME=str(self.folder), COCONUTS_COMPANY=str(company)))
        command = self.folder / 'Library/Coconuts/Contents/Helpers/coconuts'
        command.parent.mkdir(parents=True)
        Path(self.settings['coconut']).rename(command)
        self.settings = json.loads((review_desk.ROOT / 'review/desk.example.json').read_text())
        desk, _ = self.desk()
        self.assertEqual(desk.settings['broker'], relay)
        self.assertEqual(desk.home, self.folder / 'coconuts/app-review')
        self.assertEqual(desk.mint(), LINK)
        self.assertEqual(self.tool()['members'][0]['team'], 'App Review')
        self.assertEqual(set(self.tool()['installs']), {str(self.folder / 'Coconut')})

    def test_a_request_gets_a_link_of_a_new_member(self):
        desk, output = self.desk()
        self.world['requests'] = [{'id': 'r1'}]
        self.assertEqual(desk.serve(wait=0), 1)
        self.assertEqual(self.world['answers'], {'r1': {'link': LINK}})
        tool = self.tool()
        self.assertIn(['pair-link', 'Reviewer 2026-12-10 1', 'Review', '--json'], tool['calls'])
        self.assertEqual(set(tool['installs']), {str(self.install)})
        # Each request to the relay has the host token.
        self.assertTrue(all(seen[2] == 'Bearer ' + TOKEN for seen in self.world['seen']))
        # The picture of the link is gone, and no output has the link or the token.
        self.assertEqual(list(self.folder.glob('coconut-pair-*.png')), [])
        self.assertNotIn('coconut://', output.getvalue())
        self.assertNotIn(TOKEN, output.getvalue())
        self.assertNotIn('coconut://', (self.data / 'state.json').read_text())
        self.assertEqual(stat.S_IMODE((self.data / 'state.json').stat().st_mode), 0o600)
        # The next member of the day has the next number, also after a restart of the desk.
        self.world['requests'] = [{'id': 'r2'}]
        self.desk()[0].serve(wait=0)
        self.assertIn(['pair-link', 'Reviewer 2026-12-10 2', 'Review', '--json'], self.tool()['calls'])

    def test_a_name_that_exists_gets_the_next_number(self):
        self.write_tool(members=[self.member('Reviewer 2026-12-10 1', '2026-12-10T08:59:00Z')])
        desk, _ = self.desk()
        self.assertEqual(desk.mint(), LINK)
        self.assertEqual(self.tool()['members'][-1]['name'], 'Reviewer 2026-12-10 2')

    def test_a_tool_that_fails_answers_the_request_with_an_error(self):
        self.write_tool(fail=True)
        desk, output = self.desk()
        self.world['requests'] = [{'id': 'r1'}]
        desk.serve(wait=0)
        self.assertEqual(self.world['answers'], {'r1': {'error': True}})
        self.assertIn('No link: coconuts pair-link failed', output.getvalue())

    def test_no_request(self):
        desk, _ = self.desk()
        self.assertEqual(desk.serve(wait=0), 0)
        self.assertEqual(self.tool()['calls'], [])

    def test_a_relay_that_is_down_or_refuses(self):
        desk, _ = self.desk()
        for status, words in ((401, 'refused the host token'), (503, 'is off'), (500, 'answered 500')):
            self.world['relay_status'] = status
            with self.assertRaisesRegex(RuntimeError, words):
                desk.serve(wait=0)
        self.server.shutdown()
        self.server.server_close()
        with self.assertRaises(OSError):
            desk.serve(wait=0)
        self.assertEqual(self.tool()['calls'], [])

    def test_the_run_loop_waits_and_tries_again_while_the_relay_is_down(self):
        desk, output = self.desk()
        self.world['relay_status'] = 503
        pauses = []

        def sleep(seconds):
            pauses.append(seconds)
            if len(pauses) == 6:
                raise KeyboardInterrupt

        # Only the pause of the desk is replaced. `review_desk.time` is the module `time`, and a `sleep` put into
        # it is the sleep of the whole process: `subprocess.run` of the desk polls with it while its `coconut`
        # ends, and on a busy Mac those polls came into `pauses` and failed this test now and then.
        clock = types.SimpleNamespace(**{name: getattr(review_desk.time, name) for name in dir(review_desk.time)
                                         if not name.startswith('__')})
        clock.sleep = sleep
        original, review_desk.time = review_desk.time, clock
        self.addCleanup(setattr, review_desk, 'time', original)
        desk.answers = lambda: None
        with self.assertRaises(KeyboardInterrupt):
            desk.run()
        self.assertEqual(pauses, [5, 10, 20, 40, 60, 60])
        self.assertIn('The review desk of the relay is off.', output.getvalue())

    def test_a_question_gets_the_sample_widget(self):
        desk, output = self.desk()
        self.assertFalse(desk.answer(wait=0))
        self.world['questions'] = [{'id': 'q1', 'key': 's1', 'session': 'How many sales?', 'question': 'How many sales?'}]
        self.world['sessions'].clear()
        self.assertTrue(desk.answer(wait=0))
        (_, taken), (_, shown), (_, done) = self.world['sessions']
        self.assertEqual(taken, {'wait': 0, 'home': str(self.home)})
        self.assertEqual((shown['id'], shown['key'], shown['title'], shown['home']), ('q1', 's1', 'How many sales?', str(self.home)))
        self.assertEqual(shown['content'], {'tiles': review_desk.SAMPLE_TILES})
        self.assertEqual(done, {'id': 'q1', 'text': review_desk.SAMPLE_LINE, 'home': str(self.home)})
        self.assertIn('sample', review_desk.SAMPLE_LINE)
        self.assertIn(('POST', '/v1/sessions/answer', 'Bearer bridge'), [seen[:3] for seen in self.world['seen']])
        self.assertNotIn('How many sales?', output.getvalue())

    def test_removals(self):
        self.write_tool(members=[
            self.member('Reviewer 2026-12-08 1', '2026-12-08T08:00:00Z', paired='2026-12-08T08:01:00Z'),  # 49 hours
            self.member('Reviewer 2026-12-08 2', '2026-12-08T10:00:00Z', paired='2026-12-08T10:01:00Z'),  # 47 hours
            self.member('Reviewer 2026-12-10 1', '2026-12-10T07:30:00Z'),  # never paired, 90 minutes
            self.member('Reviewer 2026-12-10 2', '2026-12-10T08:30:00Z'),  # never paired, 30 minutes
            self.member('Ada', '2026-11-01T00:00:00Z', paired='2026-11-01T00:00:00Z'),  # not of the desk
        ])
        desk, _ = self.desk()
        desk.prune(False)
        self.assertEqual([m['name'] for m in self.tool()['members']],
                         ['Reviewer 2026-12-08 1', 'Reviewer 2026-12-08 2', 'Reviewer 2026-12-10 2', 'Ada'])
        desk.prune(True)
        self.assertEqual([m['name'] for m in self.tool()['members']],
                         ['Reviewer 2026-12-08 2', 'Reviewer 2026-12-10 2', 'Ada'])

    def test_a_question_keeps_a_member(self):
        import sqlite3
        with contextlib.closing(sqlite3.connect(self.install / '.runtime' / 'host' / 'coconut.sqlite3')) as db, db:
            db.execute('CREATE TABLE sessions (company TEXT, id TEXT, member TEXT, asked_at TEXT)')
            db.execute("INSERT INTO sessions VALUES ('room1', 's1', 'Reviewer-2026-12-08-1', '2026-12-10T08:00:00Z')")
        self.write_tool(members=[
            self.member('Reviewer 2026-12-08 1', '2026-12-08T08:00:00Z', paired='2026-12-08T08:01:00Z')])
        desk, _ = self.desk()
        desk.prune(True)
        self.assertEqual(len(self.tool()['members']), 1)

    def test_a_full_desk_removes_the_member_that_was_unused_the_longest(self):
        self.write_tool(members=[
            self.member('Reviewer 2026-12-09 1', '2026-12-09T12:00:00Z', paired='2026-12-09T12:01:00Z'),
            self.member('Reviewer 2026-12-09 2', '2026-12-09T08:00:00Z', paired='2026-12-09T08:01:00Z'),
            self.member('Ada', '2026-11-01T00:00:00Z', paired='2026-11-01T00:00:00Z')])
        desk, _ = self.desk(max_members=2)
        desk.mint()
        self.assertEqual([m['name'] for m in self.tool()['members']], ['Reviewer 2026-12-09 1', 'Ada', 'Reviewer 2026-12-10 1'])

    def test_the_widgets_once_a_day_and_the_removals_at_the_quiet_hour(self):
        desk, _ = self.desk(quiet_hour=10)
        saves = lambda: [body for route, body in self.world['sessions'] if route == 'display']
        desk.chores()
        self.assertEqual([body['key'] for body in saves()], ['finance', 'product', 'support', 'marketing'])
        self.assertEqual((saves()[0]['home'], saves()[0]['content']['tiles'][0]['label']), (str(self.home), 'GMV · 30 days'))
        self.assertIn('made-up', saves()[0]['line'])
        desk.chores()
        self.assertEqual(len(saves()), 4)
        state = lambda: json.loads((self.data / 'state.json').read_text())
        self.assertNotIn('pruned', state())
        self.now += 3600  # 10:00 UTC
        desk.chores()
        self.assertEqual(state()['pruned'], '2026-12-10')
        self.now += 24 * 3600
        desk.chores()
        self.assertEqual(len(saves()), 8)
        self.assertEqual(state()['widgets'], '2026-12-11')

    def test_widgets_that_fail_are_tried_again(self):
        desk, output = self.desk()
        self.world['service_status'] = 503
        desk.chores()
        self.assertIn('widgets: ', output.getvalue())
        self.assertNotIn('widgets', desk.state)
        self.world['service_status'] = None
        desk.chores()
        self.assertEqual(desk.state['widgets'], '2026-12-10')

    def test_settings_and_the_token_file(self):
        with self.assertRaisesRegex(SystemExit, 'must name: space'):
            self.desk(space=None)
        with self.assertRaisesRegex(SystemExit, 'does not know: password'):
            self.desk(password='x')
        (self.data / 'host-token').chmod(0o644)
        desk, _ = self.desk()
        with self.assertRaisesRegex(SystemExit, 'mode 0600'):
            desk.serve(wait=0)

    def test_the_token_command_prints_only_the_hash(self):
        import hashlib
        fresh = self.folder / 'fresh'
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            review_desk.make_token(fresh)
            review_desk.make_token(fresh)
        token = (fresh / 'host-token').read_text().strip()
        self.assertRegex(token, r'^[0-9a-f]{64}$')
        self.assertEqual(stat.S_IMODE((fresh / 'host-token').stat().st_mode), 0o600)
        self.assertEqual(output.getvalue().split(), [hashlib.sha256(token.encode()).hexdigest()] * 2)


class DeskOnTheService(ScratchCase):
    """The desk against the real service: what a reviewer sees on the bento of a paired phone."""

    def desk(self) -> review_desk.Desk:
        folder = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        (folder / 'install' / '.runtime').mkdir(parents=True)
        (folder / 'install' / '.runtime' / 'host').symlink_to(self.scratch.data)
        (folder / 'desk.json').write_text(json.dumps({
            'space': self.COMPANY, 'agent_home': self.home, 'install': str(folder / 'install'),
            'coconut': '/usr/bin/false', 'broker': 'http://127.0.0.1:9'}))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        return review_desk.Desk(folder)

    def test_the_bento_has_the_sample_widgets_and_a_question_gets_the_sample_answer(self):
        desk = self.desk()
        desk.widgets()
        bento = {session['id']: session for session in self.ann.get('/v1/bento')['widgets']}
        self.assertEqual(bento['finance']['display']['tiles'][0]['value'], '$184,200')
        self.assertEqual([len(bento[key]['display']['tiles']) for key in ('finance', 'product', 'support', 'marketing')], [4, 3, 4, 4])
        self.assertIn('made-up', bento['support']['line'])
        self.assertFalse(desk.answer(wait=0))
        widget = self.ann.send('POST', '/v1/bento', {'text': 'How many sales came in today?'})['widget']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + widget['id'])
        self.assertTrue(desk.answer(wait=5))
        saved = self.ann.get('/v1/sessions/' + widget['id'])
        self.assertEqual((saved['state'], saved['line']), ('ready', review_desk.SAMPLE_LINE))
        self.assertEqual(saved['display']['tiles'][0]['label'], 'Sample answer')
        self.assertGreater(desk.last_used({'member': self.ann.member, 'phones': []}), 0)


if __name__ == '__main__':
    unittest.main()

"""End to end through the built `coconuts` command: the operator and the agent change the company with the command,
and the phone of a member reads the result (VISION.md, "What is decided", 7: the service first, then the command,
then the app).

These tests need the command of `cd mac && swift build --product CoconutTool`, so they run on a Mac. A machine
without it skips them, and test_e2e_core.py covers the same routes there.
"""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import BACKEND, Phone, Refused, Scratch, ScratchCase, need_tool, request, tool_path, wait_for  # noqa: E402

PRICED = {'harness': 'test', 'model': 'claude-sonnet-4-5', 'provider': 'anthropic', 'input_tokens': 1000,
          'output_tokens': 200, 'cost_usd': 0.0123}


@need_tool
class ServiceStart(unittest.TestCase):
    def test_a_handled_error_does_not_explain_a_later_stop(self):
        scratch = Scratch()
        self.addCleanup(scratch.stop)
        logs = scratch.data / 'logs'
        logs.mkdir(parents=True)
        (logs / 'error.log.start').write_text('0')
        scratch.start()
        (logs / 'error.log').write_text('Traceback (most recent call last):\nValueError: recovered\n')
        scratch.process.terminate()
        scratch.process.wait(timeout=10)
        status = scratch.tool('status').stdout
        self.assertIn('Service: stopped', status)
        self.assertNotIn('Why:', status)

    def test_status_only_reports_an_error_from_the_latest_start(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            env = dict(os.environ, HOME=folder, COCONUT_INSTALL_DIR=folder)
            script = root / 'scripts/host.py'
            script.parent.mkdir()
            script.write_text('import sys; print("error: old folder", file=sys.stderr)')

            def run(command):
                return subprocess.run([str(tool_path()), command], cwd=root, env=env, capture_output=True,
                                      check=True, text=True, timeout=15).stdout

            with self.assertRaises(subprocess.CalledProcessError):
                run('service')
            self.assertIn('Why: Coconuts could not open', run('status'))
            (root / 'backend').mkdir()
            run('service')
            log = root / '.runtime/host/logs/error.log'
            with log.open('a') as output:
                output.write('diagnostic line\n' * 100000)
            self.assertIn('Why: old folder', run('status'))
            with log.open('a') as output:
                output.write('error: latest failure\n')
            self.assertIn('Why: latest failure', run('status'))
            script.write_text('import sys; print("starting", file=sys.stderr)')
            run('service')
            self.assertNotIn('Why:', run('status'))
            script.write_text('import sys; print("error: old folder", file=sys.stderr)')
            run('service')
            self.assertIn('Why: old folder', run('status'))
            script.write_text('import sqlite3; raise sqlite3.DatabaseError("file is not a database")')
            with self.assertRaises(subprocess.CalledProcessError):
                run('service')
            self.assertIn('Why: sqlite3.DatabaseError: file is not a database', run('status'))
            shutil.copyfile(BACKEND.parent / 'scripts/host.py', script)
            (root / '.runtime/host/moved-to.json').write_text('{}')
            with self.assertRaises(subprocess.CalledProcessError):
                run('service')
            self.assertIn('Why: This data folder is marked as moved', run('status'))


@need_tool
class Command(ScratchCase):
    @classmethod
    def make_company(cls):
        """The operator makes the company, declares its agent and adds it, each with the command."""
        tool = cls.scratch.tool_json
        cls.room = tool('company', 'create', cls.COMPANY, '--member-name', 'Operator', '--relay',
                        cls.scratch.relay.url)['room']['room']
        cls.home = str(cls.scratch.home / 'coconuts' / cls.COMPANY.lower())
        cls.agent = tool('agent', 'new', cls.AGENT, '--home', cls.home)['bot']['id']
        added = tool('agent', 'add', cls.AGENT)
        assert (added['in_space'], added['space']['name']) == (True, cls.COMPANY), added

    def setUp(self):
        self.addCleanup(self.scratch.tool, 'company', 'settings', 'reset')

    def set(self, *words: str) -> dict:
        return self.scratch.tool_json('company', 'settings', 'set', *words)

    def test_the_command_makes_a_company_that_a_phone_reads(self):
        """Core flow through the command: `coconuts company create`, `agent new` and `agent add` make a company
        with its agent, and the phone of a paired member reads the company, the agent and the bento."""
        space = self.space(self.ann)
        self.assertEqual((space['name'], [agent['name'] for agent in space['bots']]), ('Acme', ['Juno']))
        self.assertEqual(self.ann.get('/v1/bento')['agent']['name'], 'Juno')
        listed = self.scratch.tool_json('company')['rooms']
        self.assertEqual([(room['name'], room['is_admin']) for room in listed], [('Acme', True)])
        text = self.scratch.tool('company').stdout
        self.assertIn('Company: Acme', text)
        self.assertIn('Juno', text)

    def test_setup_company_reuses_its_folder_and_agent(self):
        result = self.scratch.tool_json('setup', 'company', '--company', self.COMPANY, '--agent', self.AGENT,
                                        '--folder', self.home, '--relay', self.scratch.relay.url)
        self.assertEqual(result['made'], [])
        self.assertEqual(result['space']['id'], self.room)
        self.assertEqual(Path(result['folder']).resolve(), Path(self.home).resolve())

    def test_the_operator_reads_what_the_widgets_of_a_member_show(self):
        """The widgets through the command: `coconuts member widgets <member>` prints what the Home Screen widgets of
        that member show, which is what the phone of the member reads. No picture comes from a service that runs
        outside the coconuts command, and the command says so."""
        read = self.scratch.tool_json('member', 'widgets', 'Ann')
        phone = self.ann.get(f'{self.base}/widgets')
        self.assertEqual((read['member_name'], read['sessions']), ('Ann', phone['sessions']))
        text = self.scratch.tool('member', 'widgets', 'Ann', '--company', 'Acme').stdout
        self.assertEqual([widget['id'] for widget in read['widgets']], [widget['id'] for widget in phone['widgets']])
        for words in ('Widgets of Ann in Acme', 'Active sessions', 'Top priority', 'AI spend', 'AI spend today',
                      'Finance', 'Product', 'Support', 'Marketing'):
            self.assertIn(words, text)
        out = self.scratch.base / 'widget.png'
        self.scratch.mac('POST', '/v1/sessions/display', {'home': self.home, 'key': 'finance', 'title': 'Finance',
                                                        'content': '<h1>Sales</h1>'})
        refused = self.scratch.tool('member', 'widgets', 'picture', 'Ann', 'finance', '--out', str(out),
                                    '--size', 'small', '--appearance', 'dark', check=False)
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn('coconuts install', refused.stdout + refused.stderr)
        self.assertFalse(out.exists())
        for words in (('member', 'widgets'), ('member', 'widgets', 'Ann', '--size', 'huge'),
                      ('member', 'widgets', 'picture', 'Ann', 'grow')):
            self.assertEqual(self.scratch.tool(*words, check=False).returncode, 64, words)

    def test_save_widget_reads_json_for_one_member(self):
        def save(member, **fields):
            return self.scratch.tool_json('member', 'widgets', 'save', member, stdin=json.dumps(fields))

        key = save('Ann', title='Review', content='<p>2</p>')['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        self.assertEqual(save('Ann', key=key, line='Two open')['member'], self.ann.member)
        for name, change in [('Ben', {'key': key, 'title': 'Ben'}), ('Ann', {'key': key, 'member': 'Ben'})]:
            result = self.scratch.tool('member', 'widgets', 'save', name, stdin=json.dumps(change), check=False)
            self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['line'], 'Two open')

    def test_widget_data_accepts_a_pipe_or_file_and_preserves_the_last_good_value(self):
        key = self.scratch.tool_json('member', 'widgets', 'save', 'Ann', stdin=json.dumps({
            'title': 'Reviews', 'content': {'tiles': [{'value': '{{reviews}}'}]}, 'data': {'reviews': 4}}))['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        args = ('widget', 'data', key, '--json')
        reply = self.scratch.tool(*args, '-', stdin='{"reviews":2}')
        self.assertEqual(json.loads(reply.stdout)['cost_usd'], 0)
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['data'], {'reviews': 2})
        file = self.scratch.base / 'two words.json'
        file.write_text('{"reviews":0}')
        self.scratch.tool(*args, str(file), '--company', 'Acme')
        for body in ('x', '[]', '{"other":8}', '{"reviews":true}', '{"reviews":"' + 'x' * 16384 + '"}'):
            self.assertNotEqual(self.scratch.tool(*args, '-', stdin=body, check=False).returncode, 0)
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['display']['tiles'][0]['value'], '0')
        route = self.scratch.data / 'tunnel/route.json'
        route.parent.mkdir(exist_ok=True)
        relay = json.loads(Path(self.scratch.environment['COCONUTS_COMPANY']).read_text())['relay']['url']
        route.write_text(json.dumps({'relay': relay, 'route': '2' * 64, 'mac_key': 'A' * 43}))
        self.addCleanup(route.unlink)
        def webhook(*flags):
            return self.scratch.tool('widget', 'webhook', key, *flags).stdout.strip()
        first = webhook()
        self.assertEqual(webhook('--company', 'Acme'), first)
        second = webhook('--rotate')
        self.assertNotEqual(first, second)
        self.assertEqual(webhook('--off'), 'Webhook off.')
        self.assertNotIn(webhook(), (first, second))
        for flags in [('--rotate', '--off'), ('--json', '-')]:
            self.assertEqual(self.scratch.tool('widget', 'webhook', key, *flags, check=False).returncode, 64)

    def test_the_operator_reads_and_arranges_the_bento_of_a_member(self):
        asked = self.ann.send('POST', '/v1/sessions/display', {'title': 'What sold this week?',
                               'content': {'tiles': [{'label': 'Books', 'value': '16'}]}})
        text = self.scratch.tool('member', 'widgets', 'Ann').stdout
        self.assertIn(f'What sold this week? ({asked["id"]}), asked by Ann, ready', text)
        # The operator adds the session of Ann to the bento of Ben and moves it to the front. Sessions is pinned:
        # the command removes it from no bento.
        self.assertIn('is on the bento of Ben', self.scratch.tool('member', 'widgets', 'add', 'Ben', asked['id']).stdout)
        self.scratch.tool('member', 'widgets', 'order', 'Ben', f'{asked["id"]},top-priority')
        changed = self.scratch.tool_json('member', 'widgets', 'resize', 'Ben', asked['id'], '--size', 'large')
        self.assertEqual((changed['member'], changed['size']), (self.ben.member, 'large'))
        self.assertEqual(self.ben.get('/v1/bento')['widgets'][0]['size'], 'large')
        self.assertNotEqual(self.ann.get('/v1/bento')['widgets'][0]['size'], 'large')
        pinned = self.scratch.tool('member', 'widgets', 'remove', 'Ben', 'sessions', check=False)
        self.assertNotEqual(pinned.returncode, 0)
        self.assertIn('The company keeps this one on every bento. You can move it.', pinned.stdout + pinned.stderr)
        on = [item['id'] for item in self.ben.get(f'{self.base}/widgets')['widgets']]
        self.assertEqual((on[:2], 'sessions' in on), ([asked['id'], 'top-priority'], True))
        self.assertIn('Active sessions', self.scratch.tool('member', 'widgets', 'Ben').stdout)
        self.assertNotEqual(self.scratch.tool('company', 'settings', 'set', 'feature.own_bento', 'off', check=False).returncode,
                            0, 'The company has no switch for the own bentos.')
        self.assertEqual(self.scratch.tool('member', 'widgets', 'ask', 'Ann', '--text', 'As Ann?', check=False).returncode, 64)
        for name in ('Ann', 'Ben'):
            self.assertIn('Removed the session', self.scratch.tool('member', 'widgets', 'remove', name, asked['id']).stdout)
        self.scratch.tool('member', 'widgets', 'order', 'Ben', 'sessions')
        self.assertNotIn(asked['id'], [w['id'] for w in self.scratch.tool_json('member', 'widgets', 'Ann')['widgets']])
        self.assertNotEqual(self.scratch.tool('member', 'widgets', 'remove', 'Ann', asked['id'], check=False).returncode, 0)

    def test_company_settings_keep_vision_values_and_switches_together(self):
        """Decision 10. An operator can change either text without resetting the other settings."""
        self.set('feature.release_log', 'off')
        self.set('vision', 'Faster delivery', 'values', 'Be honest')
        self.set('values', 'Keep promises')
        settings = self.scratch.tool_json('company', 'settings')['settings']
        self.assertFalse(settings['features']['release_log'])
        self.assertEqual((settings['vision'], settings['values']), ('Faster delivery', 'Keep promises'))
        self.assertIn('Vision: Faster delivery', self.scratch.tool('company', 'settings').stdout)
        self.assertEqual(self.scratch.tool_json('member', 'widgets', 'Ann')['values'], 'Keep promises')
        self.assertNotIn('values', self.set('values', '')['settings'])
        self.scratch.tool('company', 'settings', 'set', 'vision', '--', '--help')
        self.assertEqual(self.ann.get('/v1/bento')['vision'], '--help')
        self.scratch.tool('company', 'settings', 'reset')
        self.assertNotIn('vision', self.ben.get('/v1/bento'))

    def test_the_operator_reads_who_looked_as_whom(self):
        """Decision 5 through the command: after a member looks at the app as another member, `coconuts member
        views` shows the line."""
        self.assertEqual(self.ben.get(f'{self.base}/view-as/{self.ann.member}')['name'], 'Ann')
        views = self.scratch.tool_json('member', 'views')['views']
        self.assertIn(('Ben', 'Ann'), [(view['viewer_name'], view['member_name']) for view in views])
        self.assertIn('Ben', self.scratch.tool('member', 'views').stdout)
        # Nothing is closed inside a company, so the company has no switch for it.
        self.assertNotEqual(self.scratch.tool('company', 'settings', 'set', 'private_chats', 'on', check=False).returncode, 0)
        self.assertNotIn('private_chats', self.ben.get(f'{self.base}/view-as/{self.ann.member}'))

    def test_the_switches_of_the_command_reach_the_phone(self):
        """Core flow, the feature switches through the command: `coconuts company settings set feature.<name> off`
        makes the phone routes answer as an older Mac, and `on` brings each part back."""
        for enable, status in (('off', 404), ('on', 200)):
            self.set('feature.ai_spend', enable)
            self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=week&tz=0'), status)
        for old in ['feature.chat_costs', 'feature.group_chats']:
            self.assertNotEqual(self.scratch.tool('company', 'settings', 'set', old, 'on', check=False).returncode, 0)

    def test_an_existing_scheduled_session_keeps_its_company_repository(self):
        self.assertNotEqual(self.scratch.tool('company', 'settings', 'set', 'project.shop', 'Shop', check=False).returncode, 0)
        self.assertNotIn('projects', self.ann.get(f'{self.base}/settings')['settings'])
        self.scratch.tool('github', 'use', 'acme/site', '--folder', self.home)
        self.addCleanup((Path(self.home) / 'github.json').unlink)
        self.assertEqual(self.ann.status('POST', f'{self.base}/widgets', {'text': 'What is open?', 'repo': 'other/shop'}), 400)
        _, asked = self.save(self.ann, 'What is open?', 'One issue.', refresh_minutes=30)
        self.due(asked['id'], 'acme/shop')
        self.assertEqual(self.scratch.answer(self.home, 'Two issues.')['repository'], 'acme/shop')
        self.assertIn('asked by Ann, in the repository acme/shop, ready', self.scratch.tool('member', 'widgets', 'Ann').stdout)

    def test_github_reviews_reads_the_agent_account_once_without_a_model(self):
        """Decision 7. An operator can read the widget's sources with gh, including reassignments and drafts."""
        home = self.scratch.home
        shell, gh = home / 'login', home / 'gh'
        shell.write_text('#!/bin/sh\nPATH="$HOME:$PATH" /bin/sh -c "$3"\n')
        gh.write_text("""#!/bin/sh
case "$*" in
  'api user --jq .login') echo juno ;;
  'api graphql --paginate --slurp '*"q=is:open is:pr user-review-requested:@me") cat "$HOME/reviews" ;;
  'api graphql --paginate --slurp '*"q=is:open is:issue assignee:@me") cat "$HOME/issues" ;;
  *) exit 1 ;;
esac
""")
        for file in shell, gh:
            file.chmod(0o700)

        def event(hours, who, target='juno'):
            at = datetime.now(timezone.utc) - timedelta(hours=hours, minutes=5)
            return dict(createdAt=at.strftime('%Y-%m-%dT%H:%M:%SZ'), actor=dict(login=who), target=dict(login=target))

        def page(repo, number, title, *events, count=1, draft=None):
            item = dict(repository=dict(nameWithOwner=repo), number=number, title=title, isDraft=draft,
                        events=dict(nodes=events))
            return dict(data=dict(viewer=dict(login='juno'), search=dict(issueCount=count, nodes=[item])))

        first = page('acme/shop', 18, 'Fix receipts', event(48, 'lee'), count=2, draft=True)
        more = page('acme/books', 18, 'Close books', event(1, 'sam'), count=2, draft=False)
        issue = page('acme/site', 7, 'Update pricing', event(72, 'sam'), event(3, 'kim'), event(1, 'lee', 'other'))
        (home / 'reviews').write_text(json.dumps([more, first]))
        (home / 'issues').write_text(json.dumps([issue]))
        with patch.dict(self.scratch.environment, SHELL=str(shell)):
            report = self.scratch.tool_json('github', 'reviews')
            self.assertEqual(report['account'], 'juno')
            self.assertEqual([(row['repository'], row['number'], row['kind'], row['askedBy'], row['age'])
                              for row in report['requests']], [('acme/shop', 18, 'Review', 'lee', '2d'),
                              ('acme/site', 7, 'Issue', 'kim', '3h'), ('acme/books', 18, 'Review', 'sam', '1h')])
            text = self.scratch.tool('github', 'reviews').stdout
            self.assertIn('Review (draft)  acme/shop#18  Fix receipts  · @lee', text)
            self.assertIn('Issue  acme/site#7  Update pricing  · @kim', text)
            (home / 'reviews').write_text(json.dumps([first]))
            self.assertNotEqual(self.scratch.tool('github', 'reviews', check=False).returncode, 0)
            (home / 'reviews').write_text(json.dumps([first, more]))
            issue['data']['viewer']['login'] = 'other'
            (home / 'issues').write_text(json.dumps([issue]))
            failed = self.scratch.tool('github', 'reviews', '--json', check=False)
            self.assertEqual((failed.returncode, failed.stdout), (1, ''))
            empty = dict(data=dict(viewer=dict(login='juno'), search=dict(issueCount=0, nodes=[])))
            for name in ('reviews', 'issues'):
                (home / name).write_text(json.dumps([empty]))
            self.assertEqual(self.scratch.tool_json('github', 'reviews')['requests'], [])
            (home / 'issues').unlink()
            failed = self.scratch.tool('github', 'reviews', '--json', check=False)
            self.assertEqual((failed.returncode, failed.stdout), (1, ''))

    def test_the_spend_of_the_command_agrees_with_the_phone(self):
        """Decision 6 through the command: after a turn, `coconuts spend --by turn --json` gives the same total of
        the day as the spend route of the phone, and `coconuts spend --json` counts the turn under its agent."""
        before = self.ann.get(f'{self.base}/spend?range=day&tz=0')['total']
        path, widget = self.save(self.ann, 'What did the day cost?', 'One cent.', PRICED)
        self.assertEqual(self.ann.get(path)['cost']['cost_usd'], 0.0123)
        phone = self.ann.get(f'{self.base}/spend?range=day&tz=0')['total']
        command = self.scratch.tool_json('spend', '--by', 'turn', '--range', 'day', '--tz', '0')['total']
        self.assertEqual((command['cost_usd'], command['turns']), (phone['cost_usd'], phone['turns']))
        self.assertEqual((command['cost_usd'], command['turns']), (0.0123, before['turns'] + 1))
        self.assertIn('$0.01', self.scratch.tool('spend', '--by', 'day', '--tz', '0').stdout,
                      'The table of the command shows dollars.')
        rows = self.scratch.tool_json('spend', '--by', 'session', '--range', 'day', '--tz', '0')['sessions']
        self.assertEqual(next(row['cost_usd'] for row in rows if row['key'].endswith(widget['id'])), 0.0123)
        self.assertIn('Ann', self.scratch.tool('spend', '--by', 'session').stdout)
        days = self.scratch.tool_json('spend', '--days', '1')
        self.assertIn('Juno', json.dumps(days))

    def test_usage_and_spend_agree_on_the_measured_cost(self):
        """Decision 6. The command keeps measured dollars over estimates and accepts earlier client names."""
        now = str(int(time.time()))
        prices = self.scratch.data / 'prices.json'
        prices.write_text(json.dumps({'models': [dict(model='example', provider='*', input=2, output=10,
                                                      cache_read=1, cache_write=4)]}))
        self.addCleanup(prices.unlink)
        args = ['usage', 'record', '--agent', self.AGENT, '--model', 'example', '--input', '1000',
                '--started', now, '--ended', now, '--company', self.COMPANY, '--run']
        for value in ('inf', 'nan', '-1', '1000001'):
            bad = self.scratch.tool(*args, 'checks-115', '--client', 'codex', '--cost-usd', value, check=False)
            self.assertEqual(bad.returncode, 64)
        self.assertTrue(self.scratch.tool_json(*args, 'checks-114', '--client', 'codex')['recorded'])
        args.extend(['checks-115', '--cost-usd', '0.38'])
        self.assertTrue(self.scratch.tool_json(*args, '--client', 'codex')['recorded'])
        self.assertFalse(self.scratch.tool_json(*args, '--harness', 'codex')['recorded'])
        turns = self.scratch.tool_json('spend', '--by', 'turn', '--range', 'week')['turns']
        self.assertEqual([(r['cost_usd'], r['estimated']) for r in turns if r['kind'] == 'work'],
                         [(0.38, False), (0.002, True)])
        self.assertEqual(self.ben.get(f'{self.base}/spend?range=week')['total']['turns'],
                         self.scratch.tool_json('spend', '--range', 'week')['total']['turns'])

    def test_the_earlier_names_still_work(self):
        """Compatibility: `coconuts space`, `coconuts team`, `--space` and `--team` do what the
        names of today do, so a script and an agent of before the rename still work."""
        new = self.scratch.tool_json('company')
        for earlier in ('space', 'team'):
            self.assertEqual(self.scratch.tool_json(earlier)['rooms'][0]['room'], new['rooms'][0]['room'], earlier)
        settings = self.scratch.tool_json('company', 'settings', '--company', 'Acme')
        self.assertEqual(self.scratch.tool_json('space', 'settings', '--space', 'Acme'), settings)
        self.assertEqual(self.scratch.tool_json('company', 'settings', '--space', self.room), settings)
        for words in (('company', 'settings'), ('member', 'views')):
            self.assertEqual(self.scratch.tool_json(*words, '--team', 'Acme'),
                             self.scratch.tool_json(*words, '--company', self.room), words)
        # `team add-agent` is `agent add`: a second add changes nothing, under each name.
        for words in (('team', 'add-agent', 'Juno'), ('agent', 'add', 'Juno', '--team', 'Acme'),
                      ('agent', 'add', 'Juno', '--space', 'Acme')):
            again = self.scratch.tool_json(*words)
            self.assertEqual((again['in_space'], again['changed']), (True, False), words)
        # The help names the words of today, and says for an earlier name which command it is now.
        self.assertIn('The earlier name of company', self.scratch.tool('help', 'space').stdout)

    def test_a_wrong_word_changes_nothing(self):
        """Core flow, the forms of the command: a word that is no command, an unknown flag and a missing argument
        each print one line and exit with 64, and `coconuts help` lists the nouns that the app shows."""
        for words in (('compnay',), ('page', 'read'), ('member', 'layout', 'Ann'), ('company', '--no-such-flag'), ('member', 'prefs', 'a', 'b')):
            result = self.scratch.tool(*words, check=False)
            self.assertEqual(result.returncode, 64, words)
            self.assertEqual(result.stdout, '', words)
        text = self.scratch.tool('help').stdout
        self.assertNotRegex(text, r'(?m)^  (page|member prefs|member layout)\b')
        for noun in ('company', 'member', 'agent', 'spend'):
            self.assertTrue(re.search(rf'(?m)^  {noun}\b', text), f'The help lists {noun}.')
        self.assertFalse(re.search(r'(?m)^  (space|team|phones|pair|pair-link)\b', text),
                         'The help lists no earlier name.')


@need_tool
class PairCommand(unittest.TestCase):
    code = 'aaaqeayeaudaocajbifqydiob4'
    check_status = 204

    def setUp(self):
        self.mac = mac = Scratch({'relay': {'url': Scratch.STAND_IN}}).start()
        self.addCleanup(mac.stop)
        self.bin = mac.clients()
        folder = mac.data / 'tunnel'
        folder.mkdir(exist_ok=True)
        (folder / 'route.json').write_text(json.dumps({'relay': mac.relay.url, 'route': '1' * 64, 'mac_key': 'A' * 43}))
        route = mac.relay.route

        def receive(method, parts, query, body):
            if parts[1:] != ['message']:
                return route(method, parts, query, body)
            if parts[0] != '1d228ab884d178483a0e0e42db07204474f127216879f5b13ccca51c1a965173':
                return 404, None
            if hasattr(self, 'setup'):
                return 409, None
            if method == 'HEAD':
                return self.check_status, None
            self.setup = json.loads(subprocess.run(['swift', '-e', '''
import CryptoKit
import Foundation
let message = try ChaChaPoly.SealedBox(combined: FileHandle.standardInput.readDataToEndOfFile())
func derive(_ use: String) -> SymmetricKey {
    HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: Data(0..<16)),
        info: Data(("coconut rendezvous " + use).utf8), outputByteCount: 32)
}
let id = derive("id").withUnsafeBytes { Data($0) }
FileHandle.standardOutput.write(try ChaChaPoly.open(message, using: derive("key"), authenticating: id))
'''], input=body, capture_output=True, check=True, timeout=25).stdout)
            if not getattr(self, 'later', False):
                self.open_phone()
            return 204, None

        mac.relay.route = receive

    def open_phone(self):
        mac = self.mac
        reply = request(mac.tunnel_port, 'POST', '/v1/pair', {'code': self.setup['secret']}, {'X-Coconut-Peer': 'a' * 64})
        self.phone = Phone(mac, '', 'a' * 64, reply['token'])

    def pair(self, *args, code=None, ok=True):
        code = code or self.code
        result = self.mac.tool('member', 'pair', code, *args, stdin='', check=False)
        output = result.stdout + result.stderr
        self.assertNotIn(code, output)
        self.assertEqual(result.returncode == 0, ok, output)
        return output

    def test_only_failed_pairings_count_toward_minute_hour_and_day_limits(self):
        self.mac.company()
        phone = self.mac.pair('Ann')
        attempt = lambda: phone.status('POST', '/v1/pair', {'code': 'wrong'})
        with closing(sqlite3.connect(self.mac.data / 'coconut.sqlite3', isolation_level=None)) as db:
            for _ in range(4):
                for _ in range(4):
                    self.assertEqual([attempt() for _ in range(4)], [401, 401, 401, 429])
                    db.execute('UPDATE pair_attempts SET created=created-61')
                self.assertEqual(attempt(), 429)
                db.execute('UPDATE pair_attempts SET created=created-3600')
            self.assertEqual(attempt(), 429)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM pair_attempts').fetchone()[0], 48)
            db.execute('UPDATE pair_attempts SET created=created-86400')
            self.assertEqual(attempt(), 401)

    def test_an_older_relay_gives_no_deadline_and_the_phone_can_open_after_the_command(self):
        self.mac.company()
        self.later = True
        self.mac.environment['COCONUT_PAIR_WAIT_SECONDS'] = '0'
        answer = json.loads(self.pair('Lee', '--json'))
        self.assertFalse(answer['paired'])
        self.assertNotIn('expires', answer)
        self.assertRegex(answer['message'], '10 minutes.*coconuts member')
        self.open_phone()
        self.assertEqual(self.phone.get('/v1/bento')['me']['name'], 'Lee')

    def test_expired_code_does_not_make_a_company_or_register_clients(self):
        self.assertIn('expired', self.pair('--company', 'Acme', '--you', 'Ann', code='a' * 26, ok=False))
        self.assertEqual(self.mac.tool_json('company')['rooms'], [])
        self.assertFalse(list(self.bin.glob('*.server')))

    def test_first_phone_sets_up_the_company_and_both_clients(self):
        helpers = self.mac.home / 'Library/Coconuts/Contents/Helpers'
        helpers.mkdir(parents=True)
        shutil.copy(tool_path(), helpers / 'coconut')
        command = helpers / 'coconuts'
        command.symlink_to('coconut')
        self.enterContext(patch.dict(os.environ, COCONUT_E2E_TOOL=str(command)))
        self.assertIn('Copy the message from Coconuts', self.pair(code='wrong', ok=False))
        self.assertIn('coconuts member pair <code> --you <name> --company <company>', self.pair(ok=False))
        self.assertEqual(self.mac.tool_json('company')['rooms'], [])
        self.assertFalse(list(self.bin.glob('*.server')))
        options = ('--you', 'Ann Lee', '--company', 'Acme')
        output = self.pair(*options)
        self.assertTrue(output.endswith('Restart your agent, then ask it for a widget.\n'))
        self.assertEqual(self.mac.tool_json('status')['registered'], ['Claude Code', 'Codex'])
        for client in ['claude', 'codex']:
            registered = (self.bin / f'{client}.server').read_text().split('Command: ')[1].splitlines()[0]
            self.assertEqual(Path(registered).resolve(), command.resolve())
        self.assertEqual(self.phone.get('/v1/bento')['me']['name'], 'Ann Lee')
        call = dict(jsonrpc='2.0', id=1, method='tools/call', params={'name': 'bento'})
        answer = json.loads(self.mac.tool('mcp', stdin=json.dumps(call) + '\n').stdout)['result']
        self.assertEqual(json.loads(answer['content'][0]['text'])['member'], self.phone.get('/v1/bento')['me']['id'])
        self.assertIn('already used', self.pair(*options, ok=False))
        self.assertEqual(len(self.mac.tool_json('company')['rooms']), 1)
        self.assertEqual(len(self.mac.tool_json('member')['members']), 1)
        self.assertEqual(len((self.bin / 'claude.log').read_text().splitlines()), 1)

    def test_pair_uses_setup_member_even_if_someone_else_paired_first(self):
        self.mac.tool('setup', 'company', '--you', 'Ann', '--company', 'Acme')
        self.mac.pair('Ben')
        ann = self.mac.pair('Ann')
        self.assertIn('expired', self.pair(code='a' * 26, ok=False))
        self.assertFalse(list(self.bin.glob('*.server')))
        (self.bin / 'codex').unlink()
        self.assertIn('Codex: not found', self.pair())
        self.assertEqual(self.phone.get('/v1/bento')['me']['id'], ann.member)

    def test_choose_a_company_and_refuse_a_different_identity(self):
        self.mac.tool('setup', 'company', '--you', 'Ann', '--company', 'Acme')
        ann = self.mac.pair('Ann')
        self.mac.company('Other')
        self.assertIn('coconuts member pair <code> --company', self.pair(ok=False))
        self.assertIn('Choose a member', self.pair('--company', 'Acme', '--you', 'Ben', ok=False))
        self.assertEqual(json.loads(self.pair('--company', 'Acme', '--json')), {'member': 'Ann', 'paired': True})
        self.assertEqual(self.phone.get('/v1/bento')['me']['id'], ann.member)

    def test_explicit_name_still_pairs_another_member_on_an_older_relay(self):
        self.check_status = 405
        self.mac.company()
        self.assertEqual(json.loads(self.pair('Ben', 'Acme', '--json')), {'member': 'Ben', 'paired': True})
        self.assertEqual(self.phone.get('/v1/bento')['me']['name'], 'Ben')
        self.assertFalse(list(self.bin.glob('*.server')))


@need_tool
class McpCommand(ScratchCase):
    @classmethod
    def make_company(cls):
        super().make_company()
        cls.bin = cls.scratch.clients()

    def test_connect_both_clients_once_and_remove_only_our_server(self):
        tool = self.scratch.tool
        self.assertIn('Claude Code: connected', tool('mcp', 'install').stdout)
        self.assertIn('Codex: already connected', tool('mcp', 'install').stdout)
        self.assertEqual(self.scratch.tool_json('status')['registered'], ['Claude Code', 'Codex'])
        for _ in range(2):
            tool('mcp', 'remove')
        self.assertEqual(self.scratch.tool_json('status')['registered'], [])
        for client, scope in [('claude', ' --scope user'), ('codex', '')]:
            self.assertEqual((self.bin / f'{client}.log').read_text().splitlines(),
                             [f'mcp add{scope} coconuts -- coconuts mcp', f'mcp remove{scope} coconuts'])
        other = self.bin / 'codex.server'
        other.write_text('command: another')
        self.addCleanup(other.unlink)
        self.assertEqual(tool('mcp', 'remove', check=False).returncode, 1)
        self.assertEqual(other.read_text(), 'command: another')

    def test_mcp_finds_the_company_and_wait_leaves_the_refresh_due(self):
        tool = self.scratch.tool
        init = {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize'}
        read = {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': 'bento', 'arguments': {'member': 'Ann'}}}
        result = tool('mcp', stdin=''.join(json.dumps(item) + '\n' for item in (init, read)))
        hello, bento = [json.loads(line)['result'] for line in result.stdout.splitlines()]
        self.assertEqual(len(hello['instructions'].splitlines()), 3)
        self.assertIn('save_widget', hello['instructions'])
        self.assertEqual(json.loads(bento['content'][0]['text'])['member'], self.ann.member)
        resize = {**read, 'params': {'name': 'resize_widget', 'arguments': {'key': 'product', 'size': 'large'}}}
        result = tool('mcp', '--member', 'Ann', stdin=json.dumps(resize) + '\n')
        self.assertFalse(json.loads(result.stdout)['result']['isError'])
        widgets = self.scratch.tool_json('member', 'widgets', 'Ann')['widgets']
        self.assertEqual(next(w['size'] for w in widgets if w['id'] == 'product'), 'large')
        _, widget = self.save(self.ann, 'Anything due?', 'Nothing.', refresh_minutes=15)
        status = self.scratch.tool_json('status')
        self.assertFalse(status['waiting'])
        self.assertTrue(status['scheduled'])
        self.assertIn('coconuts agent on', status['warning'])
        self.assertIn('coconuts agent on', tool('status').stdout)
        self.assertIn('coconuts agent on', tool('setup').stdout)
        self.assertIn('AI every 15 min', tool('member', 'widgets', 'Ann').stdout)
        with open(self.scratch.data / 'answer.lock', 'a') as job:
            os.lockf(job.fileno(), os.F_TLOCK, 0)
            running = self.scratch.tool_json('status')
            self.assertTrue(running['answering'])
            self.assertNotIn('warning', running)
            self.assertNotIn('warning', self.ann.send('POST', '/v1/sessions/display', {'key': widget['id'], 'refresh_minutes': 15}))
        self.due(widget['id'])
        self.assertTrue(self.scratch.tool_json('status')['waiting'])
        self.assertIn('overdue', tool('status').stdout)
        self.assertIn('AI every 15 min · Overdue', tool('member', 'widgets', 'Ann').stdout)
        tool('mcp', '--wait')
        self.assertEqual(self.scratch.answer(self.home, 'Two.')['question'], 'Anything due?')
        self.assertFalse(self.scratch.tool_json('status')['waiting'])
        self.ann.send('POST', '/v1/sessions/display', {'key': widget['id'], 'refresh_minutes': 0})
        self.assertFalse(self.scratch.tool_json('status')['scheduled'])

    def test_setup_preserves_a_disabled_or_unreadable_client_and_other_scopes(self):
        for name, config in [('claude', 'Scope: Project config\nCommand: coconuts\nArgs: mcp\n'),
                             ('codex', 'enabled: false\ncommand: coconuts\nargs: mcp\n')]:
            server = self.bin / f'{name}.server'
            server.write_text(config)
            self.addCleanup(server.unlink, missing_ok=True)
        tool = self.scratch.tool
        self.assertEqual(self.scratch.tool_json('status')['registered'], [])
        output = tool('mcp', 'install', check=False)
        self.assertEqual(output.returncode, 1)
        self.assertIn('disabled', output.stdout)
        self.assertIn('another server', output.stdout)
        self.assertEqual(tool('agent', 'on', check=False).returncode, 1)
        client = self.bin / 'codex'
        original = client.read_text()
        self.addCleanup(client.write_text, original)
        client.write_text(original.replace('get) cat', 'get) exit 2; cat'))
        self.assertIn('could not read', tool('mcp', 'remove', check=False).stdout)
        self.assertTrue((self.bin / 'claude.server').exists())
        self.assertTrue((self.bin / 'codex.server').exists())

    def test_one_invite_pairs_two_devices_and_only_the_same_member_can_pair_another(self):
        sys.path.insert(0, str(BACKEND))
        from coconut.pairing_link import read_link
        scratch = self.scratch
        folder = scratch.data / 'tunnel'
        folder.mkdir(exist_ok=True)
        (folder / 'route.json').write_text(json.dumps({'relay': scratch.relay.url, 'route': '1' * 64, 'mac_key': 'A' * 43}))
        before = int(time.time())
        invite = scratch.tool_json('member', 'invite', 'Ada')
        web = json.loads(Path(scratch.environment['COCONUTS_COMPANY']).read_text())['app_updates']['url']
        self.assertTrue(invite['link'].startswith(web + '/setup#invite/'))
        app, computer = [read_link('coconut://pair/' + token) for token in invite['link'].split('/')[-2:]]
        self.assertNotEqual(app['secret'], computer['secret'])
        self.assertEqual({app['expires'], computer['expires']}, {invite['expires']})
        self.assertTrue(before + 86400 <= invite['expires'] <= time.time() + 86400)
        self.assertEqual(len(list((folder / 'tickets').glob('*.json'))), 2)
        self.assertEqual(Path(invite['png']).stat().st_mode & 0o777, 0o600)
        self.addCleanup(Path(invite['png']).unlink)
        earlier = scratch.tool_json('pair-link', 'Lee', self.COMPANY)
        self.assertNotEqual(earlier['png'], invite['png'])
        self.addCleanup(Path(earlier['png']).unlink)
        self.assertRegex(earlier['link'], r'^coconut://pair/[a-z2-7]+$')
        self.assertEqual(len(list((folder / 'tickets').glob('*.json'))), 3)

        def pair(setup, device, peer):
            reply = request(scratch.tunnel_port, 'POST', '/v1/pair', {'code': setup['secret'], 'device_name': device},
                            {'X-Coconut-Peer': peer * 64})
            return Phone(scratch, 'Ada', peer * 64, reply['token'])

        with patch.dict(scratch.environment, COCONUT_PAIR_WAIT_SECONDS='0'):
            pending = scratch.tool('member', 'invite', 'Sam').stdout
        self.addCleanup(Path(re.search(r'PNG of the code: (.+)', pending)[1]).unlink)
        self.assertRegex(pending, r'still works until .+\d:\d{2}:\d{2}.+automatically.*\nCheck with coconuts member')
        delayed = read_link('coconut://pair/' + re.search(r'Link: .+#invite/([a-z2-7]+)', pending)[1])
        self.assertEqual(pair(delayed, 'Phone', 'e').get('/v1/bento')['me']['name'], 'Sam')
        mcp = pair(computer, 'Coconuts MCP', 'a')
        phone = pair(app, 'Phone', 'b')
        self.assertEqual(pair(read_link(earlier['link']), 'Phone', 'f').get('/v1/bento')['me']['name'], 'Lee')
        own = phone.get('/v1/bento')['me']
        self.assertEqual(mcp.get('/v1/bento')['me'], own)
        self.assertEqual(phone.status('POST', '/v1/device/invite', {'member': self.ann.member}), 400)
        before = int(time.time())
        fresh = phone.send('POST', '/v1/device/invite', {})
        self.assertTrue(before + 86400 <= fresh['expires'] <= time.time() + 86400)
        setup = read_link(fresh['link'])
        self.assertEqual(setup['expires'], fresh['expires'])
        self.assertEqual(pair(setup, 'Computer', 'c').get('/v1/bento')['me'], own)
        with self.assertRaises(Refused) as used:
            pair(setup, 'Replay', 'd')
        self.assertEqual(used.exception.status, 401)
        row = next(r for r in scratch.tool_json('member')['members'] if r['member'] == own['id'])
        device = next(d for d in row['phones'] if d['name'] == 'Coconuts MCP')
        self.assertIn(device['id'], scratch.tool('member').stdout)
        scratch.tool('member', 'remove', device['id'])
        self.assertEqual(mcp.status('POST', '/v1/device/invite', {}), 401)
        unused = read_link(phone.send('POST', '/v1/device/invite', {})['link'])
        scratch.tool('member', 'remove', own['id'])
        self.assertEqual(phone.status('POST', '/v1/device/invite', {}), 401)
        with self.assertRaises(Refused) as revoked:
            pair(unused, 'Revoked', 'e')
        self.assertEqual(revoked.exception.status, 401)

    def test_setup_registers_the_client_and_the_job_runs_in_the_agent_folder(self):
        tool = self.scratch.tool
        self.save(self.ann, 'Reviews', '', content='<b>{{n}}</b>', data={'n': 2}, data_minutes=60)
        setup = tool('setup').stdout
        self.assertNotIn('coconuts agent on', setup)
        self.assertIn('Data · Free', tool('member', 'widgets', 'Ann').stdout)
        self.assertIn('Claude Code: connected', setup)
        self.assertIn('Codex: connected', setup)
        self.assertIn('coconuts member invite <name>', setup.splitlines()[-1])
        self.assertIn('already connected', tool('setup').stdout)
        self.assertFalse(self.scratch.tool_json('status')['answering'])
        for name, flag in [('claude', '--permission-mode dontAsk'), ('codex', '--sandbox read-only')]:
            _, widget = self.save(self.ann, 'What is open?', 'One issue.', refresh_minutes=5)
            self.due(widget['id'])
            lines = tool('answer', str(self.bin / name)).stdout.splitlines()
            self.assertEqual(Path(lines[0]).resolve(), Path(self.home).resolve())
            self.assertIn(flag, lines[1])
            self.assertIn('scheduled widget refresh', lines[1])
            self.assertIn('next_question', lines[1])
            self.scratch.answer(self.home, 'Two issues.')
        tool('mcp', 'remove')


if __name__ == '__main__':
    unittest.main()

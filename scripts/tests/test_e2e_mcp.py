"""End to end: an MCP client takes a question of a company, saves its widget and answers it (backend/coconut/mcp.py).

The test starts `python -m coconut.mcp` as Claude Code or Codex would, and speaks MCP to it on its standard input and
output. The service is the real one of a scratch Mac."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import BACKEND, ScratchCase, wait_for  # noqa: E402


class Mcp(ScratchCase):
    def test_waiting_on_the_agent_refreshes_on_both_bentos(self):
        """Decisions 5, 6 and 7. A client saves the GitHub guide's tiles and both phones see the same paid refresh."""
        guide = BACKEND.parent / 'skills/coconut/references/github-reviews.md'
        sample = json.loads(guide.read_text().split('```json\n')[1].split('```')[0])
        failed, text = self.tool('save_widget', **sample)
        self.assertFalse(failed, text)
        key = json.loads(text)['key']
        widget = self.ann.get('/v1/bento')['widgets'][0]
        self.assertEqual((widget['id'], widget['title'], widget['refresh_minutes']), (key, 'Waiting on the agent', 15))
        hero, items = widget['display']['tiles']
        self.assertEqual((hero['value'], hero['note'], widget['cost']['cost_usd']), ('2', 'Last refresh $0.02', 0.02))
        self.assertEqual([(row['title'], row['detail']) for row in items['rows']],
                         [('acme/shop#18 Fix receipts · @lee · 2d', 'Review'),
                          ('acme/site#7 Update pricing · @kim · 3h', 'Issue')])
        self.ben.send('POST', '/v1/bento', {'add': key})
        with closing(sqlite3.connect(self.scratch.data / 'coconut.sqlite3', isolation_level=None)) as db:
            db.execute('UPDATE sessions SET next_refresh=0 WHERE id=?', (key,))
        request = json.loads(self.tool('next_question', wait=0)[1])
        self.assertEqual((request['key'], request['refresh'], request['original']), (key, True, sample['question']))
        content = {'tiles': [{'kind': 'hero', 'label': 'Open requests', 'value': '0', 'note': 'Last refresh $0.01'},
                             {'kind': 'list', 'label': 'Oldest first', 'rows': [], 'empty': 'Nothing waiting'}]}
        self.assertFalse(self.tool('save_widget', key=key, content=content)[0])
        self.assertFalse(self.tool('answer', id=request['id'], text='All clear.', usage={'cost_usd': 0.01})[0])
        for phone in self.ann, self.ben:
            [updated] = [w for w in phone.get('/v1/bento')['widgets'] if w['id'] == key]
            hero, items = updated['display']['tiles']
            self.assertEqual((hero['value'], items['empty'], hero['note']), ('0', 'Nothing waiting', 'Last refresh $0.01'))
            self.assertEqual((updated['cost']['cost_usd'], updated['refresh_minutes']), (0.03, 15))
            phone.send('DELETE', '/v1/bento/' + key)

    def setUp(self):
        super().setUp()
        self.server = subprocess.Popen(
            [sys.executable, '-m', 'coconut.mcp', '--data-dir', str(self.scratch.data), '--home', self.home],
            cwd=BACKEND, env=self.scratch.environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.addCleanup(self.stop)
        self.number = 0

    def stop(self):
        self.server.stdin.close()
        self.server.wait(timeout=10)
        self.server.stdout.close()

    def rpc(self, method, params=None):
        self.number += 1
        self.server.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': self.number, 'method': method,
                                            'params': params or {}}) + '\n')
        self.server.stdin.flush()
        answer = json.loads(self.server.stdout.readline())
        self.assertEqual(answer['id'], self.number)
        return answer

    def tool(self, name, **arguments):
        result = self.rpc('tools/call', {'name': name, 'arguments': arguments})['result']
        return result['isError'], result['content'][0]['text']

    def test_the_company_gives_each_member_its_vision_and_values(self):
        """Decisions 7 and 10. The company sets its own words through MCP. Each member sees them."""
        self.assertIn('company_settings', {tool['name'] for tool in self.rpc('tools/list')['result']['tools']})
        self.addCleanup(self.reset_settings)
        before = self.ann.get('/v1/bento')
        self.assertNotIn('vision', before)
        words = {'vision': 'Help shops ship orders in a day.', 'values': 'Show the work.\nOwn the result.'}
        failed, text = self.tool('company_settings', **words)
        self.assertFalse(failed, text)
        self.assertEqual(json.loads(text)['room'], self.room)
        for change in ({'company': 'Other', 'vision': 'Elsewhere'}, {'vision': 'x', 'values': ['x']},
                       {'values': 'x' * 1001}, {'vision': 'x\ud800'}, {'vision': '\x1b[2J'}, {'features': {}}):
            self.assertTrue(self.tool('company_settings', **change)[0])
        self.assertGreaterEqual(self.ann.status('PUT', self.base + '/settings', {'vision': 'No'}), 400)
        for result in (json.loads(self.tool('company_settings')[1])['settings'],
                       json.loads(self.tool('bento', member='Ann')[1]), self.ben.get('/v1/bento')):
            self.assertEqual({name: result[name] for name in words}, words)
        self.assertFalse(self.tool('company_settings', vision='')[0])
        after = self.ann.get('/v1/bento')
        self.assertNotIn('vision', after)
        self.assertEqual(after['values'], words['values'])
        self.assertEqual([w['id'] for w in after['widgets']], [w['id'] for w in before['widgets']])

    def test_a_client_takes_a_question_saves_its_widget_and_answers(self):
        started = self.rpc('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}})['result']
        self.assertEqual(started['serverInfo']['name'], 'coconuts')
        tools = {tool['name'] for tool in self.rpc('tools/list')['result']['tools']}
        self.assertLessEqual({'next_question', 'answer', 'save_widget', 'bento', 'spend'}, tools)
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        config = Path(self.home) / 'github.json'
        config.write_text(json.dumps({'repository': 'acme/site'}))
        self.addCleanup(config.unlink)
        widget = self.ann.send('POST', '/v1/bento', {'text': 'What grew this week?', 'repo': 'acme/shop'})['widget']
        subprocess.run([*self.server.args, '--wait'], env=self.scratch.environment, cwd=BACKEND, check=True, timeout=5)
        failed, text = self.tool('next_question', wait=20)
        self.assertFalse(failed, text)
        question = json.loads(text)
        self.assertEqual((question['question'], question['asked_by']), ('What grew this week?', 'Ann'))
        self.assertEqual(question['repository'], 'acme/shop')
        key = question['key']
        self.assertIn(key, question['rules'])
        self.assertTrue(self.tool('answer', id=question['id'], text='No display yet.')[0])
        self.assertEqual(self.tool('save_widget', key=key, title='Growth', content='<h1>Up 4%</h1>')[0], False)
        self.assertEqual(self.tool('answer', id=question['id'], text='Growth is in the widget.'),
                         (False, '{"answered": true}'))
        ready = wait_for(lambda: [item for item in self.ann.get('/v1/bento')['widgets']
                                  if item['id'] == widget['id'] and item['state'] == 'ready' and item['picture']],
                         'the widget of the answer')[0]
        self.assertEqual((ready['title'], ready['line'], ready['id'], ready['picture']),
                         ('Growth', 'Growth is in the widget.', key, True))
        # The same question is answered once, and the bento and the spend read through the same server.
        self.assertTrue(self.tool('answer', id=question['id'], text='Again.')[0])
        failed, text = self.tool('bento', member='Ann')
        self.assertIn(widget['id'], [item['id'] for item in json.loads(text)['widgets']])
        self.assertFalse(self.tool('spend', range='day')[0])
        self.assertEqual(self.rpc('tools/call', {'name': 'none', 'arguments': {}})['error']['code'], -32602)


    def test_the_client_records_work_outside_a_widget_once(self):
        """Decisions 6 and 7. A measured run reaches AI spend on both phones, even with no price for the model."""
        self.assertIn('record_usage', {tool['name'] for tool in self.rpc('tools/list')['result']['tools']})
        now = int(time.time())
        report = dict(client='codex', model='example', run='checks-114', started_at=now, ended_at=now, cost_usd=0.38)
        path = f'{self.base}/spend?range=week'
        before = self.ann.get(path)['total']
        for change in ({'company': 'Other'}, {'home': '/wrong'}, {'cost_usd': -1}, {'cost_usd': True},
                       {'cost_usd': None}, {'ended_at': now - 1}, {'input_tokens': 0.5}):
            self.assertTrue(self.tool('record_usage', **(report | change))[0], change)
        for recorded in (True, False):
            failed, text = self.tool('record_usage', **report)
            self.assertFalse(failed, text)
            self.assertEqual(json.loads(text), {'run': report['run'], 'recorded': recorded})
        self.assertTrue(self.tool('record_usage', **dict(report, cost_usd=0.39))[0])
        total = json.loads(self.tool('spend', range='week')[1])['total']
        self.assertEqual(total, self.ann.get(path)['total'])
        self.assertEqual(total, self.ben.get(path)['total'])
        self.assertEqual(total['turns'], before['turns'] + 1)
        self.assertAlmostEqual(total['known_usd'], before['known_usd'] + 0.38)
        self.assertEqual(total['no_price_turns'], before['no_price_turns'])

    def test_a_client_can_create_and_refresh_a_shared_widget_without_an_app_question(self):
        content = {'tiles': [{'kind': 'hero', 'label': 'Open issues', 'value': '12'}]}
        failed, text = self.tool('save_widget', member='Ann', title='Issues', content=content,
                                 question='Track open issues', line='Two fewer.', usage={'cost_usd': 0.01})
        self.assertFalse(failed, text)
        key = json.loads(text)['key']
        widget = self.ann.get('/v1/bento')['widgets'][0]
        self.assertEqual((widget['id'], widget['state'], widget['line']), (key, 'ready', 'Two fewer.'))
        self.assertEqual(widget['by']['member'], self.ann.member)
        self.ben.send('POST', '/v1/bento', {'add': key})
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        failed, text = self.tool('save_widget', key=key, content='<h1>11</h1>', usage={'cost_usd': 0.02})
        self.assertFalse(failed, text)
        path = '/v1/sessions/' + key
        updated = self.ben.get(path)
        self.assertEqual(self.ann.get(path), updated)
        self.assertEqual((updated['title'], updated['picture'], updated['cost']['cost_usd']), ('Issues', True, 0.03))
        self.assertGreater(updated['shown_at'], widget['shown_at'])
        self.assertEqual(updated['history'], [])
        self.assertEqual(sum(w['id'] == key for w in self.ann.get('/v1/bento')['widgets']), 1)
        self.ann.send('POST', path, {'text': 'Also show labels.'})
        request = json.loads(self.tool('next_question', wait=0)[1])
        self.assertIsNone(request['repository'])
        self.assertEqual((request['key'], request['original'], request['display']['html']),
                         (key, 'Track open issues', '<h1>11</h1>'))
        self.assertFalse(self.tool('save_widget', key=key, content=content)[0])
        self.assertTrue(self.tool('answer', id=request['id'], text='Updated', usage={'cost_usd': -1})[0])
        self.assertEqual(self.ben.get(path)['state'], 'working')
        self.assertFalse(self.tool('answer', id=request['id'], text='With labels.', usage={'cost_usd': 0.01})[0])
        self.assertEqual(self.ben.get(path)['cost']['cost_usd'], 0.04)
        self.assertEqual(self.ben.get(path)['history'], [{'question': 'Also show labels.', 'answer': 'With labels.'}])

    def test_bad_arguments_and_a_different_company_change_nothing(self):
        before = self.ann.get('/v1/bento')['widgets']
        values = {'member': 'Ann', 'title': 'Issues', 'content': '<h1>0</h1>'}
        self.assertTrue(self.tool('save_widget', member='Ann', question='Watch issues', content='<h1>0</h1>')[0])
        for change in ({'company': 'Other'}, {'member': 'Unknown'}, {'key': 'finance'}, {'home': '/wrong'},
                       {'content': {}}, {'content': {'tiles': []}}, {'refresh_minutes': True},
                       {'content': {'tiles': [{}]}}, {'content': {'tiles': [{'value': '\ud800'}]}},
                       {'refresh_minutes': -1}, {'usage': {'input_tokens': -1}}):
            self.assertTrue(self.tool('save_widget', **(values | change))[0], change)
        self.assertTrue(self.tool('next_question', wait='bad')[0])
        self.assertTrue(self.tool('bento', member='Ann', company='Other')[0])
        self.assertTrue(self.tool('spend', company='Other')[0])
        self.assertEqual([w['id'] for w in before], [w['id'] for w in self.ann.get('/v1/bento')['widgets']])

    def test_ai_spend_stays_on_each_bento_with_an_earlier_settings_file(self):
        """Decision 6. The company total through MCP stays in view for each member."""
        path = self.scratch.data / 'spaces' / self.room / 'settings.json'
        path.parent.mkdir(parents=True, exist_ok=True)
        earlier = '{"features":{"ai_spend":false}}'
        path.write_text(earlier)
        self.addCleanup(path.unlink)
        before = json.loads(self.tool('spend', range='week')[1])['total']['cost_usd']
        failed, text = self.tool('save_widget', member='Ann', title='Sales', usage={'cost_usd': 0.38},
                                 content={'tiles': [{'kind': 'hero', 'label': 'Revenue', 'value': '$12,640'}]})
        self.assertFalse(failed, text)
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + json.loads(text)['key'])
        total = json.loads(self.tool('spend', range='week')[1])['total']['cost_usd']
        self.assertAlmostEqual(total, before + 0.38)
        for bento in (json.loads(self.tool('bento', member='Ann')[1]), self.ben.get('/v1/bento')):
            self.assertEqual([w['pinned'] for w in bento['widgets'] if w['id'] == 'spend'], [True])
            self.assertEqual(bento['spend']['week']['cost_usd'], total)
        self.assertEqual(self.ann.get(f'{self.base}/spend?range=week')['total']['cost_usd'], total)
        self.assertEqual(path.read_text(), earlier)


if __name__ == '__main__':
    unittest.main()

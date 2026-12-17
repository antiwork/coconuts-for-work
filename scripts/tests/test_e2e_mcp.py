import json
from pathlib import Path
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import BACKEND, ScratchCase, wait_for  # noqa: E402


class Mcp(ScratchCase):
    def setUp(self):
        super().setUp()
        self.server = subprocess.Popen(
            [sys.executable, '-m', 'coconut.mcp', '--data-dir', str(self.scratch.data), '--home', self.home, '--member', self.ann.member],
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

    def test_a_client_takes_one_scheduled_refresh_saves_and_answers(self):
        meta = {'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}}
        discovery = self.rpc('server/discover', {'_meta': meta})['result']
        self.assertIn('2025-06-18', discovery['supportedVersions'])
        self.assertEqual(discovery['resultType'], 'complete')
        self.assertEqual(self.rpc('server/discover')['error']['code'], -32602)
        self.assertEqual(self.rpc('tools/list', {'_meta': meta})['result']['tools'], self.rpc('tools/list')['result']['tools'])
        started = self.rpc('initialize', {'protocolVersion': '2025-06-18', 'capabilities': {}})['result']
        self.assertEqual(started['serverInfo']['name'], 'coconuts')
        self.assertEqual(started['protocolVersion'], '2025-06-18')
        self.assertEqual([tool['name'] for tool in self.rpc('tools/list')['result']['tools']],
                         ['next_question', 'answer', 'save_widget', 'bento', 'add_widget', 'remove_widget', 'order', 'resize_widget', 'spend'])
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        config = Path(self.home) / 'github.json'
        config.write_text(json.dumps({'repository': 'acme/site'}))
        self.addCleanup(config.unlink)
        _, widget = self.save(self.ann, 'What grew this week?', 'Growth last week.', refresh_minutes=30)
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        self.due(widget['id'], 'acme/shop')
        subprocess.run([*self.server.args, '--wait'], env=self.scratch.environment, cwd=BACKEND, check=True, timeout=5)
        failed, text = self.tool('next_question', wait=20)
        self.assertFalse(failed, text)
        question = json.loads(text)
        self.assertEqual((question['question'], question['asked_by']), ('What grew this week?', 'Ann'))
        self.assertTrue(question['refresh'])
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
        self.assertFalse(self.tool('save_widget', key=key, refresh_minutes=15)[0])
        self.due(key)
        request = json.loads(self.tool('next_question', wait=0)[1])
        self.assertIsNone(request['repository'])
        self.assertEqual((request['key'], request['original'], request['display']['html']),
                         (key, 'Track open issues', '<h1>11</h1>'))
        self.assertFalse(self.tool('save_widget', key=key, content=content)[0])
        self.assertTrue(self.tool('answer', id=request['id'], text='Updated', usage={'cost_usd': -1})[0])
        self.assertEqual(self.ben.get(path)['state'], 'working')
        self.assertFalse(self.tool('answer', id=request['id'], text='With labels.', usage={'cost_usd': 0.01})[0])
        self.assertEqual(self.ben.get(path)['cost']['cost_usd'], 0.04)
        self.assertEqual(self.ben.get(path)['history'], [])

    def test_a_paired_member_can_save_only_their_own_widget_and_the_cost_follows_it(self):
        path = '/v1/sessions/display'
        body = {'title': 'Issues', 'content': {'tiles': [{'label': 'Open', 'value': '12'}]},
                'line': 'Two fewer.', 'usage': {'cost_usd': 0.03}, 'refresh_minutes': 15}
        repeat = '0368d728-8c02-4a7a-8264-93a4b8dffba0'
        saved = self.ann.send('POST', path, body, key=repeat)
        self.assertEqual(self.ann.send('POST', path, body, key=repeat), saved)
        key = saved['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        self.assertEqual(saved['cost']['cost_usd'], 0.03)
        other = self.ben.get('/v1/bento?member=Ann')['widgets'][0]
        self.assertEqual((other['id'], other['by']['member'], other['refresh_minutes']), (key, self.ann.member, 15))
        change = {'key': key, 'content': '<h1>11</h1>', 'usage': {'cost_usd': 0.01}}
        self.ben.send('POST', '/v1/bento', {'add': key})
        self.addCleanup(self.ben.send, 'DELETE', '/v1/bento/' + key)
        self.assertEqual(self.ben.status('POST', path, change), 403)
        self.assertEqual(self.ann.status('POST', path, change | {'key': 'finance'}), 403)
        for fields in ({'member': 'Ben'}, {'company': 'Acme'}, {'id': 'request'}, {'home': self.home},
                       {'refresh_minutes': -1}, {'usage': {'cost_usd': -1}}, {'content': {'tiles': []}}):
            self.assertEqual(self.ann.status('POST', path, change | fields), 400, fields)
        refreshed = self.ann.send('POST', path, change)
        self.assertEqual(refreshed['cost']['cost_usd'], 0.04)
        seen = self.ben.get('/v1/sessions/' + key)
        self.assertEqual((seen['picture'], seen['cost'], seen['refresh_minutes']), (True, refreshed['cost'], 15))
        self.due(key)
        request = self.scratch.take(self.home)
        self.assertEqual(self.ann.status('POST', path, change), 409)
        self.assertEqual(request['key'], key)
        self.scratch.mac('POST', '/v1/sessions/answer', {'home': self.home, 'id': request['id'], 'failed': True,
                                                        'text': 'Source unavailable.'})

    def test_a_widget_appears_before_the_data_and_edits_keep_the_display_and_cost(self):
        failed, saved = self.tool('save_widget', title='Reviews', question='Track open reviews', working=True)
        self.assertFalse(failed, saved)
        key = json.loads(saved)['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        self.assertEqual(self.ann.get('/v1/bento')['widgets'][0]['state'], 'working')
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        self.assertTrue(self.tool('save_widget', key=key, content='')[0])
        self.assertFalse(self.tool('save_widget', key=key, content='<p>2</p>', usage={'cost_usd': 0.03})[0])
        self.assertFalse(self.tool('save_widget', key=key, line='Open', refresh_minutes=60)[0])
        self.assertFalse(self.tool('save_widget', key=key, title='Open reviews')[0])
        item = self.ben.get('/v1/sessions/' + key)
        self.assertEqual((item['title'], item['line'], item['refresh_minutes']), ('Open reviews', 'Open', 60))
        self.assertEqual((item['picture'], item['cost']['cost_usd'], item['cost']['turns']), (True, 0.03, 1))
        self.assertFalse(self.tool('save_widget', key=key, line='', refresh_minutes=0)[0])
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['line'], '')

    def test_shared_layout_is_personal_and_every_write_stays_with_the_server_member(self):
        tools = self.rpc('tools/list')['result']['tools']
        self.assertTrue(all(tool['description'].startswith('For Ann.') for tool in tools[2:]))
        shared = self.ben.send('POST', '/v1/sessions/display', {'title': 'Queue', 'content': '<p>17</p>'})['key']
        self.addCleanup(self.ben.send, 'DELETE', '/v1/bento/' + shared)
        self.assertFalse(self.tool('add_widget', key=shared)[0])
        self.assertFalse(self.tool('order', order=[shared])[0])
        self.assertFalse(self.tool('resize_widget', key=shared, size='small')[0])
        me = json.loads(self.tool('bento')[1])
        self.assertEqual((me['member'], me['widgets'][0]['id'], me['widgets'][0]['size']), (self.ann.member, shared, 'small'))
        for tool, args in [('save_widget', {'title': 'Mine', 'content': '<p>0</p>'}),
                           ('add_widget', {'key': shared}), ('remove_widget', {'key': shared}),
                           ('resize_widget', {'key': shared, 'size': 'medium'}), ('order', {'order': ['spend']})]:
            self.assertTrue(self.tool(tool, **args, member='Ben')[0], tool)
        self.assertTrue(self.tool('save_widget', key=shared, content='<p>0</p>')[0])
        self.assertEqual(json.loads(self.tool('bento', member='Ben')[1])['widgets'][0]['size'], 'large')
        self.assertFalse(self.tool('remove_widget', key=shared)[0])
        self.assertTrue(self.tool('resize_widget', key=shared, size='large')[0])
        self.assertFalse(self.tool('add_widget', key=shared)[0])
        self.assertEqual(self.ann.get('/v1/sessions/' + shared)['size'], 'large')
        self.assertFalse(self.tool('remove_widget', key=shared)[0])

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


if __name__ == '__main__':
    unittest.main()

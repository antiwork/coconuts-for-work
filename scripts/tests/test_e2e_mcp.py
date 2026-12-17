from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import BACKEND, Refused, ScratchCase, request, wait_for  # noqa: E402


class Mcp(ScratchCase):
    def test_github_widgets_use_free_data_and_reserve_ai_for_judgment(self):
        guide = BACKEND.parent / 'skills/coconut'
        sample = json.loads((guide / 'references/github-reviews.md').read_text().split('```json\n')[1].split('```')[0])
        failed, text = self.tool('save_widget', **sample, usage={'cost_usd': 0.02})
        self.assertFalse(failed, text)
        key = json.loads(text)['key']
        widget = self.ann.get('/v1/bento')['widgets'][0]
        self.assertEqual((widget['id'], widget['title'], widget['refresh']), (key, 'Waiting on the agent', 'data'))
        hero, items = widget['display']['tiles']
        self.assertEqual((hero['value'], widget['cost']['cost_usd']), ('2', 0.02))
        self.assertEqual([(row['title'], row['detail']) for row in items['rows']],
                         [('acme/shop#18 Fix receipts · @lee · 2d', 'Review'),
                          ('acme/site#7 Update pricing · @kim · 3h', 'Issue')])
        self.ben.send('POST', '/v1/bento', {'add': key})
        self.assertFalse(self.tool('set_data', key=key, data={'count': 0, 'items': []})[0])
        for phone in self.ann, self.ben:
            self.addCleanup(phone.send, 'DELETE', '/v1/bento/' + key)
            updated = phone.get('/v1/sessions/' + key)
            hero, items = updated['display']['tiles']
            self.assertEqual((hero['value'], items['empty'], items['rows']), ('0', 'Nothing waiting', []))
            self.assertEqual((updated['cost']['cost_usd'], updated['refresh_minutes']), (0.02, 0))

        examples = (guide / 'SKILL.md').read_text().split('```json\n')[1:4]
        for example, mode in zip(examples, ['data', 'data', 'ai'], strict=True):
            fields = json.loads(example.split('```')[0])
            saved = json.loads(self.tool('save_widget', title='Example', **fields)[1])
            self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + saved['key'])
            self.assertEqual(saved['refresh'], mode)
            self.assertEqual('warning' in saved, mode == 'ai')
        key = saved['key']
        self.ben.send('POST', '/v1/bento', {'add': key})
        self.addCleanup(self.ben.send, 'DELETE', '/v1/bento/' + key)
        self.due(key)
        question = json.loads(self.tool('next_question', wait=0)[1])
        self.assertEqual((question['key'], question['refresh']), (key, True))
        self.assertFalse(self.tool('save_widget', key=key, content={'tiles': [{'label': 'Release risk', 'value': 'Low'}]})[0])
        self.assertFalse(self.tool('answer', id=question['id'], text='Fixed.', usage={'cost_usd': 0.01})[0])
        for phone in self.ann, self.ben:
            updated = phone.get('/v1/sessions/' + key)
            self.assertEqual((updated['line'], updated['cost']['cost_usd'], updated['refresh_minutes']), ('Fixed.', 0.01, 60))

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
        save = next(t for t in self.rpc('tools/list')['result']['tools'] if t['name'] == 'save_widget')
        for message in (started['instructions'], save['description']):
            for words in ('named values', 'webhook', 'coconuts widget data', 'script', 'refresh_minutes', 'judgment', 'cost money'):
                self.assertIn(words, message)
        self.assertEqual([tool['name'] for tool in self.rpc('tools/list')['result']['tools']],
                         ['record_usage', 'company_settings', 'next_question', 'answer', 'save_widget', 'set_data', 'webhook', 'bento', 'add_widget', 'remove_widget', 'order', 'resize_widget', 'spend'])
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
        failed, receipt = self.tool('answer', id=question['id'], text='Growth is in the widget.')
        self.assertFalse(failed, receipt)
        self.assertTrue(json.loads(receipt)['answered'])
        self.assertFalse(json.loads(receipt)['cost']['cost_known'])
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
        self.assertEqual(widget['refresh'], 'manual')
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
        changed = json.loads(self.tool('save_widget', key=key, refresh_minutes=15)[1])
        self.assertIn('coconuts agent on', changed['warning'])
        self.assertEqual((changed['refresh'], changed['overdue']), ('ai', False))
        self.due(key)
        self.assertTrue(self.ben.get(path)['overdue'])
        request = json.loads(self.tool('next_question', wait=0)[1])
        self.assertIsNone(request['repository'])
        self.assertEqual((request['key'], request['original'], request['display']['html']),
                         (key, 'Track open issues', '<h1>11</h1>'))
        self.assertFalse(self.tool('save_widget', key=key, content=content)[0])
        self.assertTrue(self.tool('answer', id=request['id'], text='Updated', usage={'cost_usd': -1})[0])
        # An agent has taken the request, so the phone says it works rather than waits.
        self.assertEqual((self.ben.get(path)['state'], self.ben.get(path)['waiting']), ('working', False))
        receipt = json.loads(self.tool('answer', id=request['id'], text='With labels.', usage={'cost_usd': 0.01})[1])
        self.assertEqual(receipt['cost']['cost_usd'], 0.01)
        self.assertFalse(self.ben.get(path)['overdue'])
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

    def test_set_data_updates_every_copy_of_a_display_without_another_run(self):
        content = {'tiles': [{'kind': 'hero', 'label': '{{label}}', 'value': '{{count}}', 'delta': '{{change}}'},
                             {'kind': 'list', 'label': 'Oldest', 'rows': '{{issues}}', 'empty': 'All clear'}]}
        data = dict(label='Issues', count=1, change={'text': '+1', 'up': False, 'rise': True}, issues=[{'title': 'Fix receipts'}])
        failed, text = self.tool('save_widget', title='Support', content=content, data=data, usage={'cost_usd': 0.02})
        self.assertFalse(failed, text)
        saved = json.loads(text)
        key = saved['key']
        self.ben.send('POST', '/v1/bento', {'add': key})
        for phone in self.ann, self.ben:
            self.addCleanup(phone.send, 'DELETE', '/v1/bento/' + key)
        self.assertFalse(self.tool('save_widget', key=key, title='Support queue')[0])
        for wrong in ([], {}, dict(data, more=True), dict(data, count=False), dict(data, change={'text': []}),
                      dict(data, issues=[{'title': 'New', 'urgent': 'yes'}]), dict(data, issues=['missing title'])):
            failed, text = self.tool('set_data', key=key, data=wrong)
            self.assertTrue(failed, text)
            self.assertRegex(text, 'Expected|JSON object')
        path = '/v1/sessions/set_data'
        update = dict(key=key, data=dict(data, count=0, issues=[], change={'text': '−1', 'up': True, 'rise': False}))
        self.assertEqual(self.ben.status('POST', path, update), 403)
        self.assertEqual(self.ben.status('POST', path, dict(update, member='Ann')), 400)
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['shown_at'], saved['shown_at'])
        failed, reply = self.tool('set_data', **update)
        self.assertFalse(failed, reply)
        self.assertEqual(json.loads(reply)['cost_usd'], 0)
        self.assertGreater(json.loads(reply)['shown_at'], saved['shown_at'])
        for who in ('Ann', 'Ben'):
            item = next(w for w in json.loads(self.tool('bento', member=who)[1])['widgets'] if w['id'] == key)
            self.assertEqual((item['data'], item['cost'], item['title']), (update['data'], saved['cost'], 'Support queue'))
            number, rows = item['display']['tiles']
            self.assertEqual((number['label'], number['value'], number['delta']['text'], rows['rows']), ('Issues', '0', '−1', []))
        self.assertEqual(self.ann.send('POST', path, dict(update, data=data))['cost_usd'], 0)
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))

    def test_an_overdue_data_feed_never_starts_a_model(self):
        saved = json.loads(self.tool('save_widget', title='Reviews', content='<b>{{n}}</b>', data={'n': 1}, data_minutes=20)[1])
        key = saved['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        self.assertNotIn('warning', saved)
        self.assertEqual((saved['refresh'], saved['overdue'], saved['update_cost_usd']), ('data', False, 0))
        for args in ({'data_minutes': -1}, {'data_minutes': True}, {'data_minutes': 5, 'refresh_minutes': 1}):
            self.assertTrue(self.tool('save_widget', key=key, **args)[0])
        with closing(sqlite3.connect(self.scratch.data / 'coconut.sqlite3', isolation_level=None)) as db:
            db.execute("UPDATE sessions SET shown_at='2025-01-01T00:00:00Z' WHERE id=?", (key,))
        widget = json.loads(self.tool('bento')[1])['widgets'][0]
        self.assertTrue(widget['overdue'])
        self.assertTrue(widget['due_at'].startswith('2025-01-01T00:20:00'))
        self.assertEqual(self.tool('next_question', wait=0), (False, '{"question": null}'))
        self.assertFalse(self.tool('set_data', key=key, data={'n': 2})[0])
        self.assertFalse(self.ann.get('/v1/sessions/' + key)['overdue'])

    def test_webhook_is_an_explicit_write_only_address_of_one_widget(self):
        scratch = self.scratch
        route = scratch.data / 'tunnel/route.json'
        route.parent.mkdir(exist_ok=True)
        relay = json.loads(Path(scratch.environment['COCONUTS_COMPANY']).read_text())['relay']['url']
        route.write_text(json.dumps({'relay': relay, 'route': '1' * 64, 'mac_key': 'A' * 43}))
        self.addCleanup(route.unlink)
        key = json.loads(self.tool('save_widget', title='Reviews', content='<b>{{n}}</b>', data={'n': 1})[1])['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        with closing(sqlite3.connect(scratch.data / 'coconut.sqlite3')) as db:
            self.assertIsNone(db.execute('SELECT webhook FROM sessions WHERE id=?', (key,)).fetchone()[0])
        for change in ({'rotate': 1}, {'off': 'no'}, {'off': True, 'rotate': True}):
            self.assertTrue(self.tool('webhook', key=key, **change)[0])
        for change in ({}, {'rotate': True}, {'off': True}):
            self.assertEqual(self.ben.status('POST', '/v1/sessions/webhook', dict(key=key, **change)), 403)
        address = json.loads(self.tool('webhook', key=key)[1])['url']
        secret = address.split('/')[-1]
        self.assertRegex(secret, '^[0-9a-f]{64}$')
        self.assertNotIn(secret, self.tool('bento')[1])
        self.assertNotIn(secret, str(self.ben.get('/v1/sessions/' + key)))
        def post(token, path='/v1/widget-data', **fields):
            return request(scratch.tunnel_port, 'POST', path, {'n': 2, **fields}, {'Authorization': 'Webhook ' + token})
        for path in ['/v1/pair', '/v1/sessions/display', '/v1/sessions/webhook', '/v1/sessions/set_data']:
            with self.assertRaises(Refused):
                post(secret, path)
        with self.assertRaises(Refused):
            post(secret, key='finance')
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['data'], {'n': 1})
        receipt = post(secret)
        self.assertNotIn('key', receipt)
        self.assertEqual(receipt['cost_usd'], 0)
        self.assertEqual(self.ann.get('/v1/sessions/' + key)['data'], {'n': 2})
        self.tool('save_widget', key=key, content='<b>Static</b>')
        self.assertTrue(self.tool('webhook', key=key)[0])
        self.tool('save_widget', key=key, content='<b>{{n}}</b>', data={'n': 4})
        with self.assertRaises(Refused):
            post(secret)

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
        for tool in tools:
            self.assertEqual(tool['description'].startswith('For Ann.'), tool['name'] not in
                             ('next_question', 'answer', 'record_usage', 'company_settings'))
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

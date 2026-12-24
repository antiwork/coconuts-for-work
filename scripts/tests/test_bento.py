import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import bento  # noqa: E402
from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402

ROOM, MAC, ANN, BEN = 'a' * 64, 'b' * 64, '1' * 64, '2' * 64
BASE = f'/v1/team/rooms/{ROOM}'
ONE, TWO, AGENT = 'c' * 32, 'd' * 32, 'e' * 32


class Member(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        (Path(self.root) / 'team-phones').write_text('')
        self.service = Service(self.root, phones=True)
        self.addCleanup(self.service.close)
        with self.service.transaction():
            self.service.db.execute('''INSERT INTO team_rooms (room, relay, name, member, admin, state, epoch, profile,
                created_at) VALUES (?, '', 'Acme', ?, ?, 'active', 0, '{}', '2026-12-10T00:00:00Z')''', (ROOM, MAC, MAC))
            bento.start_sessions(self.service.db, ROOM)
            for member, name in ((ANN, 'Ann'), (BEN, 'Ben')):
                self.service.db.execute("INSERT INTO team_phones (room, member, name, created_at) VALUES (?, ?, ?, '')",
                                        (ROOM, member, name))

    def keep(self, member):
        with self.service.transaction():
            self.service._create_session(ROOM, member, 'ask:' + ONE, 'Watch sales')

    def phone(self, method, path, data=None, member=ANN, room=ROOM):
        return self.service.phone_request(method, path, data or {}, (room, member))

    def refused(self, status, *call, **named):
        with self.assertRaises(ServiceError) as refused:
            self.phone(*call, **named)
        self.assertEqual(refused.exception.status, status, call)

    def on(self, member=ANN, reader=None) -> list[str]:
        got = self.phone('GET', BASE + '/widgets', {'member': member} if reader else None, member=reader or member)
        return [widget['id'] for widget in got['widgets']]

    def agent(self):
        with self.service.transaction():
            home = self.root + '/juno'
            self.service._put('bots', {'id': AGENT, 'name': 'Juno', 'home': home})
            self.service.team_store.share(ROOM, AGENT, ONE)
        return {'home': home}

    def test_the_app_cannot_queue_words_or_list_repositories(self):
        agent = self.agent()
        saved = self.service.save_display(dict(agent, member='Ann', title='Open issues', content='<b>1</b>'))
        for path in ('/v1/bento', BASE + '/widgets'):
            self.refused(400, 'POST', path, {'text': 'More'})
            self.refused(400, 'POST', path, {'text': 'More', 'repo': 'acme/shop'})
        self.refused(404, 'POST', '/v1/sessions/' + saved['key'], {'text': 'More'})
        self.refused(404, 'GET', BASE + '/repos')
        self.assertEqual(self.service.next_question(dict(agent, wait=0)), {'question': None})

    def test_work_in_progress_expires_without_becoming_a_scheduled_refresh(self):
        agent = self.agent()
        key = self.service.save_display(dict(agent, member='Ann', title='Issues', working=True))['key']
        request = self.service._working(ROOM, key)
        with self.assertRaises(ServiceError):
            self.service.answer_question(dict(agent, id=request[0], text='Unscheduled'))
        self.assertEqual(self.service.next_question(dict(agent, wait=0)), {'question': None})
        self.service._expire_questions(request[1] + 1)
        self.assertEqual(self.phone('GET', '/v1/sessions/' + key)['state'], 'failed')
        self.assertEqual(self.service.save_display(dict(agent, member='Ann', key=key, content='<p>2</p>'))['state'], 'ready')

    def test_a_due_refresh_updates_the_same_widget_once_and_preserves_the_last_good_display(self):
        service, agent = self.service, self.agent()
        saved = service.save_display(dict(agent, member='Ann', title='Issues', question='Watch open issues',
                                          content='<b>3</b>', refresh_minutes=5))
        key = saved['key']
        path = '/v1/sessions/' + key
        self.phone('POST', '/v1/bento', {'add': key}, member=BEN)
        self.assertEqual(service.next_question(dict(agent, wait=0)), {'question': None})

        def due():
            service.db.execute('UPDATE sessions SET next_refresh=0 WHERE id=?', (key,))
            request = service.next_question(dict(agent, wait=0))
            self.assertEqual((request['refresh'], request['question'], request['key']), (True, 'Watch open issues', key))
            self.assertEqual(service.next_question(dict(agent, wait=0)), {'question': None})
            self.assertEqual(self.phone('GET', path, member=BEN)['state'], 'working')
            return request['id']

        request = due()
        service.save_display(dict(agent, key=key, id=request, content='<b>4</b>'))
        service.answer_question(dict(agent, id=request, failed=True, text='No access'))
        failed = self.phone('GET', path)
        self.assertEqual((failed['reason'], failed['shown_at']), ('No access', saved['shown_at']))
        self.assertEqual(service.next_question(dict(agent, wait=0)), {'question': None})
        request = due()
        service.save_display(dict(agent, key=key, id=request, content={'tiles': [{'value': '7'}]}, refresh_minutes=0))
        service.answer_question(dict(agent, id=request, text='Updated', usage={'cost_usd': 0.04}))
        result = self.phone('GET', path, member=BEN)
        self.assertEqual((result['state'], result['display']['tiles'][0]['value'], result['history']), ('ready', '7', []))
        self.assertEqual((result['cost']['cost_usd'], result['refresh_minutes']), (0.04, 0))
        self.assertEqual(self.on().count(key), 1)

    def test_html_values_only_fill_text_and_each_update_draws_a_new_picture(self):
        service, agent = self.service, self.agent()
        fields = dict(agent, member='Ann', title='Update', data={'title': 'Ready'})
        for content in ('<script>{{title}}</script>', '<em title="{{title}}">', '<style>{{title}}</style>'):
            with self.assertRaisesRegex(ServiceError, 'HTML text'):
                service.save_display(dict(fields, content=content))
        key = service.save_display(dict(fields, content='<em>{{title}}</em> {{title}}'))['key']
        drawings = []
        def draw(content, *_):
            drawings.append(content)
            return b'\x89PNG\r\n\x1a\n'
        service.widget_draw = draw
        for value in ('Ready', '<b>&{{title}}'):
            service.set_data(dict(agent, member='Ann', key=key, data={'title': value}))
            service.widget_picture(ROOM, ANN, {'session': key})
        self.assertEqual(drawings, ['<em>Ready</em> Ready', '<em>&lt;b&gt;&amp;{{title}}</em> &lt;b&gt;&amp;{{title}}'])
        service.save_display(dict(agent, member='Ann', key=key, content='<b>Done</b>'))
        with self.assertRaisesRegex(ServiceError, 'initial data'):
            service.set_data(dict(agent, member='Ann', key=key, data={'title': 'Old'}))

    def test_saves_wake_only_paired_phones_with_widgets_on_the_affected_bentos(self):
        from unittest.mock import Mock
        from coconut.team_phone_push import Place

        agent, service = self.agent(), self.service
        service._push_relay = relay = Mock(configured=True)
        relay.send.return_value = (200, 'Accepted')
        route = dict(route_id='a' * 64, send_token='b' * 64, public_key='A' * 43 + '=')
        for device, member in (('a', ANN), ('b', BEN), ('c', ANN)):
            with service.transaction():
                service.db.execute("INSERT INTO devices (id, name, token_hash, created_at, member) VALUES (?, 'Phone', ?, '', ?)",
                                   (device, device, member))
            service._push_register(device, dict(token=device * 64, environment='production', relay=route,
                                                enabled=True, widgets=device != 'c'))
        with service._push_wake:
            key = service.save_display(dict(agent, member='Ann', title='Watch releases', working=True))['key']
            self.assertFalse(service._push_due)
            service.save_display(dict(agent, member='Ann', key=key, content='<b>{{n}}</b>', data={'n': 2}))
            self.assertEqual(set(service._push_due), {'a'})
            self.phone('POST', '/v1/bento', {'add': key}, member=BEN)
            self.assertEqual(set(service._push_due), {'a', 'b'})
            phone = Place((ROOM, BEN))
            phone.device = 'b'
            service.phone_request('GET', '/v1/bento', {'member': ANN}, phone)
            self.assertEqual(set(service._push_due), {'a', 'b'})
            service.phone_request('GET', '/v1/bento', {}, phone)
            self.assertEqual(set(service._push_due), {'a'})
            service._push_due.clear()
            service.set_data(dict(agent, member='Ann', key=key, data={'n': 3}))
            self.assertEqual(set(service._push_due), {'a', 'b'})
            service._push_due.clear()
            self.phone('PUT', f'/v1/bento/{key}', {'size': 'small'}, member=BEN)
            self.assertEqual(set(service._push_due), {'b'})
            service.save_display(dict(agent, member='Ann', key=key, line='New release'))
            self.assertEqual(set(service._push_due), {'a', 'b'})
            service._push_due.clear()
            service._push_send('a')
            self.assertEqual(relay.seal.call_args.args[1], {'coconut': {'kind': 'widgets', 'version': 1, 'device_id': 'a'}})
            self.assertTrue(relay.send.call_args.kwargs['widgets'])
            self.phone('DELETE', f'/v1/bento/{key}', member=BEN)
            service._push_due.clear()
            service.save_display(dict(agent, member='Ann', key=key, line='Deployed'))
            self.assertEqual(set(service._push_due), {'a'})
            self.assertGreaterEqual(service._push_due['a'][0], service._push_after['a'])
            with service.transaction():
                service.db.execute("DELETE FROM devices WHERE id='a'")
            service._push_send('a')
            self.assertFalse(service._push_due)
            relay.send.assert_called_once()

    def test_a_member_moves_each_session_and_removes_none_that_the_company_gives(self):
        self.assertEqual(self.on(), list(bento.FIXED))
        self.phone('PUT', BASE + '/widgets', {'order': ['spend']})
        self.assertEqual(self.on(), ['spend', 'sessions', *bento.FIXED[2:]])
        # The sessions that the company gives are pinned, and each entry says so.
        for pinned in bento.FIXED:
            with self.assertRaises(ServiceError) as refused:
                self.phone('DELETE', f'{BASE}/widgets/{pinned}')
            self.assertEqual((refused.exception.status, str(refused.exception)), (403, bento.PINNED))
            with self.assertRaises(ServiceError) as refused:
                self.service.team_request('DELETE', f'{BASE}/widgets/{pinned}', {'member': 'Ann'})
            self.assertEqual(refused.exception.status, 403)
        self.assertEqual([widget['pinned'] for widget in self.phone('GET', BASE + '/widgets')['widgets']], [True] * len(bento.FIXED))
        self.assertEqual(self.on(BEN), list(bento.FIXED), 'The order of Ann is not the order of Ben.')
        self.assertEqual(self.phone('POST', BASE + '/widgets', {'add': 'sessions'})['added'], 'sessions')
        self.assertEqual(self.on(), ['spend', 'sessions', *bento.FIXED[2:]], 'An add of a session that is there changes nothing.')
        for call in (('DELETE', BASE + '/widgets/page:none'), ('DELETE', BASE + '/widgets/ask:' + ONE),
                     ('POST', BASE + '/widgets', {'add': 'page:none'}), ('POST', BASE + '/widgets', {'add': 'ask:' + ONE})):
            self.refused(404, *call)
        for call in (('PUT', BASE + '/widgets', {'order': 'no'}), ('PUT', BASE + '/widgets', {'order': ['no']}),
                     ('POST', BASE + '/widgets', {'add': 7}), ('POST', BASE + '/widgets', {}),
                     ('POST', BASE + '/widgets', {'add': 'sessions', 'from': BEN}),
                     ('PUT', BASE + '/widgets', {'order': [], 'member': BEN}),
                     ('POST', BASE + '/widgets', {'add': 'sessions', 'member': BEN}),
                     ('DELETE', BASE + '/widgets/sessions', {'member': BEN})):
            self.refused(400, *call)
        self.refused(403, 'POST', f'/v1/team/rooms/{"c" * 64}/widgets', {'text': 'A question?'})

    def test_a_list_from_an_older_version_loses_the_built_in_top_priority(self):
        with self.service.transaction():
            self.service._keep_bento(ROOM, ANN, ['top-priority', 'spend', 'sessions'])
        self.assertEqual(self.on(), ['spend', 'sessions', *bento.FIXED[2:]])
        self.phone('PUT', BASE + '/widgets', {'order': ['sessions']})
        self.assertEqual(self.on(), list(bento.FIXED))

    def test_a_member_adds_a_session_that_is_on_the_bento_of_another_member(self):
        self.keep(BEN)
        add = {'add': 'ask:' + ONE}
        self.assertEqual(self.phone('POST', BASE + '/widgets', add)['added'], 'ask:' + ONE, 'An add needs no look first.')
        self.assertEqual(self.phone('POST', BASE + '/widgets', add)['added'], 'ask:' + ONE, 'A second add changes nothing.')
        mine = [widget for widget in self.phone('GET', BASE + '/widgets')['widgets'] if widget['kind'] == 'asked']
        self.assertEqual([(w['id'], w['by'], 'repo' in w) for w in mine], [('ask:' + ONE, {'member': BEN, 'name': 'Ben'}, False)])
        self.assertEqual((mine[0]['line'], mine[0]['state']), ('', 'failed'), 'Each reader has the line and the reason.')
        self.assertEqual(mine[0]['reason'], bento.NO_ANSWER)
        self.assertEqual(self.on(BEN, reader=ANN)[0], 'ask:' + ONE)
        self.phone('DELETE', BASE + '/widgets/ask%3A' + ONE, member=BEN)
        self.assertEqual((self.on(BEN), self.on()[-1]), (list(bento.FIXED), 'ask:' + ONE))
        self.phone('DELETE', BASE + '/widgets/ask:' + ONE)
        self.assertEqual(self.on(), list(bento.FIXED))
        self.assertEqual(self.phone('GET', '/v1/sessions/ask:' + ONE)['question'], 'Watch sales')

    def test_the_operator_arranges_a_bento_and_asks_nothing(self):
        tool = self.service.team_request
        self.keep(BEN)
        self.assertEqual(tool('POST', BASE + '/widgets', {'member': 'Ann', 'add': 'ask:' + ONE})['added'],
                         'ask:' + ONE)
        self.assertEqual(tool('PUT', BASE + '/widgets', {'member': 'Ann', 'order': ['ask:' + ONE]})['order'], ['ask:' + ONE])
        self.assertEqual(self.on()[0], 'ask:' + ONE)
        self.assertEqual(tool('DELETE', BASE + '/widgets/ask:' + ONE, {'member': ANN})['removed'], 'ask:' + ONE)
        for body in ({'member': 'Ann', 'text': 'As Ann?'}, {'add': 'sessions'}, {'member': 'Ann'}):
            with self.assertRaises(ServiceError) as refused:
                tool('POST', BASE + '/widgets', body)
            self.assertEqual(refused.exception.status, 400, body)

    def test_the_company_has_no_switch_for_the_own_bentos(self):
        with self.assertRaises(ServiceError) as refused:
            self.service.team_request('PUT', BASE + '/settings', {'features': {'own_bento': False}})
        self.assertEqual(refused.exception.status, 400)
        self.assertEqual(self.phone('PUT', BASE + '/widgets', {'order': ['spend']})['order'], ['spend'])
        self.refused(400, 'POST', BASE + '/widgets', {'text': 'A question?', 'agent': 't-x'})

    def test_a_bento_rejects_duplicates_beyond_its_limit_without_losing_the_order(self):
        with self.service.transaction():
            for number in range(bento.MOST):
                self.service._create_session(ROOM, ANN, f'ask:{number}', 'Watch sales')
        before = self.service.bento_of(ROOM, ANN)
        self.assertEqual(len(before), len(bento.FIXED) + bento.MOST)
        self.phone('PUT', '/v1/bento', {'order': [before[0], before[0]]})
        with self.assertRaises(ServiceError) as refused, self.service.transaction():
            self.service._create_session(ROOM, ANN, 'ask:extra', 'Watch more')
        self.assertEqual(refused.exception.status, 409)
        self.assertEqual(self.service.bento_of(ROOM, ANN), before)
        self.refused(404, 'GET', '/v1/sessions/ask:extra')

    def test_old_files_are_left_untouched(self):
        old = Path(self.root) / 'members' / ANN / 'layout.json'
        old.parent.mkdir(parents=True)
        old.write_text(json.dumps({'layout': 'old'}))
        self.phone('PUT', '/v1/bento', {'order': ['finance']})
        self.assertEqual(self.on()[0], 'finance')
        self.assertEqual(json.loads(old.read_text()), {'layout': 'old'})


if __name__ == '__main__':
    unittest.main()

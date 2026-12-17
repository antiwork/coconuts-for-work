import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import bento, org_repos  # noqa: E402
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

    def test_the_question_gives_the_agent_the_key_and_rules_of_its_widget(self):
        agent = self.agent()
        made = self.phone('POST', '/v1/bento', {'text': 'Watch sales'})['widget']
        request = self.service.next_question(dict(agent, wait=0))
        self.assertEqual((request['key'], request['asked_by']), (made['id'], 'Ann'))
        self.assertIn('save_widget', request['rules'])
        self.assertIn(made['id'], request['rules'])
        self.assertEqual(self.service.next_question(dict(agent, wait=0)), {'question': None})
        self.refused(409, 'POST', '/v1/sessions/' + made['id'], {'text': 'Again'})

    def test_the_phone_and_command_list_only_the_company_repositories(self):
        home = Path(self.agent()['home'])
        home.mkdir()
        path = BASE + '/repos'
        # A Mac with no GitHub sign-in and no repository of the company has nothing to choose.
        with patch.dict(org_repos._lists, clear=True), patch.object(org_repos, '_token', return_value=None):
            self.assertEqual(self.phone('GET', path), {'room': ROOM, 'owner': None, 'repos': [], 'error': org_repos.NO_OWNER})
            self.refused(400, 'POST', '/v1/bento', {'text': 'Watch issues', 'repo': 'acme/shop'})
        # A signed-in Mac lists what its sign-in reaches, with no setting, and a question may be in one of those.
        reached = [{'repo': 'other/shop', 'private': True}]
        with patch.dict(org_repos._lists, clear=True), patch.object(org_repos, '_read', return_value=reached) as read:
            self.assertEqual(self.phone('GET', path), {'room': ROOM, 'owner': None, 'repos': reached, 'error': None})
            read.assert_called_once_with(None)
            made = self.phone('POST', '/v1/bento', {'text': 'Watch issues', 'repo': 'Other/Shop'})['widget']
            self.assertEqual(made['repo'], 'Other/Shop')
            self.phone('DELETE', '/v1/bento/' + made['id'])
            self.refused(400, 'POST', '/v1/bento', {'text': 'Watch issues', 'repo': 'other/site'})
        (home / 'github.json').write_text(json.dumps({'repository': 'acme/site'}))
        listed = [{'repo': 'acme/shop', 'private': True}, {'repo': 'acme/site', 'private': False}]
        want = {'room': ROOM, 'owner': 'acme', 'repos': listed, 'error': None}
        with patch.dict(org_repos._lists, clear=True), patch.object(org_repos, '_read', return_value=listed) as read:
            self.assertEqual(self.phone('GET', path), want)
            self.assertEqual(self.service.team_request('GET', path, {}), want)
            read.assert_called_once_with('acme')
        for repo in ('other/shop', 'shop', 'acme/..', ['acme/shop']):
            self.refused(400, 'POST', '/v1/bento', {'text': 'Watch issues', 'repo': repo})
        self.assertEqual(self.on(), list(bento.FIXED))

    def test_a_request_its_changes_and_refreshes_keep_one_repository(self):
        agent = self.agent()
        home = Path(agent['home'])
        home.mkdir()
        (home / 'github.json').write_text(json.dumps({'repository': 'acme/site'}))
        body = {'text': 'Watch issues', 'repo': 'acme/shop'}
        repeat = '5b1f3c9e-6a2d-4c1b-9e7a-0d2f1b3c4a5e'

        def send(request):
            return self.service.phone_request('POST', '/v1/bento', request, (ROOM, ANN), repeat)['widget']

        widget = send(body)
        self.assertEqual(send(body), widget)
        with self.assertRaises(ServiceError) as refused:
            send(dict(body, repo='acme/site'))
        self.assertEqual(refused.exception.status, 409)
        key = widget['id']
        path = '/v1/sessions/' + key

        def answer(words):
            request = self.service.next_question(dict(agent, wait=0))
            self.assertEqual((request['key'], request['question'], request['repository']), (key, words, 'acme/shop'))
            self.service.save_display(dict(agent, key=key, id=request['id'], content='<b>4</b>', refresh_minutes=5))
            self.service.answer_question(dict(agent, id=request['id'], text='Four issues.'))

        answer('Watch issues')
        self.refused(400, 'POST', path, dict(body, repo='acme/site'))
        self.phone('POST', path, {'text': 'Only open ones'})
        answer('Only open ones')
        self.assertEqual(self.phone('GET', path, member=BEN)['repo'], 'acme/shop')
        self.service.db.execute('UPDATE sessions SET next_refresh=0 WHERE id=?', (key,))
        refresh = self.service.next_question(dict(agent, wait=0))
        self.assertEqual((refresh['refresh'], refresh['repository']), (True, 'acme/shop'))

    def test_a_change_of_github_owner_does_not_send_the_old_repository_to_the_agent(self):
        agent = self.agent()
        home = Path(agent['home'])
        home.mkdir()
        config = home / 'github.json'
        config.write_text(json.dumps({'repository': 'acme/site'}))
        widget = self.phone('POST', '/v1/bento', {'text': 'Watch issues', 'repo': 'acme/shop'})['widget']
        config.write_text(json.dumps({'repository': 'other/site'}))
        self.assertIsNone(self.service.next_question(dict(agent, wait=0))['repository'])
        self.assertEqual(self.phone('GET', '/v1/sessions/' + widget['id'])['repo'], 'acme/shop')

    def test_an_answer_notifies_only_the_requesting_members_phones_while_the_widget_is_kept(self):
        service, agent = self.service, self.agent()
        relay = service._push_relay = Mock(configured=True)
        relay.send.return_value = (200, '')
        service._push_later = Mock()
        with service.transaction():
            for member, device in ((ANN, 'phone'), (BEN, 'other')):
                service.db.execute("INSERT INTO devices(id, name, token_hash, created_at, member) VALUES (?,?,?,'',?)",
                                   (device, device, device, member))
                service.db.execute("INSERT INTO push_devices VALUES (?,?,'fcm',1,0)", (device, device))
                service.db.execute("INSERT INTO push_routes VALUES (?,?)", (device, json.dumps({'public_key': device})))
        key = self.phone('POST', '/v1/bento', {'text': 'Open issues'})['widget']['id']
        self.phone('POST', '/v1/bento', {'add': key}, member=BEN)
        request = service.next_question(dict(agent, wait=0))
        service.save_display(dict(agent, id=request['id'], key=key, content={'tiles': [{'value': '12'}]}))
        service.answer_question(dict(agent, id=request['id'], text='Two fewer.'))
        service._push_later.assert_called_once()
        queued = service._push_later.call_args.args[1:]
        service._push_send(*queued)
        relay.send.assert_called_once()
        public, payload = relay.seal.call_args.args[:2]
        self.assertEqual((public, payload['aps']['alert']['body']), ('phone', 'Two fewer.'))
        self.assertEqual(payload['coconut']['session'], key)
        self.assertEqual(payload['navigate'], '/session/ask%3A' + key[4:] + '?from=push&device=phone')
        self.phone('DELETE', '/v1/bento/' + key)
        service._push_send(*queued)
        relay.send.assert_called_once()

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

    def test_a_member_moves_each_session_and_removes_none_that_the_company_gives(self):
        self.assertEqual(self.on(), list(bento.FIXED))
        self.phone('PUT', BASE + '/widgets', {'order': ['top-priority']})
        self.assertEqual(self.on(), ['top-priority', 'sessions', *bento.FIXED[2:]])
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
        self.assertEqual(self.on(), ['top-priority', 'sessions', *bento.FIXED[2:]], 'An add of a session that is there changes nothing.')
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

    def test_a_member_adds_a_session_that_is_on_the_bento_of_another_member(self):
        self.keep(BEN)
        add = {'add': 'ask:' + ONE}
        self.assertEqual(self.phone('POST', BASE + '/widgets', add)['added'], 'ask:' + ONE, 'An add needs no look first.')
        self.assertEqual(self.phone('POST', BASE + '/widgets', add)['added'], 'ask:' + ONE, 'A second add changes nothing.')
        mine = [widget for widget in self.phone('GET', BASE + '/widgets')['widgets'] if widget['kind'] == 'asked']
        self.assertEqual([(w['id'], w['by'], w['repo']) for w in mine], [('ask:' + ONE, {'member': BEN, 'name': 'Ben'}, None)])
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
        self.assertEqual(self.phone('PUT', BASE + '/widgets', {'order': ['top-priority']})['order'], ['top-priority'])
        # An ask names no agent: a company has one.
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

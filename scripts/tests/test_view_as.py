"""View as a member (backend/coconut/view_as.py)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import view_as  # noqa: E402
from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402

ROOM, MAC, ANN, BEN, CAT = 'a' * 64, 'b' * 64, '1' * 64, '2' * 64, '3' * 64
BASE = f'/v1/team/rooms/{ROOM}'
QUEUE = {'kind': 'page', 'name': 'Queue', 'symbol': '', 'key': 'support'}
DESK = {'id': 'desk', 'name': 'Support desk', 'oneBar': False, 'tabs': [QUEUE, {'kind': 'chat', 'name': 'Chat', 'symbol': ''}]}
PLAIN = {'id': 'plain', 'name': 'No chat', 'oneBar': False, 'tabs': [QUEUE]}


class ViewAs(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        (Path(self.root) / 'team-phones').write_text('')
        self.service = Service(self.root, phones=True)
        self.addCleanup(self.service.close)
        with self.service.transaction():
            self.service.db.execute('''INSERT INTO team_rooms (room, relay, name, member, admin, state, epoch, profile,
                created_at) VALUES (?, '', 'Acme', ?, ?, 'active', 0, '{}', '2026-12-10T00:00:00Z')''', (ROOM, MAC, MAC))
            for member, name in ((ANN, 'Ann'), (BEN, 'Ben'), (CAT, 'Cat')):
                self.service.db.execute("INSERT INTO team_phones (room, member, name, created_at) VALUES (?, ?, ?, '')",
                                        (ROOM, member, name))
            self.service.db.execute('INSERT INTO bots (id, data) VALUES (?, ?)', ('agent1', json.dumps(
                {'id': 'agent1', 'name': 'Juno', 'folder': self.root + '/agent-folder', 'created_at': '', 'rank': 1})))
            self.service.db.execute('INSERT INTO team_shares (room, bot, entry) VALUES (?, ?, ?)',
                                    (ROOM, 'agent1', 'e' * 64))
        self.service.team_request('PUT', BASE + '/settings', {'layouts': [DESK, PLAIN]})
        self.phone('PUT', '/v1/arrangement', {'arrangement': {'layout': 'plain', 'text': 'bigger'}}, BEN)

    def phone(self, method, path, data=None, member=ANN, room=ROOM):
        return self.service.phone_request(method, path, data or {}, (room, member))

    def test_a_member_views_another_member_and_each_hour_of_looking_is_a_line(self):
        """Inside a company nothing is closed between its members: a view needs no start, it has each chat of the
        member, and the log records who looked."""
        got = self.phone('GET', f'{BASE}/view-as/{BEN}')
        self.assertEqual((got['member'], got['name']), (BEN, 'Ben'))
        self.assertNotIn('private_chats', got)
        self.assertEqual(len(self.service._view_lines(ROOM)), 1, 'The look wrote its line.')
        started = self.phone('POST', BASE + '/view-as', {'member': BEN})
        self.assertEqual((started['member'], started['name']), (BEN, 'Ben'))
        self.assertEqual(got['layout'], {'id': 'plain', 'name': 'No chat', 'by': 'choice', 'oneBar': False,
                                         'tabs': [QUEUE]})
        self.assertEqual(got['text'], {'value': 'bigger', 'by': 'choice'})
        self.assertEqual(got['pages'], [])
        # Ann is no admin of anything: each member views each other member. Ben views Ann too.
        self.assertEqual(self.phone('GET', f'{BASE}/view-as/{ANN}', member=BEN)['layout']['id'], 'desk')
        # The operator reads each start, and a member reads who looked at the own view.
        views = self.service.team_request('GET', BASE + '/view-as', {})['views']
        self.assertEqual([(view['viewer_name'], view['member_name']) for view in views], [('Ben', 'Ann'), ('Ann', 'Ben'), ('Ann', 'Ben')])
        mine = self.phone('GET', BASE + '/view-as', member=BEN)['views']
        self.assertEqual([(view['viewer'], view['viewer_name']) for view in mine], [(ANN, 'Ann')] * 2)
        self.assertEqual(self.phone('GET', BASE + '/view-as', member='4' * 64)['views'], [])
        log = Path(self.root) / 'spaces' / ROOM / 'view-as.log'
        self.assertEqual((len(log.read_text().splitlines()), log.stat().st_mode & 0o777), (3, 0o600))

    def test_the_operator_and_the_agent_read_the_words_of_a_chat(self):
        """`coconuts chat read`: inside a company each chat is open to each member, so a tool of this Mac reads the
        words of the direct chat of a member with an agent too. The look is a line of the log, and a member reads who
        looked."""
        with self.service.transaction():
            self.service.db.execute("INSERT INTO team_names (room, entry, member, kind, name) VALUES (?, ?, ?, 'bot', 'Juno')",
                                    (ROOM, 'e' * 64, MAC))
            for first, writer, text in ((1, BEN, 'The private words.'), (2, 'e' * 64, 'The answer.')):
                self.service.db.execute('''INSERT INTO team_directs (room, entry, first, writer, member, text, created_at,
                    updated_at, edited, bot) VALUES (?, ?, ?, ?, ?, ?, '2026-12-16T00:00:00Z', '', 0, ?)''',
                                        (ROOM, f'{first:064x}', first, writer, BEN, text, 'e' * 64))
        read = self.service.team_request('GET', BASE + '/reads', {'member': 'Ben', 'agent': 'Juno'})
        self.assertEqual(([(message['text'], message['this_mac']) for message in read['messages']], read['agent'],
                          read['member'], read['member_name']),
                         ([('The answer.', False), ('The private words.', True)], 'Juno', BEN, 'Ben'))
        older = self.service.team_request('GET', BASE + '/reads', {'member': BEN, 'agent': 'Juno', 'limit': '1'})
        self.assertEqual(([message['text'] for message in older['messages']], older['before']), (['The answer.'], 2))
        mine = self.phone('GET', BASE + '/view-as', member=BEN)['views']
        self.assertEqual([(view['viewer'], view['viewer_name']) for view in mine], [(MAC, 'coconuts on the Mac')])
        for data, status in (({}, 400), ({'member': BEN}, 400), ({'agent': 'Juno'}, 400),
                             ({'member': BEN, 'agent': 'Nobody'}, 409), ({'member': 'Zed', 'agent': 'Juno'}, 409)):
            with self.assertRaises(ServiceError) as refused:
                self.service.team_request('GET', BASE + '/reads', data)
            self.assertEqual(refused.exception.status, status, data)
        for method in ('POST', 'PUT', 'DELETE'):
            with self.assertRaises(ServiceError):
                self.service.team_request(method, BASE + '/reads', {'member': BEN, 'agent': 'Juno', 'text': 'As Ben.'})
        self.assertEqual(len(self.service.team_request('GET', BASE + '/reads', {'member': BEN, 'agent': 'Juno'})
                             ['messages']), 2)

    def test_no_switch_closes_a_chat_inside_a_company(self):
        self.assertFalse(hasattr(view_as, 'INCLUDE_PRIVATE_CHATS'))
        with self.assertRaises(ServiceError) as refused:
            self.service.team_request('PUT', BASE + '/settings', {'features': {'private_chats': True}})
        self.assertEqual(refused.exception.status, 400)

    def test_a_view_only_reads(self):
        self.phone('POST', BASE + '/view-as', {'member': BEN})
        own = Path(self.root) / 'members' / BEN / 'layout.json'
        before = own.read_text()
        for method, path in (('PUT', f'{BASE}/view-as/{BEN}'), ('POST', f'{BASE}/view-as/{BEN}'),
                             ('DELETE', f'{BASE}/view-as/{BEN}'), ('PATCH', f'{BASE}/view-as/{BEN}'),
                             ('POST', f'{BASE}/view-as/{BEN}/messages'), ('PUT', BASE + '/view-as'),
                             ('GET', f'{BASE}/view-as/{BEN}/directs')):
            with self.assertRaises(ServiceError) as refused:
                self.phone(method, path, {'arrangement': {'layout': 'desk'}, 'text': 'In the name of Ben.'})
            self.assertEqual(refused.exception.status, 405, (method, path))
        self.assertEqual(own.read_text(), before)
        # The routes of the viewer are those of the viewer: a write of the layout changes the file of Ann only.
        self.phone('PUT', '/v1/arrangement', {'arrangement': {'layout': 'plain'}})
        self.assertEqual(own.read_text(), before)

    def test_a_phone_outside_the_space_and_a_member_that_is_none_are_refused(self):
        other, eve = 'c' * 64, '9' * 64
        for method, path in (('POST', BASE + '/view-as'), ('GET', f'{BASE}/view-as/{BEN}'), ('GET', BASE + '/view-as')):
            with self.assertRaises(ServiceError) as refused:
                self.phone(method, path, {'member': BEN}, eve, other)
            self.assertEqual(refused.exception.status, 403, path)
        for member, status in ((eve, 404), ('Ben', 404), (None, 404), (ANN, 400)):
            with self.assertRaises(ServiceError) as refused:
                self.phone('POST', BASE + '/view-as', {'member': member})
            self.assertEqual(refused.exception.status, status, member)
        for path in (f'{BASE}/view-as/{eve}', f'{BASE}/view-as/{eve}/directs/t-x/messages'):
            with self.assertRaises(ServiceError) as refused:
                self.phone('GET', path)
            self.assertEqual(refused.exception.status, 404)
        self.assertFalse((Path(self.root) / 'spaces' / ROOM / 'view-as.log').exists())
        with self.assertRaises(ServiceError) as refused:
            self.service.team_request('GET', f'/v1/team/rooms/{other}/view-as', {})
        self.assertEqual(refused.exception.status, 404)

    def test_a_look_after_an_hour_is_a_new_line_and_is_not_refused(self):
        self.phone('GET', f'{BASE}/view-as/{BEN}')
        self.phone('GET', f'{BASE}/view-as/{BEN}')
        self.assertEqual(len(self.service._view_lines(ROOM)), 1)
        key = (ROOM, ANN, BEN)
        self.service._view_started = {key: self.service._view_started[key] - view_as.START_SECONDS - 1}
        self.assertEqual(self.phone('GET', f'{BASE}/view-as/{BEN}')['member'], BEN)
        self.assertEqual(len(self.service._view_lines(ROOM)), 2)


if __name__ == '__main__':
    unittest.main()

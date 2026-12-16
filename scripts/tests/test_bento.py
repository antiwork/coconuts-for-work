"""The bento of a member (backend/coconut/bento.py): the file of the member, the rule of a turn, and who changes
what. An ask needs a turn, so it runs end to end in test_e2e_core.py and test_e2e_command.py."""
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
from coconut.team_store import APP_PAGES  # noqa: E402

ROOM, MAC, ANN, BEN = 'a' * 64, 'b' * 64, '1' * 64, '2' * 64
BASE = f'/v1/team/rooms/{ROOM}'
ONE, TWO, AGENT = 'c' * 32, 'd' * 32, 'e' * 32


def asked(thread=ONE, **fields) -> dict:
    return {'id': f'ask:{thread}', 'room': ROOM, 'agent': AGENT, 'member': ANN, 'asked_at': '2026-12-16T10:00:00Z',
            **fields}


class File(unittest.TestCase):
    def test_the_key_of_a_session_is_of_its_conversation_and_no_page_of_the_library(self):
        self.assertEqual(bento.session_key(ONE), 'widget-' + 'c' * 16)
        self.assertTrue(bento.session_key(ONE).startswith(APP_PAGES))

    def test_only_what_is_valid_counts(self):
        """An agent can write the folder of a member: what is no session is none, and the file names no key of a
        page, so no file points a session at another page."""
        got = bento.kept({'added': [asked(key='finance', title='Words'), asked(), {'id': 'ask:no', 'room': ROOM},
                                    'text', {'id': 'page:grow', 'room': ROOM, 'more': 1}, {'id': 'sessions', 'room': ROOM},
                                    asked(TWO, agent='x'), {'id': 'page:ship'}],
                          'removed': ['sessions'], 'order': ['top-priority', 'no', 'top-priority'],
                          'asked': [ONE, 'no', ONE]})
        self.assertEqual(got, {'added': [asked(), {'id': 'page:grow', 'room': ROOM}], 'order': ['top-priority'],
                               'asked': [ONE]})
        for value in (None, [], {'added': 'no'}, {'added': {}, 'order': 3}):
            self.assertEqual(bento.kept(value), {'added': [], 'order': [], 'asked': []})
        many = bento.kept({'added': [asked(f'{number:032x}') for number in range(40)]})
        self.assertEqual(len(many['added']), bento.MOST)


class Member(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        (Path(self.root) / 'team-phones').write_text('')
        self.service = Service(self.root, phones=True)
        self.addCleanup(self.service.close)
        with self.service.transaction():
            self.service.db.execute('''INSERT INTO team_rooms (room, relay, name, member, admin, state, epoch, profile,
                created_at) VALUES (?, '', 'Acme', ?, ?, 'active', 0, '{}', '2026-12-10T00:00:00Z')''', (ROOM, MAC, MAC))
            for member, name in ((ANN, 'Ann'), (BEN, 'Ben')):
                self.service.db.execute("INSERT INTO team_phones (room, member, name, created_at) VALUES (?, ?, ?, '')",
                                        (ROOM, member, name))

    def file(self, member=ANN) -> Path:
        return Path(self.root) / 'members' / member / bento.FILE

    def keep(self, member=ANN, **fields):
        self.file(member).parent.mkdir(parents=True, exist_ok=True)
        self.file(member).write_text(json.dumps(fields))

    def phone(self, method, path, data=None, member=ANN, room=ROOM):
        return self.service.phone_request(method, path, data or {}, (room, member))

    def refused(self, status, *call, **named):
        with self.assertRaises(ServiceError) as refused:
            self.phone(*call, **named)
        self.assertEqual(refused.exception.status, status, call)

    def on(self, member=ANN, reader=None) -> list[str]:
        got = self.phone('GET', BASE + '/widgets', {'member': member} if reader else None, member=reader or member)
        return [widget['id'] for widget in got['widgets'] if widget['layout']]

    def test_a_turn_in_a_conversation_that_a_question_started_gets_the_rule_of_its_display(self):
        self.keep(asked=[ONE])
        rules = self.service.bento_rules(ROOM, ANN, ONE, 'Ann', '/agents/juno')
        for words in ('screen of Ann', '`widget-' + 'c' * 16 + '`', '--home /agents/juno', '--audience people'):
            self.assertIn(words, rules)
        for member, thread in ((ANN, TWO), (ANN, None), (ANN, ''), (BEN, ONE)):
            self.assertEqual(self.service.bento_rules(ROOM, member, thread, 'Ann', '/agents/juno'), '')

    def test_a_member_moves_each_session_and_removes_none_that_the_company_gives(self):
        self.assertEqual(self.on(), ['sessions', 'top-priority'])
        self.phone('PUT', BASE + '/widgets', {'order': ['top-priority']})
        self.assertEqual(self.on(), ['top-priority', 'sessions'])
        # The sessions that the company gives are pinned, and each entry says so.
        for pinned in bento.FIXED:
            with self.assertRaises(ServiceError) as refused:
                self.phone('DELETE', f'{BASE}/widgets/{pinned}')
            self.assertEqual((refused.exception.status, str(refused.exception)), (403, bento.PINNED))
            with self.assertRaises(ServiceError) as refused:
                self.service.team_request('DELETE', f'{BASE}/widgets/{pinned}', {'member': 'Ann'})
            self.assertEqual(refused.exception.status, 403)
        self.assertEqual([widget['pinned'] for widget in self.phone('GET', BASE + '/widgets')['widgets']], [True, True])
        self.assertEqual(self.on(BEN), ['sessions', 'top-priority'], 'The order of Ann is not the order of Ben.')
        self.assertEqual(self.phone('POST', BASE + '/widgets', {'add': 'sessions'})['added'], 'sessions')
        self.assertEqual(self.on(), ['top-priority', 'sessions'], 'An add of a session that is there changes nothing.')
        self.assertEqual(json.loads(self.file().read_text()), {'added': [], 'order': ['top-priority'], 'asked': []})
        # A file of before the rule names a session of the company as removed: it is read as not removed.
        self.keep(removed=['sessions', 'top-priority'], order=['top-priority'])
        self.assertEqual(self.on(), ['top-priority', 'sessions'])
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

    def test_a_member_adds_a_session_that_is_on_the_bento_of_a_member_while_looking_at_it(self):
        self.keep(BEN, added=[asked(member=BEN)])
        add = {'add': 'ask:' + ONE}
        self.refused(409, 'POST', BASE + '/widgets', add)
        self.phone('POST', BASE + '/view-as', {'member': BEN})
        self.assertEqual(self.phone('POST', BASE + '/widgets', add)['added'], 'ask:' + ONE)
        self.assertEqual(self.phone('POST', BASE + '/widgets', add)['added'], 'ask:' + ONE, 'A second add changes nothing.')
        mine = [widget for widget in self.phone('GET', BASE + '/widgets')['widgets'] if widget['kind'] == 'asked']
        self.assertEqual([(widget['id'], widget['by'], widget['open'], widget['title']) for widget in mine],
                         [('ask:' + ONE, {'member': BEN, 'name': 'Ben'}, {'kind': 'none'}, 'A question')])
        self.assertNotIn('line', mine[0])
        # The company knows both bentos, and who asked.
        prefs = {person['name']: person['bento'] for person in self.phone('GET', BASE + '/prefs')['members']}
        self.assertEqual(prefs['Ann']['added'], prefs['Ben']['added'])
        self.assertEqual(prefs['Ann']['added'][0]['by'], BEN)
        # Ben removes it: Ann still has it. A session that no bento has is added by nobody.
        self.phone('DELETE', BASE + '/widgets/ask:' + ONE, member=BEN)
        self.assertEqual((self.on(BEN), self.on()[-1]), (['sessions', 'top-priority'], 'ask:' + ONE))
        self.phone('DELETE', BASE + '/widgets/ask:' + ONE)
        self.refused(404, 'POST', BASE + '/widgets', add)

    def test_the_operator_arranges_a_bento_and_asks_nothing(self):
        tool = self.service.team_request
        self.keep(BEN, added=[asked(member=BEN)])
        self.assertEqual(tool('POST', BASE + '/widgets', {'member': 'Ann', 'add': 'ask:' + ONE})['added'],
                         'ask:' + ONE)
        self.assertEqual(tool('PUT', BASE + '/widgets', {'member': 'Ann', 'order': ['ask:' + ONE]})['order'], ['ask:' + ONE])
        self.assertEqual(self.on()[0], 'ask:' + ONE)
        self.assertEqual(tool('DELETE', BASE + '/widgets/ask:' + ONE, {'member': ANN})['removed'], 'ask:' + ONE)
        for body in ({'member': 'Ann', 'text': 'As Ann?'}, {'add': 'sessions'}, {'member': 'Ann'}):
            with self.assertRaises(ServiceError) as refused:
                tool('POST', BASE + '/widgets', body)
            self.assertEqual(refused.exception.status, 400, body)

    def test_the_company_turns_the_own_bentos_off_and_the_files_stay(self):
        self.keep(order=['top-priority'], asked=[ONE])
        self.assertEqual(self.on(), ['top-priority', 'sessions'])
        self.service.team_request('PUT', BASE + '/settings', {'features': {'own_bento': False}})
        self.assertEqual(self.on(), ['sessions', 'top-priority'])
        self.assertEqual(self.service.bento_rules(ROOM, ANN, ONE, 'Ann', '/agents/juno'), '')
        for call in (('POST', BASE + '/widgets', {'text': 'One more?'}), ('POST', BASE + '/widgets', {'add': 'sessions'}),
                     ('PUT', BASE + '/widgets', {'order': []}), ('DELETE', BASE + '/widgets/ask:' + ONE)):
            self.refused(403, *call)
        self.assertEqual(json.loads(self.file().read_text())['order'], ['top-priority'])

    def test_a_link_in_the_folder_of_a_member_reads_as_the_starting_set(self):
        elsewhere = Path(self.root) / 'elsewhere'
        elsewhere.mkdir()
        (elsewhere / bento.FILE).write_text(json.dumps({'order': ['top-priority']}))
        self.file().parent.parent.mkdir(parents=True, exist_ok=True)
        os.symlink(elsewhere, self.file().parent)
        self.assertEqual(self.on(), ['sessions', 'top-priority'])


if __name__ == '__main__':
    unittest.main()

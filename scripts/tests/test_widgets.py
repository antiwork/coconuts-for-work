"""What a widget shows (backend/coconut/widgets.py), and the top priority that the Mac reads for it
(backend/coconut/team_phone_github.py)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import team_phone_github, widgets  # noqa: E402
from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402

ROOM, MAC, ANN, BEN = 'a' * 64, 'b' * 64, '1' * 64, '2' * 64
BASE = f'/v1/team/rooms/{ROOM}'
PNG = b'\x89PNG\r\n\x1a\n' + b'picture'
BOARD = {'accent': 'green', 'tiles': [
    {'kind': 'hero', 'label': 'Sales · 30 days', 'value': '$38.2K', 'tone': 'good', 'wash': True,
     'delta': {'text': '+4.1%', 'up': True, 'label': 'vs the 30 days before'},
     'series': [[f'2026-11-{day:02d}', 1000 + day] for day in range(1, 41)]},
    {'kind': 'stat', 'label': 'Orders', 'value': '412', 'note': 'Yesterday: 14', 'bars': [{'l': 'Mon', 'v': 3}, {'l': 'Tue', 'v': 5}]},
    {'kind': 'list', 'label': 'Waiting', 'rows': [{'title': f'Row {number} ' + 'x' * 100, 'detail': '2 days', 'late': number == 0}
                                                  for number in range(6)], 'empty': {'title': 'Nothing waits'}}]}


def page(data) -> str:
    return '<main></main>\n<script type="application/json" id="display-state">' + json.dumps(data) + '</script>\n'


class Display(unittest.TestCase):
    def test_a_board_gives_its_tiles_cut_to_what_a_widget_shows(self):
        got = widgets.display_of(page(BOARD))
        self.assertEqual(got['accent'], 'green')
        hero, stat, rows = got['tiles']
        self.assertEqual((hero['id'], hero['kind'], hero['label'], hero['value'], hero['tone']),
                         ('1', 'hero', 'Sales · 30 days', '$38.2K', 'good'))
        self.assertEqual(hero['delta'], {'text': '+4.1%', 'up': True, 'rise': True, 'label': 'vs the 30 days before'})
        self.assertEqual((len(hero['bars']), hero['bars'][-1]), (widgets.BARS, 1040), 'The newest 30 values of the line.')
        self.assertNotIn('wash', hero)
        self.assertEqual((stat['bars'], stat['note']), ([3, 5], 'Yesterday: 14'))
        self.assertEqual((rows['count'], len(rows['rows']), rows['rows'][0]['urgent'], rows['empty']),
                         (6, widgets.ROWS, True, 'Nothing waits'))
        self.assertLessEqual(len(rows['rows'][0]['title']), widgets.TEXT)
        self.assertTrue(rows['rows'][0]['title'].endswith('…'))

    def test_the_display_of_a_session_follows_its_order_its_edits_and_what_it_hides(self):
        session = {'tiles': {'a': {'kind': 'stat', 'label': 'A', 'value': '1', 'note': 'old'},
                             'b': {'kind': 'stat', 'label': 'B', 'value': '2'},
                             'c': {'kind': 'stat', 'label': 'C', 'value': '3'}},
                   'order': ['c', 'a', 'b', 'gone'], 'edits': {'a': {'label': 'Orders', 'note': None}}, 'hide': {'b': True}}
        tiles = widgets.display_of(page(session))['tiles']
        self.assertEqual([(tile['id'], tile['label']) for tile in tiles], [('c', 'C'), ('a', 'Orders')])
        self.assertNotIn('note', tiles[1])
        # A plain dashboard has its tiles by key, in the order of the keys.
        plain = widgets.display_of(page({'tiles': {'2-b': {'label': 'B', 'value': '2'}, '1-a': {'label': 'A', 'value': '1'}}}))
        self.assertEqual([tile['id'] for tile in plain['tiles']], ['1-a', '2-b'])

    def test_a_page_with_no_display_has_none(self):
        for content in ('# Hiring\n\nTwo open roles.', '<p>Any HTML</p>', page('no object'), page({'tiles': 3}),
                        '<script type="application/json" id="display-state">{not json</script>', None):
            self.assertIsNone(widgets.display_of(content), content)


def timeless(answer: dict) -> dict:
    """An answer without the time of the service, which each read has anew."""
    at = answer['as_of']
    return {**answer, 'as_of': '', 'widgets': [{**widget, 'as_of': '' if widget['as_of'] == at else widget['as_of']}
                                              for widget in answer['widgets']]}


class Routes(unittest.TestCase):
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
            self.service.db.execute('''INSERT INTO devices (id, name, token_hash, created_at, member)
                VALUES ('phone-ann', 'Phone', 'hash', '', ?)''', (ANN,))

    def phone(self, method, path, data=None, member=ANN, room=ROOM):
        return self.service.phone_request(method, path, data or {}, (room, member))

    def show(self, content='<p>Any HTML</p>'):
        """Stand in for the Library: the company shows the member one page, with the key `sales`."""
        view = {'id': f't-{ROOM}-{"e" * 32}', 'key': 'sales', 'title': 'Sales', 'format': 'html', 'version': 1,
                'updated_at': '2026-12-16T10:00:00Z', 'pinned': False, 'bot_id': 'agent'}
        self.service._phone_find = lambda space, member, value: (view, content) if value in ('sales', view['id']) else None
        self.service._phone_library = lambda space, member: {'documents': [view], 'team_bots': [{'id': 'agent', 'name': 'Juno'}]}

    def test_a_member_reads_what_the_own_widgets_show_and_a_tool_reads_it_for_a_member(self):
        self.show(page(BOARD))
        got = self.phone('GET', BASE + '/widgets')
        self.assertEqual((got['room'], got['name'], got['member'], got['member_name']), (ROOM, 'Acme', ANN, 'Ann'))
        self.assertEqual(got['sessions'], {'working': 0, 'waiting': 0, 'items': []})
        self.assertEqual(got['top_priority'], {'state': 'signed_out', 'as_of': None})
        self.assertEqual([(display['key'], display['title'], display['agent'], len(display['tiles']))
                          for display in got['displays']], [('sales', 'Sales', 'Juno', 3)])
        self.assertEqual(got['sizes']['small'], {'width': 170, 'height': 170})
        # One list, in the order of the layout of the member, each widget with what a tap opens.
        self.assertEqual([(widget['id'], widget['kind'], widget['size'], widget['open']['kind'])
                          for widget in got['widgets']],
                         [('sessions', 'sessions', 'medium', 'chats'), ('top-priority', 'top_priority', 'medium', 'issues'),
                          ('page:sales', 'display', 'medium', 'chat')])
        self.assertEqual((got['widgets'][2]['picture'], got['widgets'][2]['open']['chat'], got['layout']['id']),
                         (False, 'agent', 'default'))
        self.assertTrue(got['as_of'].endswith('Z'))
        for wanted in (ANN, 'Ann', ' Ann '):
            tool = self.service.team_request('GET', BASE + '/widgets', {'member': wanted})
            self.assertEqual(timeless(tool), timeless(got))
        for wanted in (None, 'Nobody', ''):
            with self.assertRaises(ServiceError) as refused:
                self.service.team_request('GET', BASE + '/widgets', {'member': wanted} if wanted is not None else {})
            self.assertEqual(refused.exception.status, 409)

    def test_a_widget_only_reads_and_only_in_the_own_company(self):
        # No write takes a member: a phone writes only the own list of its member (test_bento.py).
        for method, path, status in (('POST', '/widgets', 400), ('PUT', '/widgets', 400), ('DELETE', '/widgets', 400),
                                     ('POST', '/widgets/picture', 405)):
            with self.assertRaises(ServiceError) as refused:
                self.phone(method, BASE + path, {'member': BEN})
            self.assertEqual(refused.exception.status, status, (method, path))
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', f'/v1/team/rooms/{"c" * 64}/widgets')
        self.assertEqual(refused.exception.status, 403)
        self.assertEqual(self.phone('GET', BASE + '/widgets', {'member': ANN})['member'], ANN)

    def test_a_look_into_the_widgets_of_another_member_is_a_view_of_that_member(self):
        """Decision 5: a member looks into what another member has, the look is one line of the log, and it opens no
        chat that the viewer is not in."""
        self.show()
        for path, data in (('/widgets', {'member': BEN}), ('/widgets/picture', {'member': BEN, 'page': 'sales'}),
                           ('/widgets', {'member': 'f' * 32})):
            with self.assertRaises(ServiceError) as refused:
                self.phone('GET', BASE + path, data)
            self.assertEqual(refused.exception.status, 409, path)
        self.phone('POST', BASE + '/view-as', {'member': BEN})
        self.assertEqual([(view['viewer_name'], view['member_name']) for view in self.service._view_lines(ROOM)], [('Ann', 'Ben')])
        got = self.phone('GET', BASE + '/widgets', {'member': BEN})
        self.assertEqual((got['member'], got['member_name'], got['viewer']), (BEN, 'Ben', ANN))
        self.assertEqual([widget['id'] for widget in got['widgets']], ['sessions', 'top-priority', 'page:sales'])
        self.assertTrue(got['widgets'][2]['picture'])
        self.service.widget_draw = lambda *asked: PNG
        self.assertEqual(self.phone('GET', BASE + '/widgets/picture', {'member': BEN, 'page': 'sales'}).content, PNG)
        # The view of Ben by Ann opens nothing for Ben of Ann.
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets', {'member': ANN}, member=BEN)
        self.assertEqual(refused.exception.status, 409)

    def test_a_page_is_drawn_once_for_each_size_and_appearance_and_kept(self):
        self.show()
        drawn = []

        def draw(html, width, height, scale, dark):
            drawn.append((width, height, scale, dark))
            self.assertIn('Any HTML', html)
            return PNG
        self.service.widget_draw = draw
        first = self.phone('GET', BASE + '/widgets/picture', {'page': 'sales', 'size': 'small', 'appearance': 'dark'})
        self.assertEqual((first.content, first.name, first.type), (PNG, 'sales.png', 'image/png'))
        again = self.phone('GET', BASE + '/widgets/picture', {'page': 'sales', 'size': 'small', 'appearance': 'dark'})
        self.assertEqual((again.content, drawn), (PNG, [(170, 170, 2, True)]), 'The second read draws nothing.')
        self.service.team_request('GET', BASE + '/widgets/picture', {'member': 'Ann', 'page': 'sales', 'scale': '3'})
        self.assertEqual(drawn[-1], (364, 170, 3, False), 'A medium picture in light is the default.')
        folder = Path(self.root) / widgets.FOLDER
        self.assertEqual(sorted(oct(path.stat().st_mode & 0o777) for path in folder.glob('*.png')), ['0o600', '0o600'])
        # A new version of the page is a new picture.
        self.show('<p>Any HTML, changed</p>')
        self.phone('GET', BASE + '/widgets/picture', {'page': 'sales', 'size': 'small', 'appearance': 'dark'})
        self.assertEqual(len(drawn), 3)

    def test_a_picture_that_cannot_be_asked_or_drawn_says_why(self):
        self.show()
        for data, status in (({'page': 'sales', 'size': 'huge'}, 400), ({'page': 'sales', 'appearance': 'sepia'}, 400),
                             ({'page': 'sales', 'scale': '9'}, 400), ({}, 400), ({'page': 'no-such-page'}, 404)):
            with self.assertRaises(ServiceError) as refused:
                self.phone('GET', BASE + '/widgets/picture', data)
            self.assertEqual(refused.exception.status, status, data)
        # A service that does not run from Coconut.app has no tool that draws, and says so.
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets/picture', {'page': 'sales'})
        self.assertEqual((refused.exception.status, str(refused.exception)), (503, widgets.NO_DRAWING))
        # What is no PNG is no picture, and nothing of it is kept.
        self.service.widget_draw = lambda *arguments: b'<html>'
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets/picture', {'page': 'sales'})
        self.assertEqual(refused.exception.status, 503)
        self.assertEqual(list((Path(self.root) / widgets.FOLDER).glob('*.png')), [])

    def test_the_kept_pictures_have_a_bound(self):
        self.show()
        self.service.widget_draw = lambda *arguments: PNG
        self.addCleanup(setattr, widgets, 'PICTURES', widgets.PICTURES)
        widgets.PICTURES = 2
        for size in widgets.SIZES:
            for appearance in widgets.APPEARANCES:
                self.phone('GET', BASE + '/widgets/picture', {'page': 'sales', 'size': size, 'appearance': appearance})
        self.assertEqual(len(list((Path(self.root) / widgets.FOLDER).glob('*.png'))), 2)

    def test_the_mac_reads_the_top_priority_with_the_inbox_and_the_widget_shows_it(self):
        asked = []
        inbox = [{'id': 'acme/shop#7', 'repo': 'acme/shop', 'number': 7, 'title': 'Review the refund flow'}]
        top = [{'id': 'acme/shop#390', 'repo': 'acme/shop', 'number': 390, 'title': 'Checkout fails for some cards'}]

        def search(token, ask, most=100):
            asked.append(ask)
            if 'top priority' in ask:
                if isinstance(top, Exception):
                    raise top
                return top, False
            return (inbox, False) if 'assignee' in ask else ([], False)
        self.addCleanup(setattr, team_phone_github, 'search', team_phone_github.search)
        team_phone_github.search = search
        self.assertEqual(self.service.github_top(ANN)['state'], 'signed_out')
        self.service._github_write('phone-ann', {'token': 'x' * 40, 'login': 'ann', 'seen': None, 'pending': {}})
        self.assertEqual(self.service.github_top(ANN), {'state': 'unread', 'as_of': None})
        self.service._github_watch('phone-ann')
        self.assertEqual(asked[-1], 'is:open is:issue label:"top priority" archived:false user:acme')
        got = self.phone('GET', BASE + '/widgets')['top_priority']
        self.assertEqual({key: got[key] for key in ('state', 'repository', 'number', 'title', 'url', 'key')},
                         {'state': 'ok', 'repository': 'acme/shop', 'number': 390, 'title': 'Checkout fails for some cards',
                          'url': 'https://github.com/acme/shop/issues/390', 'key': 'acme--shop--390'})
        self.assertTrue(got['as_of'].endswith('Z'))
        self.assertEqual(self.phone('GET', BASE + '/widgets', member=BEN)['top_priority']['state'], 'signed_out',
                         'The top priority is read as one person, and shown to that person.')
        # A search that fails keeps the last one, with its time.
        top = OSError('no network')
        self.service._github_watch('phone-ann')
        self.assertEqual(self.service.github_top(ANN), got)
        # No such issue is said as none, and an empty inbox has no owner to search.
        top = []
        self.service._github_watch('phone-ann')
        self.assertEqual(self.service.github_top(ANN)['state'], 'none')
        inbox, count = [], len(asked)
        self.service._github_watch('phone-ann')
        self.assertEqual((self.service.github_top(ANN)['state'], len(asked) - count), ('none', 2),
                         'With no owner the Mac asks GitHub only for the inbox.')
        # The token stays in the file of the phone and is in no answer.
        self.assertNotIn('x' * 40, json.dumps(self.phone('GET', BASE + '/widgets')))


if __name__ == '__main__':
    unittest.main()

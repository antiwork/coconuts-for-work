"""What a widget shows (backend/coconut/widgets.py), and the top priority that the Mac reads for it
(backend/coconut/team_phone_github.py)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import bento, team_phone_github, widgets  # noqa: E402
from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402

ROOM, MAC, ANN, BEN = 'a' * 64, 'b' * 64, '1' * 64, '2' * 64
BASE = f'/v1/team/rooms/{ROOM}'
PNG = b'\x89PNG\r\n\x1a\n' + b'picture'
DISPLAY = {'accent': 'green', 'tiles': [
    {'kind': 'hero', 'label': 'Sales · 30 days', 'value': '$38.2K', 'tone': 'good', 'wash': True,
     'delta': {'text': '+4.1%', 'up': True, 'label': 'vs the 30 days before'},
     'series': [[f'2026-11-{day:02d}', 1000 + day] for day in range(1, 41)]},
    {'kind': 'stat', 'label': 'Orders', 'value': '412', 'note': 'Yesterday: 14', 'bars': [{'l': 'Mon', 'v': 3}, {'l': 'Tue', 'v': 5}]},
    {'kind': 'list', 'label': 'Waiting', 'rows': [{'title': f'Row {number} ' + 'x' * 100, 'detail': '2 days', 'late': number == 0}
                                                  for number in range(6)], 'empty': {'title': 'Nothing waits'}}]}


class Display(unittest.TestCase):
    def test_a_display_gives_its_tiles_cut_to_what_a_widget_shows(self):
        got = widgets.display_of(DISPLAY)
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

    def test_tiles_from_a_widget_can_be_used_for_its_next_display(self):
        first = widgets.display_of(DISPLAY)
        again = widgets.display_of(first)
        self.assertEqual(again['tiles'][0]['bars'], first['tiles'][0]['bars'])
        self.assertEqual(again['tiles'][2]['empty'], 'Nothing waits')

    def test_no_tiles_means_no_structured_display(self):
        for content in (None, '<p>Any HTML</p>', {'tiles': 3}, {'tiles': []}, {'tiles': [None]}, {'tiles': [{}]}):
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
            bento.start_sessions(self.service.db, ROOM)
            for member, name in ((ANN, 'Ann'), (BEN, 'Ben')):
                self.service.db.execute("INSERT INTO team_phones (room, member, name, created_at) VALUES (?, ?, ?, '')",
                                        (ROOM, member, name))
            self.service.db.execute('''INSERT INTO devices (id, name, token_hash, created_at, member)
                VALUES ('phone-ann', 'Phone', 'hash', '', ?)''', (ANN,))

    def phone(self, method, path, data=None, member=ANN, room=ROOM):
        return self.service.phone_request(method, path, data or {}, (room, member))

    def show(self, content='<p>Any HTML</p>'):
        display = widgets.display_of(content) or {'html': content}
        with self.service.transaction():
            self.service.db.execute('UPDATE sessions SET title=?, display=? WHERE company=? AND id=?',
                                    ('Sales', json.dumps(display), ROOM, 'finance'))

    def test_the_bento_shows_no_spend(self):
        """The owner, 2026-12-17: cost leaves the app, and an agent reads the usage through MCP (`spend`). A bento that
        kept the old spend widget in its order shows it no longer."""
        with self.service.transaction():
            self.service._keep_bento(ROOM, ANN, ['spend', *bento.FIXED])
        got = self.phone('GET', BASE + '/widgets', {'tz': '0'})
        self.assertNotIn('spend', got)
        self.assertEqual([widget['id'] for widget in got['widgets']], list(bento.FIXED))
        self.assertNotIn('spend', bento.FIXED)

    def test_a_member_reads_what_the_own_widgets_show_and_a_tool_reads_it_for_a_member(self):
        self.show(DISPLAY)
        got = self.phone('GET', BASE + '/widgets')
        self.assertEqual((got['room'], got['name'], got['member'], got['member_name']), (ROOM, 'Acme', ANN, 'Ann'))
        self.assertEqual(got['sessions'], {'working': 0, 'waiting': 0, 'items': []})
        self.assertEqual(got['top_priority'], {'state': 'signed_out', 'as_of': None})
        self.assertEqual(got['sizes']['small'], {'width': 170, 'height': 170})
        self.assertEqual([w['id'] for w in got['widgets']], list(bento.FIXED))
        finance = got['widgets'][2]
        self.assertEqual((finance['title'], finance['size'], finance['picture'], len(finance['display']['tiles'])),
                         ('Sales', 'medium', False, 3))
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
        """Decision 5: a member looks into what another member has, with no start, and the look is one line of the
        log."""
        self.show()
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets', {'member': 'f' * 32})
        self.assertEqual(refused.exception.status, 404)
        self.phone('GET', BASE + '/widgets', {'member': BEN})
        self.assertEqual([(view['viewer_name'], view['member_name']) for view in self.service._view_lines(ROOM)], [('Ann', 'Ben')])
        got = self.phone('GET', BASE + '/widgets', {'member': BEN})
        self.assertEqual((got['member'], got['member_name'], got['viewer']), (BEN, 'Ben', ANN))
        self.assertEqual([widget['id'] for widget in got['widgets']], list(bento.FIXED))
        self.assertTrue(got['widgets'][2]['picture'])
        self.service.widget_draw = lambda *asked: PNG
        self.assertEqual(self.phone('GET', BASE + '/widgets/picture', {'member': BEN, 'session': 'finance'}).content, PNG)
        # Ben looks at Ann too, and the log has both lines.
        self.assertEqual(self.phone('GET', BASE + '/widgets', {'member': ANN}, member=BEN)['viewer'], BEN)
        self.assertEqual(len(self.service._view_lines(ROOM)), 2)

    def test_a_display_is_drawn_once_for_each_size_and_appearance_and_kept(self):
        self.show()
        drawn = []

        def draw(html, width, height, scale, dark):
            drawn.append((width, height, scale, dark))
            self.assertIn('Any HTML', html)
            return PNG
        self.service.widget_draw = draw
        first = self.phone('GET', BASE + '/widgets/picture', {'session': 'finance', 'size': 'small', 'appearance': 'dark'})
        self.assertEqual((first.content, first.name, first.type), (PNG, 'finance.png', 'image/png'))
        again = self.phone('GET', BASE + '/widgets/picture', {'session': 'finance', 'size': 'small', 'appearance': 'dark'})
        self.assertEqual((again.content, drawn), (PNG, [(170, 170, 2, True)]), 'The second read draws nothing.')
        self.service.team_request('GET', BASE + '/widgets/picture', {'member': 'Ann', 'session': 'finance', 'scale': '3'})
        self.assertEqual(drawn[-1], (364, 170, 3, False), 'A medium picture in light is the default.')
        folder = Path(self.root) / widgets.FOLDER
        self.assertEqual(sorted(oct(path.stat().st_mode & 0o777) for path in folder.glob('*.png')), ['0o600', '0o600'])
        # A new version of the display is a new picture.
        self.show('<p>Any HTML, changed</p>')
        self.phone('GET', BASE + '/widgets/picture', {'session': 'finance', 'size': 'small', 'appearance': 'dark'})
        self.assertEqual(len(drawn), 3)

    def test_a_picture_that_cannot_be_asked_or_drawn_says_why(self):
        self.show()
        for data, status in (({'session': 'finance', 'size': 'huge'}, 400), ({'session': 'finance', 'appearance': 'sepia'}, 400),
                             ({'session': 'finance', 'scale': '9'}, 400), ({}, 400), ({'session': 'missing'}, 404)):
            with self.assertRaises(ServiceError) as refused:
                self.phone('GET', BASE + '/widgets/picture', data)
            self.assertEqual(refused.exception.status, status, data)
        # A service that does not run from the coconuts command has no tool that draws, and says so.
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets/picture', {'session': 'finance'})
        self.assertEqual((refused.exception.status, str(refused.exception)), (503, widgets.NO_DRAWING))
        # What is no PNG is no picture, and nothing of it is kept.
        self.service.widget_draw = lambda *arguments: b'<html>'
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets/picture', {'session': 'finance'})
        self.assertEqual(refused.exception.status, 503)
        self.assertEqual(list((Path(self.root) / widgets.FOLDER).glob('*.png')), [])

    def test_the_kept_pictures_have_a_bound(self):
        self.show()
        self.service.widget_draw = lambda *arguments: PNG
        self.addCleanup(setattr, widgets, 'PICTURES', widgets.PICTURES)
        widgets.PICTURES = 2
        for size in widgets.SIZES:
            for appearance in widgets.APPEARANCES:
                self.phone('GET', BASE + '/widgets/picture', {'session': 'finance', 'size': size, 'appearance': appearance})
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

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
                         (6, min(6, widgets.ROWS), True, 'Nothing waits'))
        self.assertLessEqual(len(rows['rows'][0]['title']), widgets.TEXT)
        self.assertTrue(rows['rows'][0]['title'].endswith('…'))

    def test_a_row_keeps_a_note_and_an_https_address_and_a_list_keeps_25_rows(self):
        """A person opens the widget to see what each row is, with its last comment, and taps a row to go there."""
        row = {'title': 'Checkout fails', 'detail': 'shop #18', 'note': 'x' * 400, 'url': 'https://github.com/acme/shop/issues/18'}
        bad = ['http://github.com/acme/shop/issues/1', 'javascript:alert(1)', 'https://', 'https://a b', 'https://user@evil.example/x',
               'https://github.com/' + 'a' * 600, 7, None]
        tiles = {'tiles': [{'kind': 'list', 'label': 'Open', 'rows': [row] + [dict(row, url=url) for url in bad] + [row] * 40}]}
        rows = widgets.display_of(tiles)['tiles'][0]
        self.assertEqual((rows['count'], len(rows['rows'])), (49, widgets.ROWS))
        self.assertEqual(widgets.ROWS, 25)
        first = rows['rows'][0]
        self.assertEqual((first['url'], len(first['note']), first['note'][-1]), (row['url'], widgets.NOTE, '…'))
        for kept in rows['rows'][1:1 + len(bad)]:
            self.assertNotIn('url', kept)
        self.assertEqual(widgets.display_of({'tiles': [{'kind': 'list', 'label': 'Open', 'rows': [{'title': 'Plain'}]}]})['tiles'][0]['rows'],
                         [{'title': 'Plain', 'detail': '', 'urgent': False}])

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

    def test_the_spend_of_the_agents_is_a_widget_of_each_member(self):
        """Money is in view (VISION.md, 6): what the agents spent today and in the last 7 days, as tiles."""
        import time
        with self.service.transaction():
            db = self.service.db
            db.execute('INSERT INTO bots (id, data) VALUES (?, ?)',
                       ('agent1', json.dumps({'id': 'agent1', 'name': 'Juno', 'home': self.root + '/home'})))
            db.execute('INSERT INTO team_shares (room, bot, entry) VALUES (?, ?, ?)', (ROOM, 'agent1', 'c' * 64))
            db.execute("INSERT INTO team_names (room, entry, member, kind, name) VALUES (?, ?, ?, 'bot', 'Juno')",
                       (ROOM, 'c' * 64, MAC))
            self.service._create_session(ROOM, BEN, 'refunds', 'Refunds of the week')
            at = time.time() - 2 * 86400
            for turn, session, cost in (('one', f'session:{ROOM}:refunds', 1234.5), ('two', f'session:{ROOM}:sales', 0.004),
                                     ('three', 'agent1:work:helper-1', None)):
                db.execute('INSERT INTO turn_usage (turn_id, bot_id, chat_id, harness, model, provider, input_tokens, '
                           'output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, cost_usd, started_at, '
                           "ended_at, starter) VALUES (?, ?, ?, 'test', 'none', '', 10, 5, 0, 0, 0, ?, ?, ?, ?)",
                           (turn, 'agent1', session, cost, at, at + 9, ANN))
        self.show()
        got = self.phone('GET', BASE + '/widgets', {'tz': '0'})
        widget = next(widget for widget in got['widgets'] if widget['id'] == 'spend')
        self.assertEqual((widget['kind'], widget['title'], widget['pinned'], widget['state']),
                         ('spend', 'AI spend', True, 'ready'))
        self.assertEqual(got['spend']['week'], {'cost_usd': 1234.504, 'turns': 3, 'no_price_turns': 1, 'change': None})
        self.assertEqual(got['spend']['today'], {'cost_usd': 0.0, 'turns': 0, 'no_price_turns': 0, 'change': None})
        today, week, sessions = widget['display']['tiles']
        self.assertEqual((today['kind'], today['label'], today['value'], today['note'], len(today['bars']), max(today['bars'])),
                         ('hero', 'AI spend today', '$0', '0 turns', 7, 1234.504))
        self.assertNotIn('delta', today)
        self.assertEqual((week['label'], week['value'], week['note']), ('Last 7 days', '$1,235', '3 turns, 1 with no price'))
        # Nothing is private inside a company: the session of Ben has its title on the widget of Ann.
        self.assertEqual([(row['title'], row['detail']) for row in sessions['rows']],
                         [('Refunds of the week', '$1,235 · 1 turn'), ('Juno with Ann', '<$0.01 · 1 turn'),
                          ('Juno: work outside a session', 'no price · 1 turn')])
        # Each member has the same sums, the operator reads them for a member, and a company can turn the spend off.
        self.assertEqual(self.phone('GET', BASE + '/widgets', {'tz': '0'}, BEN)['spend'], got['spend'])
        self.assertEqual(self.service.team_request('GET', BASE + '/widgets', {'member': 'Ann', 'tz': '0'})['spend'], got['spend'])
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', BASE + '/widgets', {'tz': 'no'})
        self.assertEqual(refused.exception.status, 400)
        self.service.team_request('PUT', BASE + '/settings', {'features': {'ai_spend': False}})
        off = self.phone('GET', BASE + '/widgets')
        self.assertEqual((off['spend'], [widget['id'] for widget in off['widgets']]), (None, ['sessions', 'top-priority', 'finance', 'product', 'support', 'marketing']))

    def test_prices_are_unknown_or_partial_even_with_no_token_counts(self):
        total = dict(cost_usd=0, turns=1, no_price_turns=1, change=None)
        part = dict(cost_usd=0.02, turns=2, no_price_turns=1, estimated_usd=0.02, change=None)
        session = dict(part, kind='session', title='Sales')
        today, week, rows = widgets.spend_tiles(dict(total=total), dict(total=part, buckets=[], sessions=[session]))
        self.assertEqual(today['value'], 'no price')
        self.assertEqual((week['value'], week['note']), ('≈$0.02', '2 turns, 1 with no price'))
        self.assertEqual(rows['rows'][0]['detail'], '≈$0.02 · 2 turns, 1 with no price')

    def test_the_tiles_of_the_spend_say_the_change_and_which_way_is_good(self):
        total = {'cost_usd': 12.0, 'turns': 1, 'no_price_turns': 0, 'change': 50}
        less = dict(total, change=-20)
        tiles = widgets.spend_tiles({'total': total}, {'total': less, 'buckets': [{'cost_usd': 1.0}, {'cost_usd': 12.0}], 'sessions': []})
        self.assertEqual(tiles[0]['delta'], {'text': '50%', 'up': False, 'rise': True, 'label': 'vs yesterday at this hour'})
        self.assertEqual(tiles[1]['delta'], {'text': '20%', 'up': True, 'rise': False, 'label': 'vs the 7 days before'})
        self.assertEqual((tiles[0]['note'], tiles[0]['bars'], tiles[2]['count'], tiles[2]['empty']), ('1 turn', [1.0, 12.0], 0, 'No turn yet'))
        self.assertEqual([widgets.money(cost) for cost in (0, 0.004, 0.005, 9.5, 999.99, 1000, 12345.6)],
                         ['$0', '<$0.01', '$0.01', '$9.50', '$999.99', '$1,000', '$12,346'])
        self.assertEqual(widgets.money(1234.5), '$1,235')

    def test_a_member_reads_what_the_own_widgets_show_and_a_tool_reads_it_for_a_member(self):
        self.show(DISPLAY)
        got = self.phone('GET', BASE + '/widgets')
        self.assertEqual((got['room'], got['name'], got['member'], got['member_name']), (ROOM, 'Acme', ANN, 'Ann'))
        self.assertEqual(got['sessions'], {'working': 0, 'waiting': 0, 'items': []})
        self.assertEqual(got['top_priority'], {'state': 'signed_out', 'as_of': None})
        self.assertEqual(got['sizes']['small'], {'width': 170, 'height': 170})
        self.assertEqual([w['id'] for w in got['widgets']], list(bento.FIXED))
        finance = got['widgets'][3]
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
        self.assertTrue(got['widgets'][3]['picture'])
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

    def test_two_frames_can_draw_together_and_two_phones_share_one_drawing(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier

        self.show()
        both = Barrier(2, timeout=4)
        drawn = []

        def draw(_, w, h, *rest):
            drawn.append((w, h))
            both.wait()
            return PNG

        self.service.widget_draw = draw
        with ThreadPoolExecutor(max_workers=3) as pool:
            frames = [pool.submit(self.phone, 'GET', '/v1/sessions/finance/picture', {'size': size})
                      for size in ['small', 'small', 'large']]
            self.assertEqual([f.result().content for f in frames], [PNG] * 3)
        self.assertCountEqual(drawn, [(170, 170), (364, 382)])

    def test_a_picture_follows_the_members_size_unless_the_phone_gives_a_frame(self):
        self.show()
        drawn = []
        self.service.widget_draw = lambda _, w, h, *rest: drawn.append((w, h)) or PNG
        self.phone('PUT', '/v1/bento/finance', {'size': 'small'})
        self.phone('GET', '/v1/sessions/finance/picture')
        self.phone('GET', '/v1/sessions/finance/picture', {'size': 'large'})
        self.phone('GET', '/v1/sessions/finance/picture', member=BEN)
        self.assertEqual(drawn, [(170, 170), (364, 382), (364, 170)])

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

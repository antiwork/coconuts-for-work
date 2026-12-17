"""The settings of a space (backend/coconut/space_settings.py)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402
from coconut.space_settings import COSTS_OFF, DEFAULTS, resolved  # noqa: E402

ROOM, MAC, ANN, BEN = 'a' * 64, 'b' * 64, '1' * 64, '2' * 64
BASE = f'/v1/team/rooms/{ROOM}'


class Resolved(unittest.TestCase):
    def test_no_file_is_the_defaults(self):
        self.assertEqual(resolved(None), DEFAULTS)
        self.assertEqual(DEFAULTS, {'features': {'ai_spend': True, 'group_chats': True, 'chat_costs': True, 'release_log': True}})

    def test_a_file_changes_only_its_valid_fields(self):
        got = resolved({'features': {'ai_spend': False, 'chat_costs': 'no', 'more': True}, 'theme': 'red',
                        'tabs': [{'id': 'finance', 'shown': False}]})
        self.assertEqual(got, {'features': {'ai_spend': False, 'group_chats': True, 'chat_costs': True, 'release_log': True}})
        self.assertEqual(resolved({'features': []}), DEFAULTS)

    def test_the_projects_of_a_file_of_before_do_nothing(self):
        self.assertEqual(resolved({'projects': [{'id': 'store', 'name': 'Store', 'repo': 'acme/store'}]}), DEFAULTS)
        self.assertNotIn('projects', DEFAULTS)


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
        self.file = Path(self.root) / 'spaces' / ROOM / 'settings.json'

    def tool(self, method, data=None):
        return self.service.team_request(method, BASE + '/settings', data or {})

    def phone(self, method, path, data=None):
        return self.service.phone_request(method, BASE + path, data or {}, (ROOM, ANN))

    def test_a_space_without_a_file_has_the_defaults_and_no_read_writes_one(self):
        got = self.tool('GET')
        self.assertEqual((got['settings'], got['defaults']), (DEFAULTS, DEFAULTS))
        self.assertEqual(self.phone('GET', '/settings')['settings'], got['settings'])
        self.assertFalse(self.file.exists())

    def test_a_change_is_in_the_file_and_each_phone_reads_it(self):
        got = self.tool('PUT', {'features': {'chat_costs': False}})
        self.assertEqual(got['settings']['features'], {'ai_spend': True, 'group_chats': True, 'chat_costs': False, 'release_log': True})
        self.assertEqual(json.loads(self.file.read_text()), {'features': got['settings']['features']})
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.phone('GET', '/settings')['settings'], got['settings'])
        # A second change keeps what it does not name.
        self.tool('PUT', {'features': {'group_chats': False}})
        self.assertEqual(self.tool('GET')['settings']['features'],
                         {'ai_spend': True, 'group_chats': False, 'chat_costs': False, 'release_log': True})
        # A refused change writes nothing.
        before = self.file.read_text()
        with self.assertRaises(ServiceError):
            self.tool('PUT', {'features': {'ai_spend': False, 'projects': True}})
        self.assertEqual(self.file.read_text(), before)
        self.assertEqual(self.tool('DELETE')['settings']['features'], DEFAULTS['features'])
        self.assertFalse(self.file.exists())

    def test_a_company_has_no_projects_any_more(self):
        with self.assertRaises(ServiceError) as refused:
            self.tool('PUT', {'projects': [{'id': 'store', 'name': 'Store'}]})
        self.assertEqual(refused.exception.status, 400)
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text(json.dumps({'projects': [{'id': 'store', 'name': 'Store'}]}))
        self.assertNotIn('projects', self.tool('GET')['settings'])
        self.tool('PUT', {'features': {'ai_spend': False}})
        self.assertNotIn('projects', json.loads(self.file.read_text()))

    def test_a_phone_reads_and_never_writes(self):
        for method in ('PUT', 'DELETE', 'POST'):
            with self.assertRaises(ServiceError) as refused:
                self.phone(method, '/settings', {'features': {'ai_spend': False}})
            self.assertGreaterEqual(refused.exception.status, 400, method)
        self.assertFalse(self.file.exists())
        with self.assertRaises(ServiceError):
            self.service.phone_request('GET', f'/v1/team/rooms/{"c" * 64}/settings', {}, (ROOM, ANN))

    def test_a_mac_of_before_refuses_the_route_in_the_way_that_the_app_reads_as_the_defaults(self):
        # A service without this route sends a phone its refusal for a route that it does not know: 503 with the code
        # `team_only`. The app (exact/app.ts, loadSpaceSettings) takes that, and a 404, as each switch on.
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', '/a-route-of-a-later-version')
        self.assertEqual((refused.exception.status, refused.exception.details.get('code')), (503, 'team_only'))

    def test_a_file_that_does_not_read_is_the_defaults_with_a_reason(self):
        self.file.parent.mkdir(parents=True)
        self.file.write_text('[1, 2')
        got = self.tool('GET')
        self.assertEqual(got['settings']['features'], DEFAULTS['features'])
        self.assertIn('settings.json', got['error'])
        self.file.write_text('{"features": {"ai_spend": false}}')
        self.assertNotIn('error', self.tool('GET'))
        self.assertFalse(self.tool('GET')['settings']['features']['ai_spend'])

    def test_an_unknown_space_is_not_found(self):
        for space in ('c' * 64, '..', 'x'):
            with self.assertRaises(ServiceError) as refused:
                self.service.team_request('GET', f'/v1/team/rooms/{space}/settings', {})
            self.assertEqual(refused.exception.status, 404, space)

    def test_the_spend_off_answers_a_phone_as_a_mac_without_the_route(self):
        self.assertIn('total', self.phone('GET', '/spend'))
        self.tool('PUT', {'features': {'ai_spend': False}})
        with self.assertRaises(ServiceError) as refused:
            self.phone('GET', '/spend')
        self.assertEqual(refused.exception.status, 404)
        # The tool of the Mac still reads the spend.
        self.assertIn('total', self.service.spend_report())

    def test_chat_costs_off_answers_a_phone_as_a_mac_without_the_usage_route(self):
        self.tool('PUT', {'features': {'chat_costs': False}})
        for path in (f'/directs/{"d" * 64}/usage',):
            with self.assertRaises(ServiceError) as refused:
                self.phone('GET', path)
            self.assertEqual((refused.exception.status, str(refused.exception)), (404, COSTS_OFF), path)

    def test_release_log_is_a_switch_that_only_the_agent_reads(self):
        self.assertTrue(self.tool('GET')['settings']['features']['release_log'])
        got = self.tool('PUT', {'features': {'release_log': False}})
        self.assertFalse(got['settings']['features']['release_log'])
        self.assertFalse(self.phone('GET', '/settings')['settings']['features']['release_log'])

    def test_a_change_tells_the_phones_of_the_space(self):
        with self.service._phones_changes:
            before = self.service._phones_cursor(ROOM, ANN)
        self.tool('GET')
        with self.service._phones_changes:
            self.assertEqual(self.service._phones_cursor(ROOM, ANN), before)
        self.tool('PUT', {'features': {'group_chats': False}})
        with self.service._phones_changes:
            self.assertGreater(self.service._phones_cursor(ROOM, ANN), before)


if __name__ == '__main__':
    unittest.main()

"""The GitHub repositories of a space: a new chat of a phone starts in one of the owner of the space or in none, and its
agent works in a checkout of it (backend/coconut/org_repos.py, space_settings.py, team_phones.py, team_turns.py)."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import org_repos, repo_checkouts  # noqa: E402
from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402
from coconut.team_phones import NO_REPO  # noqa: E402

ROOM, MAC, SHARE = 'a' * 64, 'b' * 64, 'c' * 32
ANN = '1' * 64
AGENT = f't-{ROOM}-{SHARE}'
ROOMS = f'/v1/team/rooms/{ROOM}'
DIRECT = f'{ROOMS}/directs/{AGENT}'
LISTED = [{'repo': 'acme/shop', 'private': True}, {'repo': 'acme/site', 'private': False}]


class SpaceRepos(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        (Path(self.root) / 'team-phones').write_text('')
        self.service = Service(self.root, phones=True)
        self.addCleanup(self.service.close)
        self.home = Path(self.root) / 'home'
        db = self.service.db
        with self.service.transaction():
            db.execute('''INSERT INTO team_rooms (room, relay, name, member, admin, state, epoch, profile, created_at)
                VALUES (?, '', 'Acme', ?, ?, 'active', 0, '{}', '2026-12-10T00:00:00Z')''', (ROOM, MAC, MAC))
            db.execute("INSERT INTO team_phones (room, member, name, created_at) VALUES (?, ?, 'Ann', '')", (ROOM, ANN))
            db.execute('INSERT INTO bots (id, data) VALUES (?, ?)',
                       ('agent1', json.dumps({'id': 'agent1', 'name': 'Juno', 'chat': True, 'home': str(self.home)})))
            db.execute('INSERT INTO team_shares (room, bot, entry) VALUES (?, ?, ?)', (ROOM, 'agent1', SHARE))
            db.execute("INSERT INTO team_names (room, entry, member, kind, name) VALUES (?, ?, ?, 'bot', 'Juno')",
                       (ROOM, SHARE, MAC))
        self.service._push_later = lambda delay, *item: None
        # The company works in acme/site (coconuts github use), so its owner is acme.
        self.home.mkdir(parents=True, exist_ok=True)
        (self.home / 'github.json').write_text(json.dumps({'repository': 'acme/site'}))
        read = mock.patch.object(org_repos, '_read', return_value=LISTED)
        self.read = read.start()
        self.addCleanup(read.stop)
        self.addCleanup(org_repos._lists.clear)
        # acme/shop clones from a bare repository of the scratch folder, never from GitHub.
        github = Path(self.root) / 'github'
        identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
        work = Path(self.root) / 'work'
        subprocess.run(['git', 'init', '-q', '--bare', '-b', 'main', str(github / 'acme' / 'shop.git')], check=True)
        subprocess.run(['git', 'init', '-q', '-b', 'main', str(work)], check=True)
        (work / 'README.md').write_text('Shop\n')
        for words in (['add', 'README.md'], ['commit', '-q', '-m', 'Shop'],
                      ['push', '-q', str(github / 'acme' / 'shop.git'), 'main']):
            subprocess.run(['git', '-C', str(work), *identity, *words], check=True)
        patch = mock.patch.dict(os.environ, {'COCONUT_GIT_BASE': f'{github}/'})
        patch.start()
        self.addCleanup(patch.stop)
        self.addCleanup(repo_checkouts._folders.clear)

    def send(self, data, repeat=''):
        return self.service.phone_request('POST', f'{DIRECT}/messages', data, (ROOM, ANN), repeat)

    def threads(self):
        return {t['id']: t for t in self.service.phone_request('GET', f'{DIRECT}/threads', {}, (ROOM, ANN))['threads']}

    def rules(self, thread):
        turn = self.service._team_take(ROOM, 'agent1', f'direct:{ANN}:{thread}')
        self.assertEqual(turn['thread'], thread)
        return turn['team']['rules']

    def test_the_phone_and_the_tool_list_the_repositories_of_the_owner(self):
        want = {'room': ROOM, 'owner': 'acme', 'repos': LISTED, 'error': None}
        self.assertEqual(self.service.phone_request('GET', f'{ROOMS}/repos', {}, (ROOM, ANN)), want)
        self.assertEqual(self.service.team_request('GET', f'{ROOMS}/repos', {}), want)
        self.read.assert_called_once_with('acme')  # The second read is the kept list.

    def test_a_space_with_no_repository_lists_what_the_sign_in_of_the_mac_reaches(self):
        (self.home / 'github.json').unlink()
        self.assertEqual(self.service.phone_request('GET', f'{ROOMS}/repos', {}, (ROOM, ANN)),
                         {'room': ROOM, 'owner': None, 'repos': LISTED, 'error': None})
        self.read.assert_called_once_with(None)
        self.send({'text': 'A.', 'thread': 'new', 'repo': 'acme/shop'})
        self.assertEqual([t.get('repo') for t in self.threads().values()], ['acme/shop'])

    def test_a_mac_with_no_sign_in_and_no_repository_lists_none(self):
        (self.home / 'github.json').unlink()
        self.read.side_effect = org_repos.NoSignIn()
        self.assertEqual(self.service.phone_request('GET', f'{ROOMS}/repos', {}, (ROOM, ANN)),
                         {'room': ROOM, 'owner': None, 'repos': [], 'error': org_repos.NO_OWNER})
        with self.assertRaises(ServiceError) as refused:
            self.send({'text': 'A.', 'thread': 'new', 'repo': 'acme/shop'})
        self.assertEqual((refused.exception.status, str(refused.exception)), (400, NO_REPO))

    def test_a_new_chat_starts_in_a_repository_and_its_agent_gets_the_checkout(self):
        thread = self.send({'text': 'Plan the sale.', 'thread': 'new', 'repo': 'acme/shop'})['thread']
        self.assertEqual(self.threads()[thread]['repo'], 'acme/shop')
        rules = self.rules(thread)
        folder = self.home / 'repos' / 'acme' / 'shop'
        self.assertIn(f'This chat is in the GitHub repository acme/shop of the company: its issues', rules)
        self.assertIn(f'Its folder is {folder}', rules)
        # The folder was empty, so it is a checkout of the repository now (repo_checkouts.py).
        self.assertIn('The folder is a checkout of acme/shop', rules)
        self.assertEqual((folder / 'README.md').read_text(), 'Shop\n')

    def test_a_new_chat_in_no_repository_has_none(self):
        thread = self.send({'text': 'Hello.', 'thread': 'new'})['thread']
        self.assertNotIn('repo', self.threads()[thread])
        self.assertNotIn('GitHub repository', self.rules(thread))

    def test_a_repository_of_another_owner_a_bad_name_or_an_old_chat_is_refused(self):
        main = self.send({'text': 'First.', 'thread': 'main'})
        for data in ({'text': 'A.', 'thread': 'new', 'repo': 'other/shop'},
                     {'text': 'B.', 'thread': 'new', 'repo': 'shop'},
                     {'text': 'C.', 'thread': 'main', 'repo': 'acme/shop'},
                     {'text': 'D.', 'repo': 'acme/shop'},
                     {'text': 'E.', 'thread': 'new', 'repo': ['acme/shop']}):
            with self.assertRaises(ServiceError) as refused:
                self.send(data)
            self.assertEqual((refused.exception.status, str(refused.exception)), (400, NO_REPO))
        self.assertEqual(list(self.threads()), [main['thread']])

    def test_a_repeat_of_the_send_starts_one_chat(self):
        first = self.send({'text': 'Ship it.', 'thread': 'new', 'repo': 'acme/site'}, repeat='5b1f3c9e-6a2d-4c1b-9e7a-0d2f1b3c4a5e')
        again = self.send({'text': 'Ship it.', 'thread': 'new', 'repo': 'acme/site'}, repeat='5b1f3c9e-6a2d-4c1b-9e7a-0d2f1b3c4a5e')
        self.assertEqual(first['thread'], again['thread'])
        self.assertEqual([t.get('repo') for t in self.threads().values()], ['acme/site'])

    def test_a_chat_whose_repository_the_mac_reaches_no_more_is_in_none(self):
        thread = self.send({'text': 'Plan the sale.', 'thread': 'new', 'repo': 'acme/shop'})['thread']
        (self.home / 'github.json').write_text(json.dumps({'repository': 'other/site'}))
        self.read.return_value = [{'repo': 'other/site', 'private': False}]
        self.service.space_repos(ROOM)
        self.assertNotIn('GitHub repository', self.rules(thread))


if __name__ == '__main__':
    unittest.main()

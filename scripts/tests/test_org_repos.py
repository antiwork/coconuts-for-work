"""The list of the GitHub repositories of a company for the select of a new chat (backend/coconut/org_repos.py)."""
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import org_repos  # noqa: E402


def item(name, pushed, private=False, archived=False):
    return {'full_name': name, 'pushed_at': pushed, 'private': private, 'archived': archived}


class OrgRepos(unittest.TestCase):
    def setUp(self):
        self.addCleanup(org_repos._lists.clear)
        token = mock.patch.object(org_repos, '_token', return_value='t')
        token.start()
        self.addCleanup(token.stop)
        self.urls = []

    def answer(self, pages):
        def get(url, token):
            self.urls.append(url)
            for start, value in pages.items():
                if start in url:
                    if isinstance(value, Exception):
                        raise value
                    return value
            raise AssertionError(url)
        return mock.patch.object(org_repos, '_get', side_effect=get)

    def test_a_signed_in_mac_lists_each_repository_that_it_reaches_with_or_without_an_owner(self):
        pages = {'/user/repos': [item('acme/old', '2026-01-01T00:00:00Z'), item('ann/blog', '2026-12-12T00:00:00Z'),
                                 item('other/gone', '2026-12-01T00:00:00Z', archived=True),
                                 item('other/shop', '2026-12-10T00:00:00Z', private=True)]}
        want = [{'repo': 'ann/blog', 'private': False}, {'repo': 'other/shop', 'private': True},
                {'repo': 'acme/old', 'private': False}]
        with self.answer(pages):
            self.assertEqual(org_repos.listed(None), {'owner': None, 'error': None, 'repos': want})
            self.assertEqual(org_repos.listed('acme'), {'owner': 'acme', 'error': None, 'repos': want})
            self.assertTrue(org_repos.allowed('Other/Shop', None))
            self.assertTrue(org_repos.allowed('acme/new', 'acme'))  # of the owner of the company, as before
            for repo in ('other/gone', 'none/such', 'shop', ['ann/blog'], None):
                self.assertFalse(org_repos.allowed(repo, None), repo)
        self.assertEqual(len(self.urls), 2)  # one read for each owner: `allowed` reads the kept list

    def test_an_organization_lists_its_repositories_newest_first_without_the_archived(self):
        org_repos._token.return_value = None
        with self.answer({'/orgs/acme/': [item('acme/old', '2026-01-01T00:00:00Z'),
                                          item('acme/gone', '2026-12-01T00:00:00Z', archived=True),
                                          item('acme/shop', '2026-12-10T00:00:00Z', private=True)]}):
            self.assertEqual(org_repos.listed('acme'), {'owner': 'acme', 'error': None, 'repos': [
                {'repo': 'acme/shop', 'private': True}, {'repo': 'acme/old', 'private': False}]})

    def test_a_person_answers_the_users_route(self):
        org_repos._token.return_value = None
        gone = HTTPError('u', 404, 'Not Found', {}, io.BytesIO(b''))
        with self.answer({'/orgs/ann/': gone, '/users/ann/': [item('ann/blog', None)]}):
            self.assertEqual(org_repos.listed('ann')['repos'], [{'repo': 'ann/blog', 'private': False}])
        self.assertEqual(len(self.urls), 2)

    def test_the_list_is_kept_and_a_failed_read_keeps_the_last(self):
        org_repos._token.return_value = None
        with self.answer({'/orgs/acme/': [item('acme/shop', None)]}):
            org_repos.listed('acme')
            org_repos.listed('ACME')
        self.assertEqual(len(self.urls), 1)
        org_repos._lists['acme']['at'] -= org_repos.FRESH + 1
        with self.answer({'/orgs/acme/': HTTPError('u', 500, 'Server Error', {}, io.BytesIO(b''))}):
            seen = org_repos.listed('acme')
        self.assertEqual(seen['repos'], [{'repo': 'acme/shop', 'private': False}])
        self.assertIn('GitHub did not list the repositories of acme (500)', seen['error'])

    def test_no_owner_and_no_sign_in_lists_none(self):
        org_repos._token.return_value = None
        self.assertEqual(org_repos.listed(None), {'owner': None, 'repos': [], 'error': org_repos.NO_OWNER})

    def test_the_owner_is_the_owner_of_the_repository_of_the_company(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertIsNone(org_repos.owner_of(Path(folder)))
            (Path(folder) / 'github.json').write_text(json.dumps({'repository': 'Acme/site'}))
            self.assertEqual(org_repos.owner_of(Path(folder)), 'Acme')
            (Path(folder) / 'github.json').write_text('not json')
            self.assertIsNone(org_repos.owner_of(Path(folder)))

    def test_of_owner(self):
        self.assertTrue(org_repos.of_owner('acme/shop', 'Acme'))
        for repo in ('other/shop', 'shop', 'acme/..', ['acme/shop'], None, 'acme/shop/x'):
            self.assertFalse(org_repos.of_owner(repo, 'acme'), repo)
        self.assertFalse(org_repos.of_owner('acme/shop', None))


if __name__ == '__main__':
    unittest.main()

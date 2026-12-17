import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import org_repos  # noqa: E402


class OrgRepos(unittest.TestCase):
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

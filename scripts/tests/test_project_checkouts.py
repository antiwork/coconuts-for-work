"""The folder of a project that names its GitHub repository is a checkout of it (backend/coconut/project_checkouts.py)."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import project_checkouts  # noqa: E402

IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main']


def git(folder, *words):
    return subprocess.run(['git', '-C', str(folder), *IDENTITY, *words], capture_output=True, text=True,
                          check=True).stdout.strip()


class Checkouts(unittest.TestCase):
    def setUp(self):
        self.root = Path(os.path.realpath(tempfile.mkdtemp()))
        self.base = self.root / 'github'
        patch = mock.patch.dict(os.environ, {'COCONUT_GIT_BASE': f'{self.base}/'})
        patch.start()
        self.addCleanup(patch.stop)
        fresh = mock.patch.object(project_checkouts, 'FRESH', 0)
        fresh.start()
        self.addCleanup(fresh.stop)
        self.addCleanup(project_checkouts._folders.clear)
        # acme/shop on "GitHub", with one commit pushed from a work clone.
        (self.base / 'acme').mkdir(parents=True)
        subprocess.run(['git', *IDENTITY, 'init', '--bare', '-q', str(self.base / 'acme' / 'shop.git')], check=True)
        self.work = self.root / 'work'
        subprocess.run(['git', *IDENTITY, 'init', '-q', str(self.work)], check=True)
        self.push('README.md', 'Shop\n')
        git(self.base / 'acme' / 'shop.git', 'symbolic-ref', 'HEAD', 'refs/heads/main')
        self.folder = self.root / 'projects' / 'shop'
        self.folder.mkdir(parents=True)

    def push(self, name, text):
        (self.work / name).write_text(text)
        git(self.work, 'add', name)
        git(self.work, 'commit', '-q', '-m', name)
        git(self.work, 'push', '-q', str(self.base / 'acme' / 'shop.git'), 'HEAD:main')

    def refresh(self, repo='acme/shop'):
        return project_checkouts.refresh(self.folder, repo, wait=60)

    def test_an_empty_folder_becomes_a_checkout_and_follows_the_default_branch(self):
        (self.folder / '.DS_Store').write_text('')
        self.assertEqual(self.refresh(), {'state': 'ready', 'error': None})
        self.assertEqual((self.folder / 'README.md').read_text(), 'Shop\n')
        self.assertEqual(git(self.folder, 'status', '--porcelain'), '?? .DS_Store')
        self.push('price.txt', '5\n')
        self.assertEqual(self.refresh()['state'], 'ready')
        self.assertEqual((self.folder / 'price.txt').read_text(), '5\n')

    def test_work_of_the_agent_stays_and_the_branch_only_fetches(self):
        self.refresh()
        (self.folder / 'README.md').write_text('Mine\n')
        self.push('price.txt', '5\n')
        self.assertEqual(self.refresh()['state'], 'ready')
        self.assertEqual((self.folder / 'README.md').read_text(), 'Mine\n')
        self.assertFalse((self.folder / 'price.txt').exists())
        self.assertEqual(git(self.folder, 'rev-parse', 'origin/main'), git(self.work, 'rev-parse', 'HEAD'))
        git(self.folder, 'checkout', '-q', '--', 'README.md')
        git(self.folder, 'checkout', '-q', '-b', 'fix')
        self.push('tax.txt', '1\n')
        self.refresh()
        self.assertEqual(git(self.folder, 'rev-parse', '--abbrev-ref', 'HEAD'), 'fix')
        self.assertFalse((self.folder / 'tax.txt').exists())

    def test_a_folder_with_files_of_its_own_or_another_repository_stays_as_it_is(self):
        (self.folder / 'notes.md').write_text('Plan\n')
        self.assertEqual(self.refresh()['state'], 'other')
        self.assertEqual(sorted(p.name for p in self.folder.iterdir()), ['notes.md'])
        (self.folder / 'notes.md').unlink()
        self.refresh()
        self.assertEqual(self.refresh('acme/site')['state'], 'other')
        self.assertTrue((self.folder / 'README.md').exists())

    def test_a_repository_that_the_mac_cannot_read_fails_with_what_git_said(self):
        got = self.refresh('acme/none')
        self.assertEqual(got['state'], 'failed')
        self.assertTrue(got['error'])
        self.assertEqual(list(self.folder.iterdir()), [])


if __name__ == '__main__':
    unittest.main()

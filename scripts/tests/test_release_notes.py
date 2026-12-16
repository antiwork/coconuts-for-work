"""The "What to Test" text of a TestFlight build: scripts/release_notes.py, and its write in scripts/appstore.py.
App Store Connect is a fake.

    python3 -m unittest discover -s scripts/tests
"""
from pathlib import Path
import contextlib
import io
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ['COCONUTS_COMPANY'] = str(Path(__file__).resolve().parents[2] / 'company.example.json')
import appstore  # noqa: E402
import release_notes  # noqa: E402


class NotesTest(unittest.TestCase):
    def test_the_titles_become_points_without_the_number_of_the_pull_request(self):
        text = release_notes.notes(['Show the cost of a chat (#12)', 'Open a link in the browser.'], '2026.1.2', '7')
        self.assertTrue(text.startswith('Coconuts 2026.1.2 (7)\n'))
        self.assertIn('• Show the cost of a chat.\n', text)
        self.assertIn('• Open a link in the browser.\n', text)
        self.assertNotIn('#12', text)
        self.assertIn('Share Beta Feedback', text)

    def test_a_title_that_comes_twice_is_one_point(self):
        text = release_notes.notes(['Fix the title (#3)', 'Fix the title (#4)'])
        self.assertEqual(text.count('• Fix the title.'), 1)

    def test_a_build_with_no_change_of_the_app_says_so(self):
        text = release_notes.notes([], '2026.1.2', '7')
        self.assertIn('Nothing that a person sees changed', text)
        self.assertNotIn('•', text)

    def test_a_build_with_no_known_build_before_it_says_so(self):
        text = release_notes.notes([], known=False)
        self.assertIn('first build with notes', text)

    def test_a_long_list_stops_and_says_how_many_more(self):
        text = release_notes.notes([f'Change number {index}' for index in range(45)])
        self.assertEqual(text.count('• '), release_notes.MOST)
        self.assertIn('And 15 more changes.', text)

    def test_the_text_never_passes_the_limit_of_testflight(self):
        text = release_notes.notes([f'{index} ' + 'long words of a title ' * 12 for index in range(40)])
        self.assertLessEqual(len(text), release_notes.LIMIT)
        self.assertIn('more changes.', text)
        self.assertIn('Share Beta Feedback', text)

    def test_only_the_commits_that_changed_the_app_are_in_the_list(self):
        with tempfile.TemporaryDirectory() as folder:
            def git(*arguments):
                subprocess.run(['git', '-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@example.com',
                                '-c', 'commit.gpgsign=false', *arguments], check=True, capture_output=True)
            git('init', '-q')
            for name, title in (('exact/a', 'The build before'), ('exact/b', 'Change the app (#2)'),
                                ('docs/c', 'Change a doc (#3)'), ('exact/d', 'Change the app again (#4)')):
                path = Path(folder, name)
                path.parent.mkdir(exist_ok=True)
                path.write_text(title)
                git('add', '-A')
                git('commit', '-q', '-m', title)
            before = subprocess.run(['git', '-C', folder, 'rev-parse', 'HEAD~3'], capture_output=True,
                                    text=True).stdout.strip()
            here = os.getcwd()
            os.chdir(folder)
            try:
                found = release_notes.titles(before, 'HEAD', ['exact'])
            finally:
                os.chdir(here)
        self.assertEqual(found, ['Change the app again (#4)', 'Change the app (#2)'])
        self.assertEqual(release_notes.titles(None, 'HEAD', ['exact']), [])


class FakeApi:
    """App Store Connect with one processed build and the texts that it has."""

    def __init__(self, texts):
        self.texts = texts
        self.calls = []

    def call(self, method, path, body=None, quiet=False):
        self.calls.append((method, path, body))
        if method == 'GET' and path.startswith('/builds?'):
            return 200, {'data': [{'id': 'b1', 'attributes': {'version': '7', 'processingState': 'VALID'}}]}
        if method == 'POST' and path == '/betaBuildLocalizations':
            return 201, {'data': {'id': 'new'}}
        if method == 'PATCH':
            return 200, {}
        return 500, {}

    def all(self, path):
        self.calls.append(('GET', path, None))
        return self.texts

    def writes(self):
        return [call for call in self.calls if call[0] != 'GET']


class WhatToTestTest(unittest.TestCase):
    def write(self, api, text):
        with contextlib.redirect_stdout(io.StringIO()) as said:
            appstore.what_to_test(api, 7, text)
        return said.getvalue()

    def test_a_build_with_no_text_gets_one_in_english(self):
        api = FakeApi([])
        said = self.write(api, 'New things.\n')
        (method, path, body), = api.writes()
        self.assertEqual((method, path), ('POST', '/betaBuildLocalizations'))
        self.assertEqual(body['data']['attributes'], {'locale': 'en-US', 'whatsNew': 'New things.'})
        self.assertEqual(body['data']['relationships']['build']['data']['id'], 'b1')
        self.assertIn('build 7', said.lower())

    def test_each_language_that_the_build_has_gets_the_text(self):
        api = FakeApi([{'id': 'l1', 'attributes': {'locale': 'en-US', 'whatsNew': None}},
                       {'id': 'l2', 'attributes': {'locale': 'fr-FR', 'whatsNew': 'vieux'}}])
        self.write(api, 'New things.')
        self.assertEqual([(method, path) for method, path, _ in api.writes()],
                         [('PATCH', '/betaBuildLocalizations/l1'), ('PATCH', '/betaBuildLocalizations/l2')])
        self.assertTrue(all(body['data']['attributes'] == {'whatsNew': 'New things.'} for _, _, body in api.writes()))

    def test_the_same_text_writes_nothing(self):
        api = FakeApi([{'id': 'l1', 'attributes': {'locale': 'en-US', 'whatsNew': 'New things.'}}])
        self.write(api, 'New things.')
        self.assertEqual(api.writes(), [])

    def test_an_empty_text_and_a_text_past_the_limit_write_nothing(self):
        for text in ('  \n', 'x' * (appstore.WHAT_TO_TEST_LIMIT + 1)):
            api = FakeApi([])
            with self.assertRaises(SystemExit):
                self.write(api, text)
            self.assertEqual(api.calls, [])


if __name__ == '__main__':
    unittest.main()

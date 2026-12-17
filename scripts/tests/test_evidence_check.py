"""The check of the before and after pictures of a pull request.

    python3 -m unittest discover -s scripts/tests
"""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import evidence_check  # noqa: E402

PICTURES = ('| Light | ![before](https://github.com/user-attachments/assets/1b-2c) | '
            '![after](https://github.com/user-attachments/assets/3d-4e) |')


class EvidenceCheck(unittest.TestCase):
    def test_a_change_of_the_service_needs_no_picture(self):
        self.assertEqual(evidence_check.fault(['backend/coconut/service.py', 'docs/app.md'], ''), '')

    def test_a_test_or_a_note_beside_the_app_needs_no_picture(self):
        self.assertEqual(evidence_check.fault(['app/tests/core.test.ts', 'site/README.md'], ''), '')

    def test_a_change_of_a_screen_without_pictures_fails(self):
        self.assertIn('app/App.tsx', evidence_check.fault(['app/App.tsx'], 'It looks better now.'))

    def test_one_picture_is_not_before_and_after(self):
        body = '![after](https://github.com/user-attachments/assets/1b-2c)'
        self.assertNotEqual(evidence_check.fault(['site/index.html'], body), '')

    def test_two_pictures_pass(self):
        self.assertEqual(evidence_check.fault(['app/App.tsx', 'site/index.html'], PICTURES), '')

    def test_the_pictures_of_the_template_comment_do_not_count(self):
        body = '<!-- ![a](https://x.test/a.png) ![b](https://x.test/b.png) -->'
        self.assertNotEqual(evidence_check.fault(['app/App.tsx'], body), '')

    def test_the_line_for_no_visible_change_passes_only_with_a_reason(self):
        self.assertEqual(evidence_check.fault(
            ['app/App.tsx'], 'Before/After: nothing a person sees changes (the data module retries a request)'), '')
        self.assertNotEqual(evidence_check.fault(
            ['app/App.tsx'], 'Before/After: nothing a person sees changes (<why>)'), '')

    def test_two_pictures_in_an_artifact_pass(self):
        report = '[{"number": 1, "body": "## Before\\n![before](https://github.com/user-attachments/assets/1b-2c)\\n'\
                 '## After\\nhttps://github.com/user-attachments/assets/3d-4e"}]'
        self.assertEqual(evidence_check.fault(['app/App.tsx'], 'See the artifact.', report), '')

    def test_an_artifact_with_one_picture_or_an_answer_that_is_no_list_fails(self):
        one = '[{"number": 1, "body": "![after](https://github.com/user-attachments/assets/1b-2c)"}]'
        for answer in (one, '{"message": "Not Found"}', 'not json', '[]', '[null]'):
            self.assertNotEqual(evidence_check.fault(['app/App.tsx'], 'See the artifact.', answer), '')


if __name__ == '__main__':
    unittest.main()

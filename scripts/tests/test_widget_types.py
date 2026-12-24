"""Each widget type of the skill (skills/coconut/references/widget-types.md) takes the values that its guide gives."""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from coconut import widget_data  # noqa: E402

GUIDE = ROOT / 'skills/coconut/references/widget-types.md'
PAGES = GUIDE.with_suffix('')


class WidgetTypes(unittest.TestCase):
    def test_each_page_takes_the_values_of_its_guide(self):
        sections = GUIDE.read_text().split('\n### ')[1:]
        samples = {section.split('\n')[0].lower(): json.loads(re.search(r'```json\n(.*?)\n```', section, re.S)[1])
                   for section in sections}
        self.assertEqual(sorted(samples), sorted(page.stem for page in PAGES.glob('*.html')))
        for name, data in samples.items():
            with self.subTest(name):
                page = (PAGES / f'{name}.html').read_text()
                self.assertNotRegex(page, r'(?i)<script|https?://|url\(|@import')
                shown, _ = widget_data.fill(page, data)
                self.assertNotIn('{{', shown)


if __name__ == '__main__':
    unittest.main()

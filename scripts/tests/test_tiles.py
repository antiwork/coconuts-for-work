"""The tiles of the Mac service. app/tests/company.test.ts holds the hosted company to the same answers."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from coconut.service_base import ServiceError  # noqa: E402
from coconut.widget_data import fill  # noqa: E402
from coconut.widgets import display_of  # noqa: E402


class Tiles(unittest.TestCase):
    def test_the_mac_gives_the_shared_answers(self):
        for case in json.loads((ROOT / 'app/tests/tiles.json').read_text()):
            with self.subTest(case['name']):
                try:
                    got = fill(case['content'], case['data'])[0] if 'data' in case else case['content']
                    got = {'html': got} if isinstance(got, str) else display_of(got)
                except ServiceError:
                    got = None
                self.assertEqual(got, case['display'])


if __name__ == '__main__':
    unittest.main()

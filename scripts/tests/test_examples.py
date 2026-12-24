"""The examples of skills/coconut/references/examples: each is a widget that the service accepts, and the JSON that
its script prints fills that widget."""
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
from coconut.sessions import prepared  # noqa: E402
from coconut.widget_data import fill  # noqa: E402

FOLDER = ROOT / 'skills/coconut/references/examples'
BLOCK = re.compile(r'^## (\w[\w ]*)\n(?:.*?\n)?```(\w+)\n(.*?)\n```', re.M | re.S)


def parts(path):
    return {title: (kind, body) for title, kind, body in BLOCK.findall(path.read_text())}


class Examples(unittest.TestCase):
    def test_each_example_is_a_widget_that_its_script_can_fill(self):
        files = sorted(path for path in FOLDER.glob('*.md') if '## Widget' in path.read_text())
        self.assertGreaterEqual(len(files), 9)
        for path in files:
            with self.subTest(path.name):
                found = parts(path)
                self.assertEqual(set(found), {'Widget', 'Script', 'Prints'})
                widget, printed = json.loads(found['Widget'][1]), json.loads(found['Prints'][1])
                self.assertLessEqual(set(widget), {'title', 'content', 'data', 'data_minutes'})
                self.assertIn('template', prepared(widget), 'the display has no named value')
                self.assertEqual(set(printed), set(widget['data']))
                fill(widget['content'], printed)
                script = found['Script'][1]
                self.assertTrue('coconuts widget data "$key" --json -' in script or 'WEBHOOK' in script)
                for name in printed:
                    self.assertIn(name, script)

    def test_the_index_names_each_example(self):
        index = (FOLDER.parent / 'examples.md').read_text()
        for path in FOLDER.glob('*.md'):
            self.assertIn(f'examples/{path.name}', index)


if __name__ == '__main__':
    unittest.main()

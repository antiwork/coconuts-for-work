"""The spend of the Mac service. app/tests/company.test.ts holds the hosted company to the same answers."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))

from coconut.spend import spend  # noqa: E402
from coconut.usage import TOKEN_FIELDS, session_costs  # noqa: E402
from coconut.widgets import spend_tiles  # noqa: E402

SHARED = ROOT / 'app/tests/spend.json'


def answers(shared):
    """What the Mac service says of the shared runs."""
    people, titles, root = shared['people'], shared['titles'], tempfile.mkdtemp()

    def runs():
        blank = dict(dict.fromkeys(TOKEN_FIELDS, 0), harness='mcp', model='', provider='', cost_usd=None)
        return [dict({**blank, **run}, bot_id=run['starter']) for run in shared['runs']]

    def place(run):
        member = run['starter']
        base = dict(agent=member, agent_name=people[member])
        if run['chat_id'].startswith('work:'):
            return dict(base, key=run['chat_id'], kind='work')
        return dict(base, key=run['chat_id'], kind='session', member=member, member_name=people[member], title=titles.get(run['chat_id']))

    def report(name, offset):
        return spend(runs(), root, name, shared['now'], offset, place)
    day, week, month = report('day', 0), report('week', -480), report('month', 330)
    return dict(day=day, week=week, month=dict(month['total'], start=month['start']), tiles=spend_tiles(day, week),
                costs={key: session_costs([run for run in runs() if run['chat_id'] == key], root) for key in titles})


class SharedSpend(unittest.TestCase):
    def test_the_mac_gives_the_shared_answers(self):
        shared = json.loads(SHARED.read_text())
        self.assertEqual(json.loads(json.dumps(answers(shared))), shared['answers'])


if __name__ == '__main__':
    unittest.main()

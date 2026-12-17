import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut.service import Service
from coconut.spend import spend
from coconut.usage import TOKEN_FIELDS, priced, session_costs


def run(turn, started, ended, cost, model='claude-fable-5-2', **tokens):
    return dict({field: 0 for field in TOKEN_FIELDS}, turn_id=turn, model=model, provider='anthropic', cost_usd=cost,
                started_at=started, ended_at=ended, **tokens)


class Reports(unittest.TestCase):
    def test_measured_estimated_and_missing_prices_in_the_same_session(self):
        with tempfile.TemporaryDirectory() as root:
            service = Service(root)
            try:
                def record(ident, usage):
                    with service.transaction():
                        service.record_session_usage('agent', 'company', 'sales', ident, time.time(), 'member', usage)
                    return service.usage_summary(1)['total']

                total = record('one', {'cost_usd': 0.28})
                self.assertEqual((total['cost_usd'], total['cost']), (0.28, 'exact'))
                total = record('two', {'cost_usd': 0})
                self.assertEqual((total['turns'], total['cost']), (2, 'exact'))
                Path(root, 'prices.json').write_text(
                    '{"models": [{"model":"m","provider":"*","input":2,"output":10,"cache_read":0,"cache_write":0}]}')
                total = record('three', {'model': 'm', 'input_tokens': 10000})
                self.assertEqual((total['cost_usd'], total['cost']), (0.3, 'estimate'))
                total = record('four', {})
                self.assertEqual((total['cost_usd'], total['cost'], total['no_cost_turns']), (0.3, 'partial', 1))
                cost = service.session_cost('company', 'sales')
                self.assertEqual((cost['cost_usd'], cost['no_price_turns'], cost['turns']), (0.3, 1, 4))
            finally:
                service.close()


class SessionCosts(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def test_a_session_has_the_total_of_its_turns(self):
        costs = session_costs([run('b', 200, 260, 0.5, input_tokens=10, output_tokens=5),
                               run('a', 100, 130, 0.25, cache_read_tokens=1000)], self.root)
        self.assertEqual((costs['cost_usd'], costs['turns'], costs['tokens']), (0.75, 2, 1015))
        self.assertTrue(costs['cost_known'])
        self.assertFalse(costs['cost_estimated'])

    def test_a_failed_turn_still_counts_in_the_total(self):
        costs = session_costs([run('a', 100, 130, 0.25)], self.root)
        self.assertEqual(costs['cost_usd'], 0.25)

    def test_a_small_charge_does_not_round_to_free(self):
        costs = session_costs([run('a', 100, 130, 0.000002)], self.root)
        self.assertEqual(costs['cost_usd'], 0.000002)

    def test_a_turn_without_a_price_has_no_cost(self):
        costs = session_costs([run('a', 100, 130, None, model='no-such-model', input_tokens=7)], self.root)
        self.assertEqual(costs['no_price_turns'], 1)
        self.assertFalse(costs['cost_known'])
        self.assertEqual(costs['tokens'], 7)

    def split(self, row):
        report = spend([dict(row, bot_id='a', chat_id='session:a')], self.root, 'day', 300, 0,
                       lambda value: dict(key='a', kind='session', agent='a', agent_name='Juno'))
        return report['turns'][0]['split']

    def test_a_price_of_the_data_folder_makes_an_estimate(self):
        Path(self.root, 'prices.json').write_text(
            '{"models": [{"model": "m", "provider": "*", "input": 2, "output": 10, "cache_read": 0, "cache_write": 0}]}')
        row = run('a', 100, 130, None, model='m', input_tokens=1_000_000, output_tokens=100_000)
        costs = session_costs([row.copy()], self.root)
        self.assertEqual(costs['cost_usd'], 3.0)
        self.assertTrue(costs['cost_estimated'])
        split = self.split(row)
        self.assertEqual((split['input_tokens'], split['output_tokens']), (2.0, 1.0))

    def test_the_split_of_a_cost_that_the_client_gave_adds_up_to_it(self):
        split = self.split(run('a', 100, 130, 1.0, input_tokens=100_000, output_tokens=5_000))
        self.assertAlmostEqual(sum(split.values()), 1.0, places=3)
        self.assertEqual(split['input_tokens'], 0.8)

    def test_a_turn_that_names_no_model_takes_the_model_of_its_session(self):
        Path(self.root, 'prices.json').write_text(
            '{"models": [{"model": "m", "provider": "*", "input": 2, "output": 10, "cache_read": 0, "cache_write": 0}]}')
        first = dict(run('a', 100, 130, None, model='m', input_tokens=1_000_000), chat_id='c', harness='test')
        later = dict(run('b', 200, 230, None, model='', input_tokens=500_000), chat_id='c', harness='test', provider='')
        other = dict(run('x', 150, 160, None, model='', input_tokens=500_000), chat_id='d', harness='test', provider='')
        costs = session_costs([first, later], self.root)
        self.assertEqual([first['model'], later['model']], ['m', 'm'])
        self.assertEqual([first['cost_usd'], later['cost_usd']], [2.0, 1.0])
        self.assertTrue(costs['cost_estimated'])
        self.assertIsNone(priced([other], self.root)[0]['cost_usd'])

    def test_a_first_turn_without_a_model_takes_the_model_of_the_next_turn(self):
        Path(self.root, 'prices.json').write_text(
            '{"models": [{"model": "m", "provider": "*", "input": 2, "output": 10, "cache_read": 0, "cache_write": 0}]}')
        first = dict(run('a', 100, 130, None, model='', input_tokens=1_000_000), chat_id='c', harness='test', provider='')
        later = dict(run('b', 200, 230, None, model='m', input_tokens=500_000), chat_id='c', harness='test')
        self.assertEqual(priced([first, later], self.root)[0]['cost_usd'], 2.0)


if __name__ == '__main__':
    unittest.main()

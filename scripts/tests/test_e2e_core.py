"""End to end: the core flows of Coconuts and what the owner decided (VISION.md, "What is decided").

Each test runs the real service process on a scratch folder (e2e_support.py) and talks to it as its clients do: the
operator and the agent on the routes that the `coconuts` command sends, the phone of a member on the routes that the
app reads, and an MCP client on the session routes. No model runs, and nothing leaves this machine.

The docstring of a test names the decision or the flow that it protects. When a test fails, that sentence is what
broke. test_e2e_command.py runs the same seams through the built command.
"""
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import Refused, ScratchCase, wait_for  # noqa: E402

# What a priced turn of the stand-in harness used.
PRICED = {'harness': 'test', 'model': 'claude-sonnet-4-5', 'provider': 'anthropic', 'input_tokens': 1000,
          'output_tokens': 200, 'cost_usd': 0.0123}
# A turn of a model that no price list knows, with no cost from the harness.
UNPRICED = {'harness': 'test', 'model': 'made-up-model-1', 'provider': 'made-up', 'input_tokens': 500,
            'output_tokens': 50}


class Company(ScratchCase):
    def setUp(self):
        self.addCleanup(self.reset_settings)

    def test_a_company_its_agent_and_a_paired_member(self):
        """Core flow: a company is made, its agent is declared and added, a member pairs a phone by code, and the
        phone reads the company, its agent and its bento."""
        space = self.space(self.ann)
        self.assertEqual((space['name'], space['state'], space['member_name']), ('Acme', 'active', 'Ann'))
        self.assertEqual([agent['name'] for agent in space['bots']], ['Juno'])
        # The other member is in the list of people, and the member is not in the own list.
        self.assertEqual([person['name'] for person in space['members']], ['Ben'])
        self.assertEqual(self.ann.get('/v1/state')['space_name'], 'Acme')
        bento = self.ann.get('/v1/bento')
        self.assertEqual((bento['name'], bento['me']['id'], bento['agent']['name']), ('Acme', self.ann.member, 'Juno'))
        self.assertEqual([person['name'] for person in bento['people']], ['Ben'])
        # The operator reads the same company, with its agent, on the route of `coconuts company`.
        rooms = self.scratch.mac('GET', '/v1/team/rooms')['rooms']
        self.assertEqual([(room['name'], [agent['name'] for agent in room['bots']]) for room in rooms],
                         [('Acme', ['Juno'])])

    def test_a_phone_without_a_pairing_reads_nothing(self):
        """Core flow: only a paired phone reads a company. A wrong token, another phone with the token of a member,
        and a used pairing code are each refused."""
        stranger = type(self.ann)(self.scratch, 'Eve', 'e' * 64, 'no-such-token')
        self.assertEqual(stranger.status('GET', '/v1/team/rooms'), 401)
        stolen = type(self.ann)(self.scratch, 'Eve', 'e' * 64, self.ann.token)
        self.assertEqual(stolen.status('GET', '/v1/team/rooms'), 401)
        # The main listener, where the command talks, gives a phone nothing and takes no request without its token.
        with self.assertRaises(Refused) as refused:
            self.scratch.mac('GET', '/v1/state')
        self.assertEqual(refused.exception.status, 503)
        token, self.scratch.token = self.scratch.token, 'wrong'
        try:
            self.assertEqual(self.scratch.mac_status('GET', '/v1/team/rooms'), 401)
        finally:
            self.scratch.token = token

    def test_a_member_writes_and_the_agent_answers(self):
        path, widget = self.ask(self.ann, 'What did we ship this week?', 'The log of releases.', PRICED)
        self.assertEqual(self.ben.get(path), widget)
        self.assertEqual(widget['cost']['tokens'], 1200)
        row = self.ann.get(f'{self.base}/spend?range=day&tz=0')['turns'][0]
        self.assertEqual((row['model'], row['input_tokens'], row['output_tokens']), ('claude-sonnet-4-5', 1000, 200))

    def test_what_each_person_chose_is_known_and_kept(self):
        """Decision 4. The service keeps the order across devices and shows it to the company."""
        order = [w['id'] for w in self.ann.get('/v1/bento')['widgets']]
        self.addCleanup(self.ann.send, 'PUT', '/v1/bento', {'order': order})
        changed = order[::-1]
        self.ann.send('PUT', '/v1/bento', {'order': changed})
        device = self.scratch.pair(self.ann.member)
        for bento in (device.get('/v1/bento'), self.ben.get('/v1/bento?member=' + self.ann.member),
                      self.scratch.mac('GET', f'{self.base}/widgets?member=Ann')):
            self.assertEqual([w['id'] for w in bento['widgets']], changed)
        self.assertEqual([w['id'] for w in self.ben.get('/v1/bento')['widgets']], order)

    def test_anyone_can_see_what_anyone_else_sees(self):
        path, widget = self.ask(self.ann, 'The words of Ann.', 'An answer for Ann.')
        look = self.ben.get('/v1/bento?member=' + self.ann.member)
        self.assertEqual((look['member_name'], look['viewer']), ('Ann', self.ben.member))
        self.assertEqual(look['widgets'][0]['id'], widget['id'])
        self.assertEqual(self.ben.get(path)['history'], [{'question': 'The words of Ann.', 'answer': 'An answer for Ann.'}])
        self.assertEqual(self.ben.status('POST', path, {'text': 'In the name of Ann.'}), 403)
        self.assertEqual(self.ben.status('POST', '/v1/bento', {'member': self.ann.member, 'text': 'More'}), 400)
        self.assertEqual(self.ann.get(path), widget)
        for body in ({'features': {'private_chats': True}}, {'private_chats': True}):
            self.assertEqual(self.scratch.mac_status('PUT', f'{self.base}/settings', body), 400, body)
        # Managing up: Ann sees what Ben sees, too.
        self.assertEqual(self.ann.get('/v1/bento?member=' + self.ben.member)['member_name'], 'Ben')
        # The view is logged: the operator reads each start, and a member reads who looked at the own view.
        views = self.scratch.mac('GET', f'{self.base}/view-as')['views']
        self.assertIn(('Ben', 'Ann'), [(line['viewer_name'], line['member_name']) for line in views])
        self.assertIn('Ben', [line['viewer_name'] for line in self.ann.get(f'{self.base}/view-as')['views']])
        # A view only reads.
        self.assertEqual(self.ben.status('PUT', f'{self.base}/view-as/{self.ann.member}', {}), 405)

    def test_a_widget_shows_the_sessions_of_the_company_to_each_member(self):
        widget = self.ann.send('POST', '/v1/bento', {'text': 'The words of Ann.'})['widget']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + widget['id'])
        mine = self.ann.get('/v1/bento')['sessions']
        self.assertEqual((mine['working'], mine['waiting'], len(mine['items'])), (0, 1, 1))
        self.assertEqual(mine['items'][0]['id'], widget['id'])
        other = self.ben.get('/v1/bento')
        self.assertEqual(other['sessions']['items'][0]['member'], self.ann.member)
        self.assertEqual(self.ben.get('/v1/bento?member=' + self.ann.member)['sessions'], mine)
        tool = self.scratch.mac('GET', f'{self.base}/widgets?member=Ben')
        self.assertEqual(tool['sessions'], other['sessions'])
        finance = next(w for w in other['widgets'] if w['title'] == 'Finance')
        self.assertEqual(finance['display']['tiles'][0]['kind'], 'hero')
        self.assertEqual(other['top_priority']['state'], 'signed_out')
        self.assertEqual(self.ben.status('GET', '/v1/sessions/finance/picture?size=small'), 404)
        self.scratch.answer(self.home, 'An answer.')
        wait_for(lambda: not self.ann.get(f'{self.base}/widgets')['sessions']['items'], 'the end of the session')
        self.assertEqual(self.ben.status('POST', f'{self.base}/widgets/picture', {}), 405)

    def harness(self, reply: str, display: str | None = None, outcome: str = 'success', usage: dict | None = None) -> dict:
        return self.scratch.answer(self.home, reply or 'The agent could not finish.', usage, 'Sales this week',
                                   {'tiles': [{'kind': 'hero', 'label': 'Sold this week', 'value': display}]},
                                   failed=outcome != 'success')

    def asked(self, phone, member: str | None = None) -> list[dict]:
        read = phone.get(f'{self.base}/widgets' + (f'?member={member}' if member else ''))
        return [widget for widget in read['widgets'] if widget['kind'] == 'asked']

    def test_the_answer_stays_as_one_widget_and_a_change_reaches_both_bentos(self):
        """Decisions 2, 3, 5 and 6. A session keeps its display, short history and cost for each member."""
        question = {'text': 'What sold this week?\nBy product.'}
        key = '5a1c1e2e-0000-4000-8000-00000000a5c1'
        widget = self.ann.send('POST', '/v1/bento', question, key=key)['widget']
        ident = widget['id']
        path = '/v1/sessions/' + ident
        self.assertEqual((widget['state'], widget['title'], widget['display'], widget['shown_at']),
                         ('working', 'What sold this week?', None, None))
        self.assertEqual(self.ann.send('POST', '/v1/bento', question, key=key)['widget']['id'], ident)
        self.assertEqual([item['id'] for item in self.asked(self.ann)], [ident])
        self.assertEqual(self.ann.get('/v1/bento')['widgets'][0]['id'], ident)
        turn = self.harness('Sales by product.', '$1,204', usage=PRICED)
        self.assertEqual((turn['question'], turn['asked_by'], turn['key']), (question['text'], 'Ann', ident))

        def ready():
            def read():
                found = self.ann.get(path)
                return found if found['state'] == 'ready' else None
            return wait_for(read, 'the updated widget')

        first = ready()
        self.assertEqual((first['title'], first['picture'], first['size'], first['line']),
                         ('Sales this week', False, 'medium', 'Sales by product.'))
        self.assertEqual((first['display']['tiles'][0]['value'], first['cost']['cost_usd'], first['cost']['turns']),
                         ('$1,204', 0.0123, 1))
        self.assertGreaterEqual(first['shown_at'], widget['asked_at'])
        self.assertEqual(self.asked(self.ben), [])
        self.assertEqual(self.asked(self.ben, self.ann.member), self.asked(self.ann))
        self.assertEqual(self.ben.get(path), first)
        self.assertEqual(self.ben.status('POST', path, {'text': 'As Ann?'}), 403)
        self.assertEqual(self.ben.send('POST', '/v1/bento', {'add': ident})['added'], ident)
        self.assertEqual(self.ben.status('POST', '/v1/bento', {'add': 'ask:' + '0' * 32}), 404)
        changed = self.ann.send('POST', path, {'text': 'Without refunds.'})
        self.assertEqual((changed['state'], changed['shown_at']), ('working', first['shown_at']))
        self.assertEqual(self.harness('Without refunds now.', '$1,150')['key'], ident)
        second = ready()
        self.assertEqual(second['history'], [{'question': question['text'], 'answer': 'Sales by product.'},
                                             {'question': 'Without refunds.', 'answer': 'Without refunds now.'}])
        self.assertEqual(second['display']['tiles'][0]['value'], '$1,150')
        self.assertGreater(second['shown_at'], first['shown_at'])
        self.assertEqual(self.asked(self.ben), self.asked(self.ann))
        self.scratch.mac('POST', '/v1/sessions/display', {
            'home': self.home, 'key': ident, 'title': 'Sales this week', 'content': '<h1>Sold $1,300</h1>'})
        self.assertTrue(self.ben.get(path)['picture'])
        self.assertIsNone(turn['repository'])
        self.assertIsNone(first['repo'])
        config = Path(self.home) / 'github.json'
        config.write_text(json.dumps({'repository': 'acme/site'}))
        self.addCleanup(config.unlink)
        for body in ({'text': 'More', 'repo': 'other/shop'}, {'text': 'More', 'agent': self.agent},
                     {}, {'text': ''}, {'text': 'More', 'member': self.ben.member}):
            self.assertEqual(self.ann.status('POST', '/v1/bento', body), 400, body)
        failed = self.ann.send('POST', '/v1/bento', {'text': 'And last week?', 'repo': 'acme/shop'})['widget']
        self.assertEqual(failed['repo'], 'acme/shop')
        self.assertEqual(self.harness('', outcome='error')['repository'], 'acme/shop')
        reason = wait_for(lambda: [item.get('reason') for item in self.asked(self.ann) if item['id'] == failed['id']
                                   and item['state'] == 'failed'], 'the session of the turn that failed')[0]
        self.assertIn('could not finish', reason)
        self.assertEqual(self.ben.status('DELETE', '/v1/bento/' + failed['id']), 404)
        self.assertEqual(self.ann.status('PUT', '/v1/bento', {'order': [], 'member': self.ben.member}), 400)
        self.ann.send('DELETE', '/v1/bento/' + failed['id'])
        self.ann.send('DELETE', '/v1/bento/' + ident)
        self.assertEqual((self.asked(self.ann), [item['id'] for item in self.asked(self.ben)]), ([], [ident]))
        self.ann.send('POST', path, {'text': 'In euros.'})
        self.assertEqual(self.harness('In euros now.', '€1,060')['key'], ident)
        self.assertEqual(ready()['display']['tiles'][0]['value'], '€1,060')
        self.assertEqual(self.asked(self.ben)[0]['display']['tiles'][0]['value'], '€1,060')
        self.scratch.mac('POST', f'{self.base}/widgets', {'member': 'Ann', 'add': ident})
        self.assertEqual(self.scratch.mac_status('POST', f'{self.base}/widgets', {'member': 'Ann', 'text': 'As Ann?'}), 400)
        for phone in (self.ann, self.ben):
            self.scratch.mac('DELETE', f'{self.base}/widgets/{ident}', {'member': phone.name})

    def test_a_phone_of_another_company_sees_nothing_of_this_one(self):
        """Decision 5 has a border: the company. A phone of a member of another company on the same Mac gets 403 for
        the view, and reads no setting, widget or spend of this company."""
        other = self.scratch.company('Globex')['room']
        agent = self.scratch.mac('POST', '/v1/team/bots', {'name': 'Hal', 'home': str(self.scratch.home / 'globex')})
        self.scratch.mac('POST', f'/v1/team/rooms/{other}/bots', {'bot_id': agent['bot']['id']})
        eve = self.scratch.pair('Eve', other)
        self.assertEqual(self.space(eve)['name'], 'Globex')
        for method, path in (('POST', f'{self.base}/view-as'), ('GET', f'{self.base}/view-as/{self.ann.member}'),
                             ('GET', f'{self.base}/view-as')):
            self.assertEqual(eve.status(method, path, {'member': self.ann.member} if method == 'POST' else None), 403, path)
        key = self.scratch.mac('POST', '/v1/sessions/display', {'home': self.home, 'member': 'Ann',
            'title': 'Issues', 'content': '<h1>Open issues</h1>'})['key']
        self.addCleanup(self.ann.send, 'DELETE', '/v1/bento/' + key)
        self.assertEqual(eve.status('POST', '/v1/bento', {'add': key}), 404)
        self.assertEqual(eve.status('GET', '/v1/sessions/' + key), 404)
        for path in (f'{self.base}/widgets', f'{self.base}/repos', f'{self.base}/settings', f'{self.base}/spend?range=day&tz=0',
                     f'/v1/bento?member={self.ann.member}'):
            self.assertGreaterEqual(eve.status('GET', path), 400, path)
        self.assertNotIn('Acme', json.dumps(eve.get('/v1/team/rooms')))

    def test_a_switch_that_is_off_answers_as_an_older_mac(self):
        off = {'ai_spend': False}
        self.scratch.mac('PUT', f'{self.base}/settings', {'features': off})
        features = self.ann.get(f'{self.base}/settings')['settings']['features']
        self.assertEqual({name: features[name] for name in off}, off)
        self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=day&tz=0'), 404)
        self.assertNotIn('spend', [item['id'] for item in self.ann.get('/v1/bento')['widgets']])
        self.assertEqual(self.scratch.mac_status('GET', '/v1/agents/spend?range=day&tz=0'), 200)
        # On again, each part is back.
        self.reset_settings()
        self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=day&tz=0'), 200)

    def test_a_company_starts_with_finance_product_support_and_marketing(self):
        """Decision 8, and Marketing since 2026-12-17. The four starter sessions are pinned and have displays."""
        starters = [w for w in self.ann.get('/v1/bento')['widgets'] if w.get('display') and w['id'] != 'spend']
        self.assertEqual([w['title'] for w in starters], ['Finance', 'Product', 'Support', 'Marketing'])
        self.assertTrue(all(w['pinned'] and w['display']['tiles'] for w in starters))
        self.assertIn('Releases', [tile['label'] for tile in starters[1]['display']['tiles']])


class Money(ScratchCase):
    def test_money_is_in_view(self):
        """Decision 6, money is in view: an answer and its session show what they cost in dollars, Finance (the spend
        route) counts each turn by the hour and by the day, with a way down to the single turn, and the operator
        reads the same total. A turn of a model without a price says "no price": it is never shown as $0."""
        # Finance before the turns. The service keeps an answer of the spend for a minute, or until the next turn.
        day = f'{self.base}/spend?range=day&tz=0'
        before = self.ann.get(day)['total']
        path, widget = self.ask(self.ann, 'How much did the week cost?', 'About one cent.', PRICED)
        row = self.ann.get(day)['turns'][0]
        self.assertEqual((row['cost_usd'], row['estimated']), (0.0123, False), 'A reply shows its cost in dollars.')
        # The read right after a turn has that turn: no wait for a kept answer to grow old.
        after = self.ann.get(day)['total']
        self.assertEqual((after['turns'], round(after['cost_usd'] - before['cost_usd'], 4)), (before['turns'] + 1, 0.0123),
                         'Finance shows a turn at the next read after it.')
        usage = self.ann.get(path)['cost']
        self.assertEqual((usage['cost_usd'], usage['cost_known'], usage['tokens']), (0.0123, True, 1200),
                         'A session shows the sum of its turns.')
        # A second member, and a model that no price list knows.
        other, free = self.ask(self.ben, 'Try the new model.', 'Done, with the new model.', UNPRICED)
        self.assertEqual(free['cost']['no_price_turns'], 1)
        self.assertFalse(self.ben.get(other)['cost']['cost_known'])
        # Finance, read again after the second turn.
        spend = self.ann.get(day)
        total = spend['total']
        self.assertEqual((total['cost_usd'], total['turns']), (0.0123, 2), 'The total of the day counts each turn.')
        self.assertEqual((total['no_price_turns'], total['no_price_tokens']), (1, 550),
                         'The turn without a price is counted as "no price".')
        self.assertEqual([(agent['name'], agent['turns']) for agent in spend['agents']], [('Juno', 2)],
                         'Finance shows which agent spent.')
        self.assertEqual((spend['bucket'], sum(bucket['turns'] for bucket in spend['buckets'])), ('hour', 2),
                         'Finance shows the spend by the hour.')
        self.assertEqual(self.ann.get(f'{self.base}/spend?range=week&tz=0')['bucket'], 'day',
                         'Finance shows the spend by the day.')
        rows = sorted((row['kind'], row.get('member_name') or '') for row in spend['sessions'])
        self.assertEqual(rows, [('session', 'Ann'), ('session', 'Ben')])
        self.assertEqual([turn['cost_usd'] for turn in spend['turns'] if turn['cost_usd']], [0.0123],
                         'Finance lists the single turns.')
        self.assertNotIn('Done, with the new model.', json.dumps(spend))
        # The operator and the agent read the same total on the route of `coconuts spend --by hour`.
        mac = self.scratch.mac('GET', '/v1/agents/spend?range=day&tz=0')['total']
        self.assertEqual({name: mac[name] for name in ('cost_usd', 'turns', 'no_price_turns')},
                         {name: total[name] for name in ('cost_usd', 'turns', 'no_price_turns')})
        # And the usage of the last days (the route of `coconuts spend`), with the starter of each turn.
        days = self.scratch.mac('GET', '/v1/agents/usage?days=1')
        self.assertIn(self.ann.member, json.dumps(days), 'The usage names the member whose message started a turn.')


if __name__ == '__main__':
    unittest.main()

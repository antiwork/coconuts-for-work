"""End to end: the core flows of Coconuts and what the owner decided (VISION.md, "What is decided").

Each test runs the real service process on a scratch folder (e2e_support.py) and talks to it as its clients do: the
operator and the agent on the routes that the `coconuts` command sends, the phone of a member on the routes that the
app reads, and a stand-in harness on the gateway routes. No model runs, and nothing leaves this machine.

The docstring of a test names the decision or the flow that it protects. When a test fails, that sentence is what
broke. test_e2e_command.py runs the same seams through the built command.
"""
import json
import re
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from e2e_support import Refused, ScratchCase, wait_for  # noqa: E402

# What a priced turn of the stand-in harness used.
PRICED = {'harness': 'mote', 'model': 'claude-sonnet-4-5', 'provider': 'anthropic', 'input_tokens': 1000,
          'output_tokens': 200, 'cost_usd': 0.0123}
# A turn of a model that no price list knows, with no cost from the harness.
UNPRICED = {'harness': 'mote', 'model': 'made-up-model-1', 'provider': 'made-up', 'input_tokens': 500,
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
        """Core flow: a member sends a message in the direct chat with the agent, the harness runs one turn, the
        reply arrives on the phone, and the turn has a usage row."""
        chat, reply = self.ask(self.ann, 'What did we ship this week?', 'The log of releases.', PRICED)
        self.assertFalse(reply['this_mac'])
        row = self.usage_row(self.ann, chat, reply)
        self.assertEqual((row['model'], row['input_tokens'], row['output_tokens']), ('claude-sonnet-4-5', 1000, 200))
        # The chat of one member is private: the other member has no chat with the agent yet, and reads no message.
        self.assertNotIn('The log of releases.', json.dumps(self.ben.get(self.agent_chat(self.ben) + '/messages')))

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
        """Decision 5, and the owner, 2026-12-16: "no privacy here it's a work app meant for collab on work". Each
        member of the company, not only the person who runs it, sees the app as another member has it, and reads each
        chat of that member. Nobody writes in the name of another member, a phone outside the company is refused,
        and the log records who looked."""
        self.ask(self.ann, 'The words of Ann.', 'An answer for Ann.')
        view = self.ben.get(f'{self.base}/view-as/{self.ann.member}')
        chats = [chat for chat in view['chats'] if chat['kind'] == 'direct']
        self.assertEqual([(chat['private'], chat['name'], chat['line']) for chat in chats],
                         [(False, self.AGENT, 'An answer for Ann.')], 'The chat of Ann with the agent is open to Ben.')
        self.assertNotIn('private_chats', view)
        # Ben reads each message of that chat, as Ann has it: `this_mac` marks the words of Ann.
        there = f'{self.base}/view-as/{self.ann.member}/directs/{chats[0]["id"]}'
        read = self.ben.get(there + '/messages')
        self.assertEqual([(message['text'], message['this_mac']) for message in read['messages'][:2]][::-1],
                         [('The words of Ann.', True), ('An answer for Ann.', False)])
        self.assertEqual((read['member'], read['name']), (self.ann.member, 'Ann'))
        self.assertTrue(self.ben.get(there + '/threads')['threads'])
        # Ben writes nothing there: no route takes another member for a write, and the own chat of Ben has none of it.
        for method, path in (('POST', there + '/messages'), ('PUT', there + '/messages'), ('POST', there + '/read')):
            self.assertIn(self.ben.status(method, path, {'text': 'In the name of Ann.'}), (404, 405), (method, path))
        self.assertEqual(self.ben.get(there + '/messages')['messages'], read['messages'])
        self.assertEqual(self.ben.get(f'{self.base}/directs/{chats[0]["id"]}/messages')['messages'], [])
        look = self.ben.get('/v1/bento?member=' + self.ann.member)
        self.assertEqual((look['member_name'], look['viewer']), ('Ann', self.ben.member))
        self.assertEqual([w['id'] for w in look['widgets']][:4], ['sessions', 'top-priority', 'spend', 'finance'])
        # The company has no switch that closes a chat.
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
        """The widgets (the owner, 2026-12-16: "active sessions, most important thing, and other things any html"), with
        decision 5: a member reads what the own widgets show. While the agent works for a member, that member has the
        session with the name of the agent, and another member has it too, with the member whose chat it is. The pages of the
        company come as displays, a board with its tiles. A session ends with its turn."""
        chat = self.agent_chat(self.ann)
        self.ann.send('POST', chat + '/messages', {'text': 'The words of Ann.'})
        mine = wait_for(lambda: self.ann.get(f'{self.base}/widgets')['sessions'], 'the session of Ann')
        self.assertEqual((mine['working'] + mine['waiting'], len(mine['items'])), (1, 1))
        own = mine['items'][0]
        self.assertEqual((own['kind'], own['private'], own['agent']), ('direct', False, self.AGENT))
        other = self.ben.get(f'{self.base}/widgets')
        self.assertEqual([(item['private'], item['agent'], item.get('member')) for item in other['sessions']['items']],
                         [(False, self.AGENT, self.ann.member)], 'A session in the chat of another member names that member.')
        self.assertEqual(self.ben.get(f'{self.base}/widgets?member={self.ann.member}')['sessions']['items'], mine['items'],
                         'A look into the widgets of another member needs no start.')
        tool = self.scratch.mac('GET', f'{self.base}/widgets?member=Ben')
        self.assertEqual(tool['sessions'], other['sessions'], 'The command reads what the widgets of a member show.')
        finance = next(w for w in other['widgets'] if w['title'] == 'Finance')
        self.assertEqual(finance['display']['tiles'][0]['kind'], 'hero')
        self.assertEqual(other['top_priority']['state'], 'signed_out')
        self.assertEqual(self.ben.status('GET', '/v1/sessions/finance/picture?size=small'), 404)
        self.scratch.answer(self.home, 'An answer.')
        wait_for(lambda: not self.ann.get(f'{self.base}/widgets')['sessions']['items'], 'the end of the session')
        self.assertEqual(self.ben.status('POST', f'{self.base}/widgets/picture', {}), 405)

    def harness(self, reply: str, display: str | None = None, outcome: str = 'success', usage: dict | None = None) -> dict:
        turn = self.scratch.take(self.home)
        key = re.search(r'the key `(ask:[0-9a-f]+)`', turn['team']['rules'])
        if display is not None:
            self.scratch.mac('POST', '/v1/sessions/display', {
                'home': self.home, 'key': key.group(1), 'title': 'Sales this week',
                'content': {'tiles': [{'kind': 'hero', 'label': 'Sold this week', 'value': display}]}})
        events = [{'kind': 'typing'}] + ([{'kind': 'send', 'message_id': 'reply-1', 'text': reply}] if reply else [])
        for event in events + [dict({'kind': 'done', 'outcome': outcome}, **({'usage': usage} if usage else {}))]:
            self.scratch.mac('POST', '/v1/gateway/events', dict(event, turn_id=turn['id']))
        return dict(turn, key=key and key.group(1))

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
        self.assertEqual((turn['text'], turn['team']['member_name'], turn['key']), (question['text'], 'Ann', ident))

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
        for body in ({'text': 'More', 'repo': 'acme/shop'}, {'text': 'More', 'agent': self.agent},
                     {}, {'text': ''}, {'text': 'More', 'member': self.ben.member}):
            self.assertEqual(self.ann.status('POST', '/v1/bento', body), 400, body)
        failed = self.ann.send('POST', '/v1/bento', {'text': 'And last week?'})['widget']
        self.harness('', outcome='error')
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
        the view, and reads no preference, setting, chat or spend of this company."""
        other = self.scratch.company('Globex')['room']
        agent = self.scratch.mac('POST', '/v1/team/bots', {'name': 'Hal', 'home': str(self.scratch.home / 'globex')})
        self.scratch.mac('POST', f'/v1/team/rooms/{other}/bots', {'bot_id': agent['bot']['id']})
        eve = self.scratch.pair('Eve', other)
        self.assertEqual(self.space(eve)['name'], 'Globex')
        for method, path in (('POST', f'{self.base}/view-as'), ('GET', f'{self.base}/view-as/{self.ann.member}'),
                             ('GET', f'{self.base}/view-as')):
            self.assertEqual(eve.status(method, path, {'member': self.ann.member} if method == 'POST' else None), 403, path)
        for path in (f'{self.base}/prefs', f'{self.base}/settings', f'{self.base}/spend?range=day&tz=0',
                     self.agent_chat(self.ann) + '/messages'):
            self.assertGreaterEqual(eve.status('GET', path), 400, path)
        self.assertNotIn('Acme', json.dumps(eve.get('/v1/team/rooms')))

    def test_a_switch_that_is_off_answers_as_an_older_mac(self):
        """Core flow, the feature switches of the company: with `ai_spend`, `group_chats` and `chat_costs` off, the
        phone routes answer as a Mac from before each part (404, 409 and no group fields), so an app of any age shows
        none of it. The operator still reads the spend."""
        chat = self.agent_chat(self.ann)
        self.assertEqual(self.ann.status('GET', chat + '/usage'), 200)
        off = {'ai_spend': False, 'group_chats': False, 'chat_costs': False}
        self.scratch.mac('PUT', f'{self.base}/settings', {'features': off})
        features = self.ann.get(f'{self.base}/settings')['settings']['features']
        self.assertEqual({name: features[name] for name in off}, off)
        self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=day&tz=0'), 404)
        self.assertEqual(self.ann.status('GET', chat + '/usage'), 404)
        self.assertEqual(self.scratch.mac_status('GET', '/v1/agents/spend?range=day&tz=0'), 200)
        # On again, each part is back.
        self.reset_settings()
        self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=day&tz=0'), 200)

    def test_a_company_starts_with_finance_product_and_support(self):
        """Decision 8. The three starter sessions are pinned and have displays."""
        starters = [w for w in self.ann.get('/v1/bento')['widgets'] if w.get('display') and w['id'] != 'spend']
        self.assertEqual([w['title'] for w in starters], ['Finance', 'Product', 'Support'])
        self.assertTrue(all(w['pinned'] and w['display']['tiles'] for w in starters))
        self.assertIn('Releases', [tile['label'] for tile in starters[1]['display']['tiles']])


class Money(ScratchCase):
    def test_money_is_in_view(self):
        """Decision 6, money is in view: a reply and its chat show what they cost in dollars, Finance (the spend
        route) counts each turn by the hour and by the day, with a way down to the single turn, and the operator
        reads the same total. A turn of a model without a price says "no price": it is never shown as $0."""
        # Finance before the turns. The service keeps an answer of the spend for a minute, or until the next turn.
        day = f'{self.base}/spend?range=day&tz=0'
        before = self.ann.get(day)['total']
        chat, reply = self.ask(self.ann, 'How much did the week cost?', 'About one cent.', PRICED)
        row = self.usage_row(self.ann, chat, reply)
        self.assertEqual((row['cost_usd'], row['estimated']), (0.0123, False), 'A reply shows its cost in dollars.')
        # The read right after a turn has that turn: no wait for a kept answer to grow old.
        after = self.ann.get(day)['total']
        self.assertEqual((after['turns'], round(after['cost_usd'] - before['cost_usd'], 4)), (before['turns'] + 1, 0.0123),
                         'Finance shows a turn at the next read after it.')
        usage = self.ann.get(chat + '/usage')
        self.assertEqual((usage['cost_usd'], usage['cost_known'], usage['tokens']), (0.0123, True, 1200),
                         'A chat shows the sum of its turns.')
        # A second member, and a model that no price list knows.
        other, free = self.ask(self.ben, 'Try the new model.', 'Done, with the new model.', UNPRICED)
        self.assertIsNone(self.usage_row(self.ben, other, free)['cost_usd'],
                          'A turn without a price has no cost, not a cost of 0.')
        self.assertFalse(self.ben.get(other + '/usage')['cost_known'],
                         'A chat with a turn without a price does not show a full cost.')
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
        # The way down to the single turn: the own chat, and the chat of the other member with whose it is.
        rows = sorted((row['kind'], row.get('member_name') or '') for row in spend['chats'])
        self.assertEqual([kind for kind, _ in rows], ['direct', 'direct'],
                         'A member sees the own chat and the chat of the other member, each as a row.')
        self.assertEqual(rows[0][1], '', 'The row of the own chat names no member.')
        self.assertTrue(rows[1][1], 'The row of the chat of the other member says whose it is.')
        self.assertEqual([turn['cost_usd'] for turn in spend['turns'] if turn['cost_usd']], [0.0123],
                         'Finance lists the single turns.')
        self.assertNotIn('Try the new model.', json.dumps(spend))
        # The operator and the agent read the same total on the route of `coconuts spend --by hour`.
        mac = self.scratch.mac('GET', '/v1/agents/spend?range=day&tz=0')['total']
        self.assertEqual({name: mac[name] for name in ('cost_usd', 'turns', 'no_price_turns')},
                         {name: total[name] for name in ('cost_usd', 'turns', 'no_price_turns')})
        # And the usage of the last days (the route of `coconuts spend`), with the starter of each turn.
        days = self.scratch.mac('GET', '/v1/agents/usage?days=1')
        self.assertIn(self.ann.member, json.dumps(days), 'The usage names the member whose message started a turn.')


if __name__ == '__main__':
    unittest.main()

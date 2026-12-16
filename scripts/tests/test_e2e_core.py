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

QUEUE = {'kind': 'page', 'name': 'Queue', 'symbol': 'tray.fill', 'key': 'support'}
MONEY = {'kind': 'page', 'name': 'Money', 'symbol': 'chart.xyaxis.line', 'key': 'grow'}
TALK = {'kind': 'chat', 'name': 'Talk', 'symbol': ''}
# Three tabs with Chat in the middle, and a layout without Chat.
DESK = {'id': 'desk', 'name': 'Support desk', 'oneBar': False, 'tabs': [QUEUE, TALK, MONEY]}
QUIET = {'id': 'quiet', 'name': 'No chat', 'oneBar': False, 'tabs': [MONEY, QUEUE]}
# What a priced turn of the stand-in harness used.
PRICED = {'harness': 'mote', 'model': 'claude-sonnet-4-5', 'provider': 'anthropic', 'input_tokens': 1000,
          'output_tokens': 200, 'cost_usd': 0.0123}
# A turn of a model that no price list knows, with no cost from the harness.
UNPRICED = {'harness': 'mote', 'model': 'made-up-model-1', 'provider': 'made-up', 'input_tokens': 500,
            'output_tokens': 50}


class Company(ScratchCase):
    def setUp(self):
        self.addCleanup(self.reset_settings)
        self.addCleanup(self.forget_choices)

    def forget_choices(self):
        for phone in (self.ann, self.ben):
            phone.send('PUT', '/v1/arrangement', {'arrangement': {}})

    def test_a_company_its_agent_and_a_paired_member(self):
        """Core flow: a company is made, its agent is declared and added, a member pairs a phone by code, and the
        phone reads the company, its agent and the layout."""
        space = self.space(self.ann)
        self.assertEqual((space['name'], space['state'], space['member_name']), ('Acme', 'active', 'Ann'))
        self.assertEqual([agent['name'] for agent in space['bots']], ['Juno'])
        # The other member is in the list of people, and the member is not in the own list.
        self.assertEqual([person['name'] for person in space['members']], ['Ben'])
        self.assertEqual(self.ann.get('/v1/state')['space_name'], 'Acme')
        layout = self.ann.get('/v1/arrangement')['space']
        self.assertEqual((layout['layout'], layout['by']), ('default', 'default'))
        self.assertIn('chat', [tab['kind'] for tab in layout['layouts'][0]['tabs']])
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

    def test_the_company_sets_what_its_people_see(self):
        """Decisions 2 and 3: the layouts are a setting of the company, with any number of tabs in any order and Chat
        placed anywhere or left out. A member chooses one of them and nothing more: a write of own tabs is refused,
        and a removed layout puts its members on the default."""
        settings = f'{self.base}/settings'
        first = self.ann.get('/v1/arrangement')['space']['layouts']
        # A reset gives the company the layouts that it had before its first own layouts, also after a second default.
        self.scratch.mac('PUT', settings, {'layouts': [QUIET, DESK], 'default': 'quiet'})
        self.scratch.mac('PUT', settings, {'default': 'desk'})
        self.reset_settings()
        self.assertEqual(self.ann.get('/v1/arrangement')['space']['layouts'], first,
                         'A reset puts back the tabs that the company had, not those of its last default layout.')
        self.scratch.mac('PUT', settings, {'layouts': [DESK, QUIET], 'default': 'desk'})
        seen = self.ann.get('/v1/arrangement')['space']
        self.assertEqual((seen['layout'], seen['by']), ('desk', 'default'), 'A member who chose none is on the default.')
        self.assertEqual([layout['id'] for layout in seen['layouts']], ['desk', 'quiet'])
        self.assertEqual([tab['kind'] for tab in seen['layouts'][0]['tabs']], ['page', 'chat', 'page'],
                         'Chat is a tab like the others: the company placed it in the middle.')
        self.assertNotIn('chat', [tab['kind'] for tab in seen['layouts'][1]['tabs']],
                         'The company can leave Chat out.')
        # The phone of a member reads the same settings as the operator.
        self.assertEqual(self.ann.get(settings)['settings']['default'], 'desk')
        # The whole choice of a member: one of the layouts of the company.
        self.ann.send('PUT', '/v1/arrangement', {'arrangement': {'layout': 'quiet'}})
        chosen = self.ann.get('/v1/arrangement')['space']
        self.assertEqual((chosen['layout'], chosen['by']), ('quiet', 'choice'))
        self.assertEqual(self.ben.get('/v1/arrangement')['space']['layout'], 'desk', 'A choice is of one member.')
        for own in ({'layout': 'quiet', 'tabs': [{'name': 'Mine', 'symbol': '', 'key': 'grow'}]},
                    {'layout': 'quiet', 'oneBar': True}):
            self.assertEqual(self.ann.status('PUT', '/v1/arrangement', {'arrangement': own}), 403,
                             'A member does not design an own tab bar.')
        self.assertEqual(self.ann.status('PUT', '/v1/arrangement', {'arrangement': {'layout': 'mine'}}), 400)
        self.assertGreaterEqual(self.ann.status('PUT', settings, {'default': 'quiet'}), 400,
                                'Only the operator changes the settings of the company.')
        self.assertEqual(self.scratch.mac('GET', settings)['settings']['default'], 'desk')
        self.assertEqual(self.ann.get('/v1/arrangement')['space']['layout'], 'quiet', 'A refusal changes nothing.')
        # The company removes the chosen layout: the member is on the default at the next read.
        self.scratch.mac('PUT', settings, {'layouts': [DESK]})
        after = self.ann.get('/v1/arrangement')['space']
        self.assertEqual((after['layout'], after['by']), ('desk', 'default'))
        # The service refuses a tab bar with no tab, and a refusal writes nothing.
        self.assertEqual(self.scratch.mac_status('PUT', settings, {'layouts': [dict(QUIET, tabs=[])]}), 400)
        self.assertEqual([layout['id'] for layout in self.scratch.mac('GET', settings)['settings']['layouts']], ['desk'])

    def test_what_each_person_chose_is_known_and_kept(self):
        """Decision 4: the service keeps the layout that each member chose, and the operator and each member of the
        company can read it, with whether the member chose it or follows the default. A member reads the pins of
        another member too. How a member is notified is that person's own, and only the operator reads it."""
        self.scratch.mac('PUT', f'{self.base}/settings', {'layouts': [DESK, QUIET], 'default': 'desk'})
        self.ann.send('PUT', '/v1/arrangement', {'arrangement': {'layout': 'quiet', 'text': 'bigger', 'pins': ['grow']}})
        self.ann.send('PUT', '/v1/settings/notifications', {'agents': 'urgent'})
        self.addCleanup(self.ann.send, 'PUT', '/v1/settings/notifications', {'agents': 'all'})
        for reader in (lambda: self.scratch.mac('GET', f'{self.base}/prefs'), lambda: self.ben.get(f'{self.base}/prefs')):
            prefs = reader()
            self.assertEqual(prefs['default'], 'desk')
            people = {person['name']: person for person in prefs['members']}
            self.assertEqual((people['Ann']['layout']['id'], people['Ann']['layout']['by']), ('quiet', 'choice'))
            self.assertEqual((people['Ben']['layout']['id'], people['Ben']['layout']['by']), ('desk', 'default'))
            self.assertEqual(people['Ann']['text']['value'], 'bigger')
            self.assertEqual((people['Ann']['pins'], people['Ben']['pins']), (['grow'], []),
                             'What a member pinned is known to the operator and to each member.')
        operator = self.scratch.mac('GET', f'{self.base}/prefs?member={self.ann.member}')['members'][0]
        self.assertEqual(operator['notifications']['agents'], 'urgent', 'The operator reads how a member is notified.')
        for person in self.ben.get(f'{self.base}/prefs')['members']:
            self.assertEqual(sorted(person), ['bento', 'layout', 'member', 'name', 'pins', 'text'],
                             'A member reads what another member sees, and not how that member is notified.')

    def test_anyone_can_see_what_anyone_else_sees(self):
        """Decision 5, and the owner, 2026-12-16: "no privacy here it's a work app meant for collab on work". Each
        member of the company, not only the person who runs it, sees the app as another member has it, and reads each
        chat of that member. A member writes into the session of another in the own name, nobody writes in the name of
        another member, a phone outside the company is refused, and the log records who looked."""
        self.scratch.mac('PUT', f'{self.base}/settings', {'layouts': [DESK, QUIET], 'default': 'desk'})
        self.ann.send('PUT', '/v1/arrangement', {'arrangement': {'layout': 'quiet'}})
        self.ask(self.ann, 'The words of Ann.', 'An answer for Ann.')
        view = self.ben.get(f'{self.base}/view-as/{self.ann.member}')
        self.assertEqual((view['layout']['id'], view['layout']['by']), ('quiet', 'choice'),
                         'The viewer gets the layout of the other member, not the own one. A view needs no start.')
        self.assertEqual([tab['name'] for tab in view['layout']['tabs']], ['Money', 'Queue'])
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
        # Ben changes nothing of Ann there, and starts nothing new in her chat.
        for method, path, body in (('PUT', there + '/messages', {'text': 'In the name of Ann.'}),
                                   ('POST', there + '/read', {'first': 1}),
                                   ('POST', there + '/messages', {'text': 'A new one.', 'thread': 'new'}),
                                   ('POST', there + '/messages', {'text': 'No thread.'})):
            self.assertIn(self.ben.status(method, path, body), (400, 404, 405), (method, path, body))
        self.assertEqual(self.ben.get(there + '/messages')['messages'], read['messages'])
        # Ben writes into the session of Ann in his own name, and the agent answers him there.
        sent = self.ben.send('POST', there + '/messages', {'text': 'A word of Ben.', 'thread': 'main'})
        self.assertEqual((sent['message']['text'], sent['message']['by'], sent['member']),
                         ('A word of Ben.', {'member': self.ben.member, 'name': 'Ben'}, self.ann.member))
        turn = self.scratch.answer(self.home, 'An answer for Ben.')
        self.assertEqual((turn['text'], turn['team']['member_name'], turn['team']['member']),
                         ('A word of Ben.', 'Ben', self.ann.member),
                         'The harness gets the message with the name of its writer, in the session of Ann.')
        self.assertIn('Ben, another member of the company, wrote this message into this chat of Ann',
                      turn['team']['rules'])
        own = self.agent_chat(self.ann)
        both = wait_for(lambda: [message for message in self.ann.get(own + '/messages')['messages']
                                 if message['text'] == 'An answer for Ben.'] and
                        self.ann.get(own + '/messages')['messages'], 'the answer for Ben in the chat of Ann')
        self.assertEqual([(message['text'], message['this_mac'], (message.get('by') or {}).get('name'))
                          for message in both[:4]][::-1],
                         [('The words of Ann.', True, None), ('An answer for Ann.', False, None),
                          ('A word of Ben.', True, 'Ben'), ('An answer for Ben.', False, None)],
                         'Ann reads who wrote each message of her session.')
        self.assertEqual([message['text'] for message in self.ben.get(there + '/messages')['messages'][:2]],
                         ['An answer for Ben.', 'A word of Ben.'], 'Ben reads the answer in the session of Ann.')
        self.assertEqual(self.ben.get(f'{self.base}/directs/{chats[0]["id"]}/messages')['messages'], [],
                         'The own chat of Ben has none of it.')
        # The same view of the widgets of Ann: her list in the order of her layout.
        look = self.ben.get(f'{self.base}/widgets?member={self.ann.member}')
        self.assertEqual((look['member_name'], look['viewer'], look['layout']['id']), ('Ann', self.ben.member, 'quiet'))
        self.assertEqual([widget['id'] for widget in look['widgets']][:3], ['sessions', 'top-priority', 'page:grow'])
        # The company has no switch that closes a chat.
        for body in ({'features': {'private_chats': True}}, {'private_chats': True}):
            self.assertEqual(self.scratch.mac_status('PUT', f'{self.base}/settings', body), 400, body)
        # Managing up: Ann sees what Ben sees, too.
        self.assertEqual(self.ann.get(f'{self.base}/view-as/{self.ben.member}')['layout']['id'], 'desk')
        # The view is logged: the operator reads each start, and a member reads who looked at the own view.
        views = self.scratch.mac('GET', f'{self.base}/view-as')['views']
        self.assertIn(('Ben', 'Ann'), [(line['viewer_name'], line['member_name']) for line in views])
        self.assertIn('Ben', [line['viewer_name'] for line in self.ann.get(f'{self.base}/view-as')['views']])
        # A view changes nothing of the other member.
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
        # The starter pages of the company are boards: each is a display with its tiles.
        finance = next(display for display in other['displays'] if display['title'] == 'Finance')
        self.assertEqual((finance['agent'], finance['tiles'][0]['kind']), (self.AGENT, 'hero'))
        self.assertEqual(other['top_priority']['state'], 'signed_out')
        # A service outside Coconut.app has no tool that draws a page, and says so.
        self.assertEqual(self.ben.status('GET', f'{self.base}/widgets/picture?page={finance["key"]}&size=small'), 503)
        self.scratch.answer(self.home, 'An answer.')
        wait_for(lambda: not self.ann.get(f'{self.base}/widgets')['sessions']['items'], 'the end of the session')
        self.assertEqual(self.ben.status('POST', f'{self.base}/widgets/picture', {}), 405)

    def harness(self, reply: str, display: str | None = None, outcome: str = 'success', usage: dict | None = None) -> dict:
        """The stand-in harness takes one turn, saves the display of the widget that the rules of the turn name, as
        an agent does with `coconuts page save`, writes one reply and ends the turn."""
        turn = self.scratch.take(self.home)
        key = re.search(r'the key `(widget-[0-9a-f]+)`', turn['team']['rules'])
        if display is not None:
            board = {'accent': 'green', 'tiles': [{'kind': 'hero', 'label': 'Sold this week', 'value': display}]}
            self.scratch.mac('POST', '/v1/gateway/document', {
                'home': self.home, 'key': key.group(1), 'title': 'Sales this week', 'format': 'html', 'audience': 'people',
                'content': '<main></main>\n<script type="application/json" id="display-state">' + json.dumps(board)
                           + '</script>\n'})
        events = [{'kind': 'typing'}] + ([{'kind': 'send', 'message_id': 'reply-1', 'text': reply}] if reply else [])
        for event in events + [dict({'kind': 'done', 'outcome': outcome}, **({'usage': usage} if usage else {}))]:
            self.scratch.mac('POST', '/v1/gateway/events', dict(event, turn_id=turn['id']))
        return dict(turn, key=key and key.group(1))

    def asked(self, phone, member: str | None = None) -> list[dict]:
        read = phone.get(f'{self.base}/widgets' + (f'?member={member}' if member else ''))
        return [widget for widget in read['widgets'] if widget['kind'] == 'asked']

    def test_the_question_of_a_member_makes_a_session_that_its_chat_changes(self):
        """The core loop (the owner, 2026-12-16: "question → widget via session with display to answer q → can be
        updated via chat turns both ways"). A member asks, and has a widget at once that works. The session writes
        its display, and the widget has it, with what the session cost. A message of the member in the chat of the
        widget leads to a new display. Another member sees the widget, its display and its chat, and writes nothing in it."""
        asked = self.ann.send('POST', f'{self.base}/widgets', {'text': 'What sold this week?\nBy product.'}, key='5a1c1e2e-0000-4000-8000-00000000a5c1')
        widget = asked['widget']
        thread = widget['open']['thread']
        self.assertEqual((widget['id'], widget['kind'], widget['state'], widget['title'], widget['page'], widget['display']),
                         (f'ask:{thread}', 'asked', 'working', 'What sold this week?', None, None))
        again = self.ann.send('POST', f'{self.base}/widgets', {'text': 'What sold this week?\nBy product.'}, key='5a1c1e2e-0000-4000-8000-00000000a5c1')
        self.assertEqual(again['widget']['id'], widget['id'], 'A repeat of the ask finds the first widget.')
        self.assertEqual([item['id'] for item in self.asked(self.ann)], [widget['id']])
        # The widget sits after the tiles of the company, and before each page that the layout does not have.
        listed = self.ann.get(f'{self.base}/widgets')['widgets']
        place = [item['id'] for item in listed].index(widget['id'])
        self.assertTrue(all(item['layout'] for item in listed[:place]) and not any(
            item['layout'] for item in listed[place + 1:]), [(item['id'], item['layout']) for item in listed])
        # The turn of the ask is a turn of the chat of the member, with one rule more: the display and its key.
        turn = self.harness('Sales by product are in the widget.', '$1,204', usage={
            'harness': 'mote', 'model': 'claude-sonnet-4-5', 'input_tokens': 10, 'output_tokens': 5, 'cost_usd': 0.02})
        self.assertEqual((turn['text'], turn['team']['member_name']), ('What sold this week?\nBy product.', 'Ann'))
        self.assertEqual(turn['key'], 'widget-' + thread[:16])
        ready = wait_for(lambda: [item for item in self.asked(self.ann)
                                  if item['state'] == 'ready' and item['cost']['turns'] and item['page']],
                         'the display of the widget')[0]
        self.assertEqual((ready['title'], ready['page'], ready['picture'], ready['size'], ready['line']),
                         ('Sales this week', turn['key'], False, 'medium', 'Sales by product are in the widget.'))
        self.assertEqual((ready['display']['tiles'][0]['value'], ready['cost']['cost_usd'], ready['cost']['turns']),
                         ('$1,204', 0.02, 1))
        self.assertGreaterEqual(ready['as_of'], widget['asked_at'])
        # The display is no page of the Library, and a read by its key shows it.
        self.assertNotIn(turn['key'], [page['key'] for page in self.ann.get('/v1/documents')['documents']])
        self.assertIn('display-state', self.ann.get('/v1/documents/' + turn['key'])['content'])
        # Both ways: the member writes in the chat of the widget, and the session saves a new display.
        chat = f'{self.base}/directs/{ready["open"]["chat"]}'
        self.ann.send('POST', chat + '/messages', {'text': 'Without refunds.', 'thread': thread})
        self.assertEqual(self.asked(self.ann)[0]['state'], 'working')
        second = self.harness('Without refunds now.', '$1,150')
        self.assertEqual((second['text'], second['key']), ('Without refunds.', turn['key']))
        wait_for(lambda: [item for item in self.asked(self.ann)
                          if item['state'] == 'ready' and item['display']['tiles'][0]['value'] == '$1,150'],
                 'the new display of the widget')
        texts = [message['text'] for message in self.ann.get(f'{chat}/messages?thread={thread}')['messages']]
        self.assertEqual(texts[::-1], ['What sold this week?\nBy product.', 'Sales by product are in the widget.',
                                       'Without refunds.', 'Without refunds now.'])
        # The agent saves the display by itself, with no turn, and the widget has it.
        self.scratch.mac('POST', '/v1/gateway/document', {
            'home': self.home, 'key': turn['key'], 'title': 'Sales this week', 'format': 'markdown',
            'audience': 'people', 'content': 'Sold: $1,300.'})
        wait_for(lambda: self.asked(self.ann)[0]['picture'], 'the display that the agent saved by itself')
        # The company knows the bento, and another member sees the session, what it shows and its chat.
        mine = next(person for person in self.ben.get(f'{self.base}/prefs')['members'] if person['name'] == 'Ann')
        self.assertEqual([(item['id'], item['by']) for item in mine['bento']['added']], [(widget['id'], self.ann.member)])
        self.assertEqual(self.scratch.mac('GET', f'{self.base}/prefs?member=Ann')['members'][0]['bento'], mine['bento'])
        add = {'add': widget['id']}
        look = self.asked(self.ben, self.ann.member)[0]
        opened = {'kind': 'chat', 'chat': ready['open']['chat'], 'thread': thread, 'member': self.ann.member}
        self.assertEqual((look['id'], look['title'], look['state'], look['page'], look['open'], look['by']['name'], look['project']),
                         (widget['id'], 'Sales this week', 'ready', turn['key'], opened, 'Ann', None))
        self.assertEqual(look, self.asked(self.ann)[0], 'Each member of the company reads the same entry.')
        self.assertEqual(self.ben.status('GET', f'{chat}/messages?thread={thread}'), 404,
                         'The own chat of Ben with the agent has no such conversation.')
        there = f'{self.base}/view-as/{self.ann.member}/directs/{opened["chat"]}/messages?thread={thread}'
        self.assertEqual([message['text'] for message in self.ben.get(there)['messages']], texts,
                         'Ben reads the chat of the session of Ann.')
        # Ben answers in the session of Ann, in his own name: the same session takes its turn, with the rule of
        # its display, and each of them reads the answer on the widget.
        said = self.ben.send('POST', there, {'text': 'A word of Ben.', 'thread': thread})['message']
        self.assertEqual((said['by']['name'], said['thread']), ('Ben', thread))
        again = self.scratch.answer(self.home, 'An answer for Ben.')
        self.assertEqual((again['team']['member_name'], turn['key'] in again['team']['rules']), ('Ben', True))
        wait_for(lambda: self.asked(self.ann)[0]['line'] == 'An answer for Ben.', 'the answer for Ben on the widget')
        self.assertEqual(self.asked(self.ben, self.ann.member)[0]['state'], 'ready')
        self.assertEqual(self.asked(self.ben), [], 'A session on the bento of Ann is not on the bento of Ben.')
        # Ben adds the session to the own bento, with no look first: the same session, so Ben follows the work.
        self.assertEqual(self.ben.send('POST', f'{self.base}/widgets', add)['added'], widget['id'])
        self.assertEqual(self.asked(self.ben)[0], self.asked(self.ann)[0])
        self.assertEqual(self.ben.status('POST', f'{self.base}/widgets', {'add': 'ask:' + '0' * 32}), 404)
        # A turn that fails says so on the widget, in words for a person.
        # A question can name a project of the company: the session is in it, and its turn works in its folder.
        # A question without one names none, and nothing chooses one for the person.
        self.scratch.mac('PUT', f'{self.base}/settings', {'projects': [{'id': 'shop', 'name': 'Shop'}]})
        self.assertEqual(self.ann.get(f'{self.base}/settings')['settings']['projects'], [{'id': 'shop', 'name': 'Shop'}])
        self.assertNotIn('the project', turn['team']['rules'])
        for body in ({'text': 'And last week?', 'project': 'none'}, {'text': 'And last week?', 'agent': opened['chat']}):
            self.assertEqual(self.ann.status('POST', f'{self.base}/widgets', body), 400, body)
        failed = self.ann.send('POST', f'{self.base}/widgets', {'text': 'And last week?', 'project': 'shop'})['widget']
        self.assertEqual(failed['project'], {'id': 'shop', 'name': 'Shop'})
        self.assertIn('This chat is in the project Shop of the company.', self.harness('', outcome='error')['team']['rules'])
        reason = wait_for(lambda: [item.get('reason') for item in self.asked(self.ann) if item['id'] == failed['id']
                                   and item['state'] == 'failed'], 'the session of the turn that failed')[0]
        self.assertIn('could not finish', reason)
        # The bento of a member is their own: Ann moves sessions to the front, also one of the company, and removes a
        # session that she added. A session of the company is pinned. No member changes the bento of another.
        self.ann.send('PUT', f'{self.base}/widgets', {'order': [failed['id'], 'top-priority']})
        ids = [item['id'] for item in self.ann.get(f'{self.base}/widgets')['widgets'] if item['layout']]
        self.assertEqual((ids[:2], ids[-1]), ([failed['id'], 'top-priority'], widget['id']))
        on = {item['id']: item['pinned'] for item in self.ann.get(f'{self.base}/widgets')['widgets'] if item['layout']}
        self.assertEqual((on['sessions'], on['top-priority'], on['page:grow'], on[widget['id']]), (True, True, True, False))
        for pinned in ('sessions', 'top-priority', 'page:grow'):
            self.assertEqual(self.ann.status('DELETE', f'{self.base}/widgets/{pinned}'), 403,
                             'The company keeps its sessions on every bento. A member moves them.')
            self.assertEqual(self.scratch.mac_status('DELETE', f'{self.base}/widgets/{pinned}', {'member': 'Ann'}), 403)
        self.assertEqual(self.ann.send('POST', f'{self.base}/widgets', {'add': 'sessions'})['added'], 'sessions')
        self.assertEqual(self.ann.get(f'{self.base}/prefs')['members'][0]['bento']['order'], [failed['id'], 'top-priority'])
        for method, path, body in (('DELETE', f'/widgets/{failed["id"]}', None), ('PUT', '/widgets', {'order': [], 'member': self.ann.member})):
            self.assertIn(self.ben.status(method, self.base + path, body), (400, 404), path)
        self.assertEqual(self.ann.send('DELETE', f'{self.base}/widgets/{failed["id"]}')['removed'], failed['id'])
        self.assertEqual([item['id'] for item in self.asked(self.ann)], [widget['id']])
        self.assertTrue(self.ann.get(f'{chat}/messages?thread={failed["open"]["thread"]}')['messages'],
                        'A session that left the bento is still a conversation of the chat.')
        # Ann removes the first session too. Ben still has it, and a message of Ann there still changes what it shows.
        self.ann.send('DELETE', f'{self.base}/widgets/{widget["id"]}')
        self.assertEqual((self.asked(self.ann), [item['id'] for item in self.asked(self.ben)]), ([], [widget['id']]))
        self.ann.send('POST', chat + '/messages', {'text': 'In euros.', 'thread': thread})
        self.assertEqual(self.harness('In euros now.', '€1,060')['key'], turn['key'])
        wait_for(lambda: [item for item in self.asked(self.ben) if (item['display'] or {}).get('tiles')
                          and item['display']['tiles'][0]['value'] == '€1,060'], 'the new display on the bento of Ben')
        self.ann.send('POST', f'{self.base}/widgets', {'add': widget['id']})
        self.assertEqual([(item['id'], item['open']['kind']) for item in self.asked(self.ann)], [(widget['id'], 'chat')])
        # The operator arranges a bento with the routes of the command, and asks nothing for a member.
        self.assertEqual(self.scratch.mac('DELETE', f'{self.base}/widgets/{widget["id"]}', {'member': 'Ann'})['removed'],
                         widget['id'])
        self.assertEqual(self.scratch.mac('POST', f'{self.base}/widgets', {'member': 'Ann', 'add': widget['id']})['added'],
                         widget['id'])
        self.assertEqual(self.scratch.mac_status('POST', f'{self.base}/widgets', {'member': 'Ann', 'text': 'As Ann?'}), 400)
        for body in ({}, {'text': ''}, {'text': 'A question', 'member': self.ben.member}):
            self.assertEqual(self.ann.status('POST', f'{self.base}/widgets', body), 400, body)
        for phone in (self.ann, self.ben):
            self.scratch.mac('DELETE', f'{self.base}/widgets/{widget["id"]}', {'member': phone.name})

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
        self.assertIn('groups', self.space(self.ann))
        off = {'ai_spend': False, 'group_chats': False, 'chat_costs': False}
        self.scratch.mac('PUT', f'{self.base}/settings', {'features': off})
        features = self.ann.get(f'{self.base}/settings')['settings']['features']
        self.assertEqual({name: features[name] for name in off}, off)
        self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=day&tz=0'), 404)
        self.assertEqual(self.ann.status('GET', chat + '/usage'), 404)
        self.assertEqual(self.ann.status('POST', f'{self.base}/groups', {'name': 'Launch', 'members': [self.ben.member]}), 409)
        space = self.space(self.ann)
        self.assertNotIn('groups', space)
        self.assertNotIn('group_people', space)
        self.assertEqual(self.scratch.mac_status('GET', '/v1/agents/spend?range=day&tz=0'), 200)
        # On again, each part is back.
        self.reset_settings()
        self.assertEqual(self.ann.status('GET', f'{self.base}/spend?range=day&tz=0'), 200)
        self.assertIn('groups', self.space(self.ann))

    def test_a_group_chat_reaches_its_members_only(self):
        """Core flow: a group chat is made by the operator (the route of `coconuts chat create`) and by a member on
        the phone, a message reaches the other member, and a person who is not in the chat cannot read it."""
        cat = self.scratch.pair('Cat')
        made = self.scratch.mac('POST', f'{self.base}/groups', {'name': 'Launch', 'creator': self.ann.member,
                                                                 'members': [self.ben.member]})['group']
        own = self.ben.send('POST', f'{self.base}/groups', {'name': 'Lunch', 'members': [self.ann.member]})['group']
        for group in (made, own):
            route = f'{self.base}/groups/{group["id"]}'
            self.ann.send('POST', route + '/messages', {'text': f'Hello {group["name"]}.'})
            got = self.ben.get(route + '/messages')['messages']
            self.assertEqual([message['text'] for message in got], [f'Hello {group["name"]}.'])
            self.assertIn(group['id'], [chat['id'] for chat in self.space(self.ben)['groups']])
            self.assertEqual(cat.status('GET', route + '/messages'), 404, 'A person outside the chat reads nothing.')
            self.assertEqual(cat.status('POST', route + '/messages', {'text': 'Let me in.'}), 404)
            self.assertNotIn(group['id'], [chat['id'] for chat in self.space(cat)['groups']])
        # The operator lists both chats (the route of `coconuts chat`).
        listed = self.scratch.mac('GET', f'{self.base}/groups')['groups']
        self.assertEqual(sorted(group['name'] for group in listed), ['Launch', 'Lunch'])

    def test_a_company_starts_with_finance_product_support_and_marketing(self):
        """Decision 8, and the owner on 2026-12-14 (Marketing): a company starts with the pages Finance, Product,
        Support and Marketing as its tabs, and the Product page has a log of releases by default."""
        tabs = [tab for tab in self.ann.get('/v1/arrangement')['space']['layouts'][0]['tabs']]
        self.assertEqual([tab['name'] for tab in tabs], ['Finance', 'Product', 'Support', 'Marketing', 'Chat'])
        library = {page['key']: page for page in self.ann.get('/v1/documents')['documents']}
        for tab in tabs[:4]:
            self.assertEqual(library[tab['key']]['title'], tab['name'], 'Each starter tab has its page.')
        product = self.ann.get('/v1/documents/' + library[tabs[1]['key']]['id'])
        self.assertIn('Releases', product['content'], 'The Product page has the log of releases.')
        shown = self.ann.get(f'/v1/documents/{product["id"]}/page')
        self.assertIn('<html', shown.lower(), 'The phone gets the page as a page of the app.')

    def test_an_agent_saves_a_page_and_a_member_reads_it(self):
        """Core flow, pages: the agent saves a page for the people of the company (the route of `coconuts page
        save`), and the phone of a member lists it and reads it. A page is a file that the agent writes, never app
        code, and the company can pin it as a tab."""
        saved = self.scratch.mac('POST', '/v1/gateway/document', {
            'home': self.home, 'key': 'hiring', 'title': 'Hiring', 'format': 'markdown', 'audience': 'people',
            'content': '# Hiring\n\nTwo open roles.'})
        self.assertEqual(saved.get('key', 'hiring'), 'hiring')
        page = wait_for(lambda: [page for page in self.ben.get('/v1/documents')['documents'] if page['key'] == 'hiring'],
                        'the page in the list of the phone')[0]
        self.assertEqual(page['title'], 'Hiring')
        self.assertIn('Two open roles.', self.ben.get('/v1/documents/' + page['id'])['content'])
        # The same key replaces the page.
        self.scratch.mac('POST', '/v1/gateway/document', {
            'home': self.home, 'key': 'hiring', 'title': 'Hiring', 'format': 'markdown', 'audience': 'people',
            'content': '# Hiring\n\nOne open role.'})
        wait_for(lambda: 'One open role.' in self.ben.get('/v1/documents/' + page['id'])['content'],
                 'the new version of the page')
        # The company makes the page a tab of a layout.
        hiring = {'kind': 'page', 'name': 'Hiring', 'symbol': 'person.2.fill', 'key': 'hiring'}
        self.scratch.mac('PUT', f'{self.base}/settings', {'layouts': [dict(DESK, tabs=[hiring, TALK])]})
        self.assertEqual(self.ben.get('/v1/arrangement')['space']['tabs'],
                         [{'name': 'Hiring', 'symbol': 'person.2.fill', 'key': 'hiring'}])
        # A page that is not for the people of the company is refused: the agent has no private page here.
        self.assertGreaterEqual(self.scratch.mac_status('POST', '/v1/gateway/document', {
            'home': self.home, 'key': 'notes', 'title': 'Notes', 'format': 'markdown', 'content': 'Mine.'}), 400)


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

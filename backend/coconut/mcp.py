"""Coconuts as an MCP server: Claude Code, Codex or another client answers the questions of a company.

    python -m coconut.mcp --data-dir <data folder> --home <agent folder>

The server speaks MCP on standard input and output (JSON-RPC 2.0, one message on each line), with the standard
library only. It is one more adapter of the gateway bridge (gateway_bridge.py): each tool calls a loopback route of
the service with the token of `<data>/gateway/bridge.json`, read at each call. It keeps nothing of its own.

- `next_question` waits for the next question for the agent of `--home` and takes it. While the client works on it,
  the server tells the service every BEAT seconds that the turn still runs.
- `answer` writes the answer of a question that was taken, and ends it.
- `save_widget` saves a page of the agent for the people of its company: the display of a session, by its key.
- `bento` reads what a member has on the bento.
- `spend` reads what the agents spend.

A home for which this server asked for a question once is the home of an outside adapter from then on: the runner
of Coconuts gets no turn of it (gateway_bridge.Homes). No log line has a text or a name.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request

PROTOCOL = '2025-06-18'
BEAT = 20
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

TOOLS = [
    {'name': 'next_question',
     'description': 'Wait for the next question that a member of the company asked the agent, and take it. Answers '
                    '{id, question, asked_by, session, rules} or {question: null} when none came in `wait` seconds. '
                    'Follow `rules`, then call `answer` with the id.',
     'inputSchema': {'type': 'object', 'properties': {'wait': {'type': 'number', 'description': 'Seconds, 0 to 25.'}}}},
    {'name': 'answer',
     'description': 'Write the answer of a question that next_question gave, in one or two lines, and end it. Save '
                    'the display first with save_widget when the rules ask for one.',
     'inputSchema': {'type': 'object', 'required': ['id', 'text'],
                     'properties': {'id': {'type': 'string'}, 'text': {'type': 'string'},
                                    'failed': {'type': 'boolean', 'description': 'True when there is no answer.'}}}},
    {'name': 'save_widget',
     'description': 'Save a page of the agent for the people of the company. A session shows the page with its key '
                    'as its widget. A page of any HTML shows as a picture; a board (the skill coconut, '
                    'references/board-page.md) shows as tiles.',
     'inputSchema': {'type': 'object', 'required': ['key', 'title', 'content'],
                     'properties': {'key': {'type': 'string'}, 'title': {'type': 'string'},
                                    'content': {'type': 'string'}, 'summary': {'type': 'string'},
                                    'format': {'type': 'string', 'enum': ['html', 'markdown']}}}},
    {'name': 'bento',
     'description': 'Read the bento of a member of a company: the widgets in their order, with what each shows.',
     'inputSchema': {'type': 'object', 'properties': {
         'company': {'type': 'string', 'description': 'The name or the ID. Not needed with one company.'},
         'member': {'type': 'string', 'description': 'The member ID or a name that one member has.'}}}},
    {'name': 'spend',
     'description': 'Read what the agents of this Mac spent, in dollars, by session.',
     'inputSchema': {'type': 'object', 'properties': {'range': {'type': 'string', 'enum': ['day', 'week', 'month']}}}},
]


class Refused(Exception):
    pass


class Server:
    def __init__(self, data: Path, home: str):
        self.bridge, self.home = data / 'gateway' / 'bridge.json', home
        self.taken: dict[str, threading.Event] = {}
        self.lock = threading.Lock()

    def call(self, method: str, route: str, payload: dict | None = None, wait: float = 30) -> dict:
        try:
            address = json.loads(self.bridge.read_text())
            request = urllib.request.Request(
                address['url'].rstrip('/') + route, method=method,
                data=None if payload is None else json.dumps(payload).encode(),
                headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + address['token']})
            with OPENER.open(request, timeout=wait) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            try:
                reason = json.load(error).get('error')
            except ValueError:
                reason = None
            raise Refused(reason or f'Coconuts refused the call ({error.code}).') from None
        except (OSError, ValueError, KeyError, TypeError):
            raise Refused('The Coconuts service does not answer. Run `coconuts status`.') from None

    def event(self, turn: str, kind: str, **fields) -> bool:
        return self.call('POST', '/v1/gateway/events', dict(fields, turn_id=turn, kind=kind)).get('ok') is True

    def beat(self, turn: str, ended: threading.Event) -> None:
        while not ended.wait(BEAT):
            try:
                if not self.event(turn, 'typing'):
                    return
            except Refused:
                pass

    def next_question(self, wait=25, **_) -> dict:
        with self.lock:
            active = list(self.taken)
        wait = max(0.0, min(float(wait), 25.0))
        turns = self.call('POST', '/v1/gateway/poll', {'home': self.home, 'wait': wait, 'active': active},
                          wait + 10).get('turns') or []
        if not turns:
            return {'question': None}
        turn = turns[0]
        ended = threading.Event()
        with self.lock:
            self.taken[turn['id']] = ended
        self.event(turn['id'], 'typing')
        threading.Thread(target=self.beat, args=(turn['id'], ended), daemon=True).start()
        team = turn.get('team') or {}
        return {'id': turn['id'], 'question': turn.get('text'), 'asked_by': team.get('member_name'),
                'session': turn.get('chat_name'), 'context': team.get('context'), 'rules': team.get('rules')}

    def answer(self, id, text, failed=False, **_) -> dict:
        if not isinstance(text, str) or not text.strip():
            raise Refused('Give the text of the answer.')
        sent = self.event(id, 'send', message_id='answer-1', text=text)
        done = self.event(id, 'done', outcome='failure' if failed else 'success')
        with self.lock:
            ended = self.taken.pop(id, None)
        if ended:
            ended.set()
        if not sent or not done:
            raise Refused('Coconuts no longer runs this question. Nothing was written.')
        return {'answered': True}

    def save_widget(self, key, title, content, summary=None, format='html', **_) -> dict:
        page = {'home': self.home, 'key': key, 'title': title, 'content': content, 'format': format,
                'audience': 'people'}
        if summary:
            page['summary'] = summary
        return self.call('POST', '/v1/gateway/document', page)

    def bento(self, company=None, member=None, **_) -> dict:
        rooms = [room for room in self.call('GET', '/v1/team/rooms').get('rooms', []) if room.get('state') == 'active']
        if company:
            rooms = [room for room in rooms if company in (room.get('room'), room.get('name'))]
        if len(rooms) != 1:
            raise Refused('Name the company: ' + ', '.join(room.get('name', '') for room in rooms) + '.' if rooms
                          else 'This Mac is in no such company.')
        query = '?' + urllib.parse.urlencode({'member': member}) if member else ''
        return self.call('GET', f'/v1/team/rooms/{rooms[0]["room"]}/widgets{query}')

    def spend(self, range='week', **_) -> dict:
        return self.call('GET', '/v1/agents/spend?' + urllib.parse.urlencode({'range': range, 'tz': 0}))

    def handle(self, message: dict) -> dict | None:
        method, ident = message.get('method'), message.get('id')
        if ident is None:
            return None
        if method == 'initialize':
            result = {'protocolVersion': PROTOCOL, 'capabilities': {'tools': {}},
                      'serverInfo': {'name': 'coconuts', 'version': '1'}}
        elif method == 'ping':
            result = {}
        elif method == 'tools/list':
            result = {'tools': TOOLS}
        elif method == 'tools/call':
            params = message.get('params') or {}
            name, given = params.get('name'), params.get('arguments') or {}
            if name not in {tool['name'] for tool in TOOLS} or not isinstance(given, dict):
                return {'jsonrpc': '2.0', 'id': ident, 'error': {'code': -32602, 'message': 'No such tool.'}}
            try:
                text, failed = json.dumps(getattr(self, name)(**given), ensure_ascii=False), False
            except Refused as refusal:
                text, failed = str(refusal), True
            except TypeError:
                text, failed = 'The arguments do not fit this tool.', True
            result = {'content': [{'type': 'text', 'text': text}], 'isError': failed}
        else:
            return {'jsonrpc': '2.0', 'id': ident, 'error': {'code': -32601, 'message': 'No such method.'}}
        return {'jsonrpc': '2.0', 'id': ident, 'result': result}


def main(arguments=None, source=None, out=None) -> None:
    parser = argparse.ArgumentParser(prog='python -m coconut.mcp')
    parser.add_argument('--data-dir', required=True)
    parser.add_argument('--home', required=True)
    given = parser.parse_args(arguments)
    server, source, out = Server(Path(given.data_dir), given.home), source or sys.stdin, out or sys.stdout
    for line in source:
        try:
            message = json.loads(line)
        except ValueError:
            continue
        answer = server.handle(message) if isinstance(message, dict) else None
        if answer is not None:
            out.write(json.dumps(answer, ensure_ascii=False) + '\n')
            out.flush()


if __name__ == '__main__':
    main()

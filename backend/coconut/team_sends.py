"""A message of an agent of this Mac to a phone member, outside a turn (`coconuts chat send`).

`POST /v1/team/rooms/<room>/sends` with `{agent, text, member}` on the main listener, with the token of the bridge
file (server.py). It takes the path of a send of the harness (Service.gateway_message), so the same checks hold: the
agent answers in the company and the member is still there. The message starts no turn. No route writes a message in
the name of a member. Group chats are gone (the owner, 2026-12-16): Coconuts is not a chat app.
"""
from __future__ import annotations

from secrets import token_hex

from .service_base import ServiceError
from .team_messages import message_text
from .team_pages import team_id
from .team_phones import NOT_ACTIVE
from .team_store import ACTIVE
from .team_turns import chat_id


class TeamSends:
    def _team_route(self, method: str, path: str, data: dict) -> dict:
        parts = path.strip('/').split('/')[2:]
        if not self.team_phones or len(parts) != 3 or parts[0] != 'rooms' or (parts[2], method) != ('sends', 'POST'):
            return super()._team_route(method, path, data)
        return self._tool_send(parts[1], data)

    def _tool_person(self, space: str, value) -> str:
        """A phone member of the company by member ID, or by a name that only one of them has. The caller holds the
        service lock."""
        found = [member for member, name in self.db.execute('SELECT member, name FROM team_phones WHERE room=?', (space,))
                 if isinstance(value, str) and value.strip() in (member, name)]
        if len(found) != 1:
            raise ServiceError(409, f'{value!r} is not one phone member of this company. Nothing changed.')
        return found[0]

    def _tool_send(self, space: str, data: dict) -> dict:
        text, agent = message_text(data.get('text')), data.get('agent')
        if 'member' not in data:
            raise ServiceError(400, 'Name the member of the direct chat (member).')
        with self.lock:
            row = self.team_store.room(space)
            if row is None or row['state'] != ACTIVE:
                raise ServiceError(409, NOT_ACTIVE)
            shares = self.team_store.shares(space)
            names = self._phone_names(row)
            found = [bot for bot, share in shares.items() if isinstance(agent, str)
                     and agent.strip() in (names.get(share), team_id(space, share))]
            if len(found) != 1:
                raise ServiceError(409, f'{agent!r} is not one agent of this Mac that the phones of this company see. '
                                        'Nothing was sent.')
            bot, record = found[0], self._team_agent(found[0])
            member = self._tool_person(space, data['member'])
            answer = {'room': space, 'agent': names[shares[bot]], 'member': member}
        sent = self.gateway_message({'home': record['home'], 'chat_id': chat_id(space, bot, member),
                                     'message_id': 'tool-' + token_hex(16), 'kind': 'send', 'text': text})
        if not sent.get('recorded'):
            raise ServiceError(409, sent.get('reason') or 'The agent does not answer in this chat.')
        return dict(answer, sent=True)

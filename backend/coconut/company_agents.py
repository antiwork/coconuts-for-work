from __future__ import annotations

import json
import re
from pathlib import Path
from secrets import token_hex

from .service_base import ServiceError
from .team_relay import TeamRelayError
from .team_store import ACTIVE, MEMBER_LIMITS, unicode_text
from .team_sync import INACTIVE, TEAM_EVENT

TEAM_ID = re.compile(r't-([a-f0-9]{64})-([a-f0-9]{32})')

def team_id(room: str, entry: str) -> str:
    return f't-{room}-{entry}'


def team_ids(value) -> tuple[str, str] | None:
    match = TEAM_ID.fullmatch(value) if isinstance(value, str) else None
    return match.groups() if match else None


def bot_entry(bot: dict, open: bool = False) -> dict:
    fields = {'kind': 'bot'}
    for name, limit in MEMBER_LIMITS.items():
        value = bot.get(name)
        value = value if isinstance(value, str) else ''
        fields[name] = ''.join('�' if '\ud800' <= character <= '\udfff' else character
                               for character in value[:limit])
    if open:
        fields['open'] = fields['direct'] = True
    return fields


class CompanyAgents:
    def team_share(self, room_id: str, data: dict) -> dict:
        space = self._team_space(room_id)
        if space['state'] != ACTIVE:
            raise ServiceError(409, INACTIVE[space['state']])
        bot_id = data.get('bot_id')
        if not unicode_text(bot_id) or not 0 < len(bot_id) <= 200:
            raise ServiceError(400, 'Choose an agent of this Mac.')
        with self.transaction():
            agent = self._team_agent(bot_id)
            if agent is None or agent.get('_deleted'):
                raise ServiceError(404, 'This agent is no longer on this Mac.')
            if agent.get('archived'):
                raise ServiceError(409, 'The agent is archived. Restore it, then add it to the company.')
            space = self.team_store.room(room_id)
            if space is None:
                raise ServiceError(404, 'This Mac is not in this company.')
            Path(agent['home']).mkdir(mode=0o700, parents=True, exist_ok=True)
            if self.team_store.share(room_id, bot_id, token_hex(16)):
                self._event(TEAM_EVENT, {'team': room_id})
        self.team_wake()
        return self._team_answer(room_id)

    def team_unshare(self, room_id: str, bot_id: str) -> dict:
        """Stop sharing an agent of this Mac with a space. The next pass replaces its entries with `delete` entries."""
        self._team_space(room_id)
        with self.transaction():
            if self.team_store.unshare(room_id, bot_id):
                self._event(TEAM_EVENT, {'team': room_id})
        self.team_wake()
        return self._team_answer(room_id)

    def _team_agent(self, bot_id: str) -> dict | None:
        row = self.db.execute('SELECT data FROM bots WHERE id=?', (bot_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def _team_live_agents(self, room_id: str) -> dict[str, tuple[str, dict]]:
        """The agents that this Mac shares with a space and that exist and are not archived, each with the entry ID of
        its `bot` entry. The caller holds the service lock."""
        live = {}
        for bot_id, entry in self.team_store.shares(room_id).items():
            agent = self._team_agent(bot_id)
            if agent and not agent.get('archived') and not agent.get('_deleted'):
                live[bot_id] = entry, agent
        return live

    def _team_agents(self, space: dict, members: list[dict]) -> list[dict]:
        if space['state'] != ACTIVE:
            return []
        names = {member['member']: member['name'] for member in members}
        agents = [dict(id=team_id(space['room'], row['entry']), name=row['name'], avatar=row['avatar'], color=row['color'],
                     member=row['member'], member_name=names[row['member']], this_mac=False, open=bool(row['open']))
                for row in self.team_store.bots(space['room']) if row['member'] in names]
        if space['member'] in names:
            for bot_id, (entry, agent) in self._team_live_agents(space['room']).items():
                fields = bot_entry(agent)
                agents.append(dict(id=team_id(space['room'], entry), name=fields['name'], avatar=fields['avatar'],
                                 color=fields['color'], member=space['member'], member_name=names[space['member']],
                                 this_mac=True, bot_id=bot_id, open=agent.get('chat') is True))
        # The agents follow the order of the members, then their names.
        order = {member: index for index, member in enumerate(names)}
        return sorted(agents, key=lambda agent: (order[agent['member']], agent['name'], agent['id']))

    def _team_publish(self, room_id: str) -> None:
        with self.lock:
            company = self.team_store.room(room_id)
            if company is None or company['state'] != ACTIVE:
                return
            written = self.team_store.written(room_id, company['member'])
            wanted = {entry: bot_entry(agent, agent.get('chat') is True)
                      for entry, agent in self._team_live_agents(room_id).values()}
        for entry in written.keys() - wanted.keys():
            wanted[entry] = {'kind': 'delete'}
        refusals = self._team_refusals.setdefault(room_id, {})
        for entry in list(refusals):
            if refusals[entry]['form'] != wanted.get(entry):
                del refusals[entry]
        for entry, fields in wanted.items():
            if written.get(entry) == fields or entry in refusals:
                continue
            try:
                self._team_write(company, entry, fields['kind'] != 'delete', fields)
            except TeamRelayError as error:
                if error.status in (401, 404) or (error.temporary and error.status != 507):
                    raise
                refusals[entry] = {'entry': entry, 'kind': fields['kind'], 'form': fields,
                                   'reason': f'The relay refused the entry with status {error.status}.'}

from __future__ import annotations

import contextlib
import json
import os
from pathlib import Path
import re
import threading

from .gateway_bridge import GatewayBridge
from .runner import setting as runner_setting
from .service_base import (MODE_MARK, TEAM_MODE, ServiceError, check_data_folder, encoded, now, open_store,
                           release_data_folder, take_data_folder, uid)
from .service_restart import ServiceRestart
from .team import SCHEMA as TEAM_SCHEMA, Team, member_profile
from .team_store import ACTIVE, BOT_DIRECTS_EVENT, unicode_text
from .view_as import ViewAs
from .bento import Bento, start_sessions
from .widgets import Widgets
from .member_files import MemberFiles
from .team_phone_people import TeamPhonePeople
from .team_phone_github import TeamPhoneGithub
from .team_phone_push import TeamPhonePush
from .team_phones import TeamPhones
from .team_sync import TEAM_EVENT
from .space_settings import SpaceSettings
from .spend import Spend
from .usage import Usage, open_turn_usage
from .team_turns import SAID, SAY_FAILED, TeamTurns, parse_chat, parts

MODE = TEAM_MODE
# The machine code of the refusal stays `team_only`, because the app reads it (refuse).
REFUSAL = 'Coconuts on this Mac does not serve this request.'
MAX_HOME = 4096
HOME = 'Give the agent folder of the agent as a full path that starts with /.'
TEAM_FOLDER = 'Give the folder of the company as a full path that starts with /.'
UNKNOWN_HOME = ('This agent folder is not the home of an agent of this Mac. Declare the agent first: coconuts agent new '
                '<name> --home <path>.')
CHAT_CONNECTED = ('The agent folder of the agent {name} has the chat of Coconuts. Run coconuts agent disconnect-chat '
                  '{name} first, then remove the agent.')
NO_BOT = {'name': None, 'avatar': '', 'color': ''}
# The answer to a send of an agent that names no person (gateway_message): an alert or a report for the
# whole space. A space has no chat of people since 2026-12-04.
NO_PERSON = ('A company has no chat for everyone, so Coconuts sent nothing. Write a thing that needs a person as a GitHub '
             'issue, or send it to the direct chat of that person.')
# A send of an agent that carries an ask or a close: the question of a person is a GitHub issue since 2026-12-10.
OLD_QUESTION = ('A question for a person is a GitHub issue now, so this send carries no ask and no close. Open an '
                'issue on the private repo and ask there.')
COMMIT = re.compile(r'[0-9a-f]{40}|[0-9a-f]{64}')
PROJECT = Path(__file__).resolve().parents[2]


def checked_home(value, refusal: str = HOME) -> str:
    """The real path of an agent folder, or of a space folder, that a caller names. Only the text is checked."""
    if not unicode_text(value) or not 0 < len(value) <= MAX_HOME or '\0' in value or not os.path.isabs(value):
        raise ServiceError(400, refusal)
    return os.path.realpath(value)


def checked_folder(value) -> str:
    """The real path of the folder of a space, which must exist, so its identity is its device and inode."""
    folder = checked_home(value, TEAM_FOLDER)
    if not os.path.isdir(folder):
        raise ServiceError(400, 'The folder does not exist.')
    return folder


def default_home() -> str:
    """The agents folder of this process: COCONUT_AGENTS_HOME, else the folder of an earlier version."""
    return checked_home(os.environ.get('COCONUT_AGENTS_HOME') or os.environ.get('HERMES_HOME')
                        or os.path.expanduser('~/.hermes'))


def code_version(project: Path) -> str | None:
    """The commit of the Coconuts checkout, read from its git files, or None for a folder that is not a checkout.

    No git process runs, because the only child process of this service is the team helper.
    """
    try:
        git = project / '.git'
        if git.is_file():
            # A worktree: the file names the git folder of the worktree, and its `commondir` names the shared one.
            text = git.read_text().strip()
            if not text.startswith('gitdir: '):
                return None
            git = (project / text.removeprefix('gitdir: ')).resolve()
        head = (git / 'HEAD').read_text().strip()
        common = (git / (git / 'commondir').read_text().strip()).resolve() if (git / 'commondir').is_file() else git
        if head.startswith('ref: '):
            ref = head.removeprefix('ref: ')
            loose = next((folder / ref for folder in (git, common) if (folder / ref).is_file()), None)
            if loose is not None:
                head = loose.read_text().strip()
            else:
                packed = (common / 'packed-refs').read_text().splitlines()
                head = next((line.split(' ', 1)[0] for line in packed if line.endswith(' ' + ref)), '')
        return head if COMMIT.fullmatch(head) else None
    except (OSError, UnicodeDecodeError):
        return None


class Service(Bento, Widgets, ViewAs, SpaceSettings, TeamPhoneGithub, TeamPhonePush, MemberFiles,
              TeamPhonePeople, TeamPhones, TeamTurns, Team, Usage, Spend):
    """The one service object. server.Handler serves it with Handler._service_routes."""

    # An update waits for a running turn of an agent (TeamTurns._team_poll_drain, host.drain_for_update).
    drains = True
    restart_enabled = False
    has = {'work_hours': True}

    def __init__(self, data_dir, phones: bool = False):
        self.root, self.process_lock = take_data_folder(data_dir)
        check_data_folder(self.root, self.process_lock)
        try:
            self.db = open_store(self.root, timeout=10)
        except BaseException:
            release_data_folder(self.process_lock)
            raise
        try:
            # The mark makes this folder the folder of this service (service_base.check_data_folder).
            self.db.executescript(MODE_MARK)
            self.db.execute('CREATE TABLE IF NOT EXISTS bots (id TEXT PRIMARY KEY, data TEXT NOT NULL)')
            self.db.executescript(TEAM_SCHEMA)
            self.lock = threading.RLock()
            self._init_sessions()
            for company, in self.db.execute('SELECT room FROM team_rooms').fetchall():
                start_sessions(self.db, company)
            # The rows of `coconuts usage record` (usage.record_outside_run) and of the `usage` of a gateway `done`.
            open_turn_usage(self.db)
        except BaseException:
            self.db.close()
            release_data_folder(self.process_lock)
            raise
        # The code that runs: a `git pull` while it runs changes the checkout, not this process.
        self.version = code_version(PROJECT)
        self.stopping = threading.Event()
        # Handler._service_routes serves the poll, the events and the messages of the adapter of the harness.
        self.gateway_bridge = GatewayBridge(self.root)
        # The `usage` of a `done` of a turn of a space (usage.record_gateway_usage).
        self.gateway_bridge.spent = self.record_gateway_usage
        # A Mac from before the runner of Coconuts keeps its outside adapter (gateway_bridge.Homes). The setting file
        # of the harness says that a person chose one (GatewayBridge.seed).
        self.gateway_bridge.seed((agent['home'] for agent in self._all('bots') if agent.get('chat') is True),
                                 person=runner_setting(self.root)[1])
        self._init_team()
        self._init_team_turns()
        # The setting `team-phones`: the phones of the members (team_phones.py).
        self._init_team_phones(phones)

    @contextlib.contextmanager
    def _read_view(self):
        # One connection serves each thread here, so a read holds the service lock.
        with self.lock:
            yield self

    def _read_transaction(self):
        return contextlib.nullcontext()

    @contextlib.contextmanager
    def transaction(self):
        with self.lock:
            self.db.execute('BEGIN IMMEDIATE')
            try:
                yield
                self.db.execute('COMMIT')
            except BaseException:
                self.db.execute('ROLLBACK')
                raise

    def _all(self, table: str) -> list[dict]:
        with self.lock:
            return [json.loads(row[0]) for row in self.db.execute(f'SELECT data FROM {table} ORDER BY rowid')]

    def _get(self, table: str, object_id: str) -> dict:
        with self.lock:
            row = self.db.execute(f'SELECT data FROM {table} WHERE id=?', (object_id,)).fetchone()
        if not row:
            noun = 'Agent' if table == 'bots' else table[:-1].capitalize()
            raise ServiceError(404, f'{noun} was not found.')
        return json.loads(row[0])

    def _put(self, table: str, obj: dict):
        self.db.execute(f'INSERT INTO {table}(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
                        (obj['id'], encoded(obj)))

    def _event(self, event_type: str, data: dict, bot_id: str | None = None, task_id: str | None = None):
        """No event is kept. A phone of a member reads
        only its chats, so it learns only that its space changed (team_phones.py), and a table that only grows would
        fill the disk of a Mac that runs for months. TEAM_EVENT and BOT_DIRECTS_EVENT (a change of a chat with an agent
        in the log) move the cursor of each phone of the space. The event does not name the member. So each phone of
        the space reads its state once more. A chat of two people is not on a phone, so DIRECTS_EVENT moves no cursor.
        The caller holds the service lock."""
        if event_type in (TEAM_EVENT, BOT_DIRECTS_EVENT):
            self._phones_tell(room=data.get('team'))

    # The process

    def refuse(self):
        raise ServiceError(503, REFUSAL, code='team_only')

    clear_service_drain = ServiceRestart.clear_service_drain

    def start(self):
        self._start_team()
        self._start_team_turns()

    def close(self):
        self.stopping.set()
        with self.questions:
            self.questions.notify_all()
        # A running turn ends at once, and the trigger keeps `started`: the next start posts the notice.
        self.gateway_bridge.close()
        self._close_team_turns()
        self._close_team()
        with self.lock:
            self.db.close()
            release_data_folder(self.process_lock)

    # Routes

    def _team_route(self, method: str, path: str, data: dict) -> dict:
        parts = path.strip('/').split('/')[2:]
        if parts == ['status'] and method == 'GET':
            return self.team_status()
        if parts == ['bots'] and method == 'GET':
            return {'bots': self.team_mac_bots()}
        if parts == ['bots'] and method == 'POST':
            return self.team_declare_bot(data)
        if len(parts) == 2 and parts[0] == 'bots' and method == 'PATCH':
            return self.team_change_bot(parts[1], data)
        if len(parts) == 2 and parts[0] == 'bots' and method == 'DELETE':
            return self.team_remove_bot(parts[1])
        return super()._team_route(method, path, data)

    def team_rooms(self, direct: bool = False) -> dict:
        """Team.team_rooms with the mode, which an older Mac app and tool read."""
        return dict(super().team_rooms(), mode=MODE)

    def team_status(self) -> dict:
        """GET /v1/team/status: what this service is and how its spaces are, for a tool and for a person."""
        answer = self.team_rooms()
        spaces = [{'room': space['room'], 'name': space['name'], 'state': space['state'], 'members': len(space['members']),
                  'bots': len(space['bots']), 'synced_at': space['sync']['synced_at'], 'error': space['sync']['error'],
                  'socket': space['sync']['socket']} for space in answer['rooms']]
        with self.lock:
            chat = sum(agent.get('chat') is True for agent in self._all('bots'))
        return {'mode': MODE, 'version': self.version, 'helper': answer['helper'], 'bots': len(answer['mac_bots']),
                'chat_bots': chat, 'rooms': spaces}

    def team_mac_bots(self) -> list[dict]:
        with self.lock:
            return [self._agent_view(agent) for agent in self._all('bots')]

    def _agent_view(self, agent: dict) -> dict:
        """An agent record with the spaces that it is shared with. The caller holds the service lock."""
        return {'id': agent['id'], 'name': agent['name'], 'avatar': agent['avatar'], 'color': agent['color'],
                'home': agent['home'], 'folder': agent.get('folder'), 'chat': agent.get('chat') is True,
                'plugin': agent.get('plugin') is True,
                'teams': self.team_store.rooms_of(agent['id']),
                'adapter': self.gateway_bridge.connected(agent['home']),
                # An outside adapter ever polled for the home, so the runner of Coconuts takes no turn there.
                'outside': self.gateway_bridge.outside(agent['home']),
                'lacking': self.gateway_bridge.lacking_of(agent['home'])}

    def team_declare_bot(self, data: dict) -> dict:
        """Declare an agent for the agent folder that it stands for. One home has one agent, and one name one agent, because
        a tool finds an agent by its name."""
        fields = member_profile(data, NO_BOT, field='name', noun='the name of the agent')
        home = checked_home(data['home']) if 'home' in data else default_home()
        with self.transaction():
            self._check_agent(fields['name'], home)
            self._check_folder(home)
            # The agent answers in the team chat only after the step that connects it to its agent.
            agent = dict(fields, id=uid(), home=home, chat=False, archived=False, created_at=now())
            self._put('bots', agent)
            return {'bot': self._agent_view(agent)}

    def team_change_bot(self, bot_id: str, data: dict) -> dict:
        """Change the name, the avatar, the color or `chat` of an agent. The next pass writes its `bot` entry in each
        space. Only `coconuts agent connect-chat` sets `chat` true, and `disconnect-chat` sets it false. An agent whose
        chat goes off stops its running turns and queues no new trigger."""
        if 'home' in data:
            raise ServiceError(400, 'An agent keeps its agent folder. Remove the agent, then declare it again with the new '
                                    'home.')
        for flag in ('chat', 'plugin'):
            if flag in data and not isinstance(data[flag], bool):
                raise ServiceError(400, f'Give {flag} as true or false.')
        with self.transaction():
            agent = self._declared_agent(bot_id)
            agent.update(member_profile(data, agent, field='name', noun='the name of the agent'))
            if data.get('chat') is True and agent.get('chat') is not True:
                # The wait in which an outside adapter of the home can poll first begins now (gateway_bridge.began).
                self.gateway_bridge.began(agent['home'])
            for flag in ('chat', 'plugin'):
                if flag in data:
                    agent[flag] = data[flag]
            if 'folder' in data:
                folder = checked_folder(data['folder'])
                if folder != agent.get('folder'):
                    self._check_folder(folder, bot_id)
                agent['folder'] = folder
            self._check_agent(agent['name'], agent['home'], agent['id'])
            self._put('bots', agent)
            answer = {'bot': self._agent_view(agent)}
        if data.get('chat') is False:
            self._team_stop_turns(bot=bot_id)
        self.team_wake()
        return answer

    def team_remove_bot(self, bot_id: str) -> dict:
        """Remove an agent. It first stops sharing the agent with each space, as team_unshare does, in the
        same transaction. The next pass replaces its entries with `delete` entries."""
        with self.transaction():
            agent = self._declared_agent(bot_id)
            # The agent still answers, or has the mark of an earlier version. `disconnect-chat` clears both.
            if agent.get('chat') is True or agent.get('plugin') is True:
                raise ServiceError(409, CHAT_CONNECTED.format(name=agent['name']))
            for space in self.team_store.rooms_of(bot_id):
                self.team_store.unshare(space, bot_id)
            self.db.execute('DELETE FROM bots WHERE id=?', (bot_id,))
        self.team_wake()
        return {'bot': bot_id, 'removed': True}

    def _declared_agent(self, bot_id: str) -> dict:
        agent = self._team_agent(bot_id) if unicode_text(bot_id) else None
        if agent is None:
            raise ServiceError(404, 'This Mac has no agent with this ID.')
        return agent

    def _check_agent(self, name: str, home: str, bot_id: str | None = None) -> None:
        """Refuse a second agent for one home or one name. The caller holds the transaction."""
        for other in self._all('bots'):
            if other['id'] == bot_id:
                continue
            if other['home'] == home:
                raise ServiceError(409, f'The agent {other["name"]} already stands for this agent folder. An agent folder '
                                        'has one agent.')
            if other['name'].casefold() == name.casefold():
                raise ServiceError(409, f'This Mac already has an agent with the name {other["name"]}. Choose another '
                                        'name.')

    def _check_folder(self, folder: str, bot_id: str | None = None) -> None:
        if any(agent['id'] != bot_id and folder in (agent['home'], agent.get('folder'))
               for agent in self._all('bots')):
            raise ServiceError(409, 'Another agent has this folder.')

    def _home_agent(self, home: str) -> str:
        """The ID of the declared agent of a checked home, or the reason to refuse it."""
        with self.lock:
            row = self.db.execute("SELECT id FROM bots WHERE json_extract(data, '$.home')=?", (home,)).fetchone()
        if row is None:
            raise ServiceError(404, UNKNOWN_HOME)
        return row[0]

    def gateway_message(self, data: dict) -> dict:
        """POST /v1/gateway/messages: a send of the harness in a chat of the space outside a turn of Coconuts, for example the
        reply of its own turn after a background process. A send is a direct message of the agent to the person of the
        direct chat of the chat ID, while that person is in the member list (TeamTurns._team_say). Its entry ID comes
        from the message ID of the harness, so a send that the adapter repeats adds none. A message is complete, so an
        edit and a delete change nothing. The answer is `recorded: false` with a reason when the log does not have each
        part of the text. After a failure of the relay or the helper it also has `retry: true`: a repeat with the same
        message ID can write the missing parts. The sender of a cron run without a gateway repeats then, and gives the
        reason of a last failure to the harness.

        A space has no chat of people since 2026-12-04. So a plain send to the Team chat or a named chat, also an alert or
        a report that names no person, is `recorded: false` with NO_PERSON, and nothing goes to every member.

        A question for a person is a GitHub issue since 2026-12-10, so a send carries no `ask` and no `close`: a send
        with either of them is `recorded: false` with OLD_QUESTION. A step of several parts is a message in the direct
        chat, and `recorded: true` is the answer only when the log has every part."""
        home, chat, message_id = data.get('home'), parse_chat(data.get('chat_id')), data.get('message_id')
        if not isinstance(home, str) or chat is None or not isinstance(message_id, str):
            raise ServiceError(400, 'Name the home, the chat and the message.')
        space, bot_id, _, direct, thread = chat
        with self.lock:
            agent = self._team_agent(bot_id) if unicode_text(bot_id) else None
        if agent is None or agent['home'] != os.path.realpath(home):
            raise ServiceError(404, 'This chat is not a chat of an agent of this agent folder.')
        text = data.get('text')
        # Before the check of the text: an older sender gave a question or a close with no text of its own.
        if data.get('ask') is not None or data.get('close') is not None:
            return {'recorded': False, 'reason': OLD_QUESTION}
        if data.get('kind') != 'send' or not isinstance(text, str) or not text.strip():
            return {'recorded': False, 'reason': 'A message of an agent is complete. It takes no edit.'}
        with self.lock:
            room_row = self.team_store.room(space)
            answers = room_row is not None and bot_id in dict(self.team_store.answering(space))
            # A send to a person who left goes nowhere.
            gone = answers and direct is not None and (direct == room_row['member'] or (
                self._team_person(space, direct) is None and self._group(space, direct) is None))
        if not answers or room_row['state'] != ACTIVE or gone:
            return {'recorded': False, 'reason': 'The agent does not answer in this chat.'}
        if direct is None:
            return {'recorded': False, 'reason': NO_PERSON}
        pieces = parts(text)
        shown, result = 0, SAID
        for number, piece in enumerate(pieces):
            # A send outside a turn answers no message, so no request must still stand: only the agent must answer.
            # A part that the log did not take stops the send, so the chat shows no later part before it.
            result = self._team_say(space, bot_id, message_id, number, piece, request=False, direct=direct,
                                    thread=thread)
            if result != SAID:
                break
            shown += 1
        if shown == len(pieces):
            return {'recorded': True}
        answer = {'recorded': False}
        if shown:
            # `shown`: the chat shows the first parts, so a send under a new message ID would show them two times.
            answer.update(reason=f'The chat shows only {shown} of {len(pieces)} parts of this message.', shown=shown)
        elif result == SAY_FAILED:
            answer['reason'] = 'The log of the company did not take this message.'
        else:
            answer['reason'] = 'The agent does not answer in this chat.'
        if result == SAY_FAILED:
            answer['retry'] = True
        return answer

from __future__ import annotations

import contextlib
import json
import os
from pathlib import Path
import re
import threading

from .service_base import (MODE_MARK, TEAM_MODE, ServiceError, check_data_folder, encoded, now, open_store,
                           release_data_folder, take_data_folder, uid)
from .team import SCHEMA as TEAM_SCHEMA, Team, member_profile
from .team_store import unicode_text
from .view_as import ViewAs
from .bento import Bento, start_sessions
from .widgets import Widgets
from .member_files import MemberFiles
from .team_phone_github import TeamPhoneGithub
from .team_phone_push import TeamPhonePush
from .team_phones import TeamPhones
from .space_settings import SpaceSettings
from .spend import Spend
from .usage import Usage, open_turn_usage

MODE = TEAM_MODE
# The machine code of the refusal stays `team_only`, because the app reads it (refuse).
REFUSAL = 'Coconuts on this Mac does not serve this request.'
MAX_HOME = 4096
HOME = 'Give the agent folder of the agent as a full path that starts with /.'
TEAM_FOLDER = 'Give the folder of the company as a full path that starts with /.'
UNKNOWN_HOME = ('This agent folder is not the home of an agent of this Mac. Declare the agent first: coconuts agent new '
                '<name> --home <path>.')
NO_BOT = {'name': None, 'avatar': '', 'color': ''}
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
              TeamPhones, Team, Usage, Spend):
    """The one service object. server.Handler serves it with Handler._service_routes."""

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
            open_turn_usage(self.db)
        except BaseException:
            self.db.close()
            release_data_folder(self.process_lock)
            raise
        # The code that runs: a `git pull` while it runs changes the checkout, not this process.
        self.version = code_version(PROJECT)
        self.stopping = threading.Event()
        self._init_team()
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

    def refuse(self):
        raise ServiceError(503, REFUSAL, code='team_only')


    def start(self):
        self._start_team()

    def close(self):
        self.stopping.set()
        with self.questions:
            self.questions.notify_all()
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

    def team_rooms(self) -> dict:
        """Team.team_rooms with the mode, which an older Mac app and tool read."""
        return dict(super().team_rooms(), mode=MODE)

    def team_status(self) -> dict:
        """GET /v1/team/status: what this service is and how its spaces are, for a tool and for a person."""
        answer = self.team_rooms()
        spaces = [{'room': space['room'], 'name': space['name'], 'state': space['state'], 'members': len(space['members']),
                  'bots': len(space['bots']), 'synced_at': space['sync']['synced_at'], 'error': space['sync']['error'],
                  'socket': space['sync']['socket']} for space in answer['rooms']]
        return {'mode': MODE, 'version': self.version, 'helper': answer['helper'], 'bots': len(answer['mac_bots']),
                'rooms': spaces}

    def team_mac_bots(self) -> list[dict]:
        with self.lock:
            return [self._agent_view(agent) for agent in self._all('bots') if not agent.get('chat_of')]

    def _agent_view(self, agent: dict) -> dict:
        """An agent record with the spaces that it is shared with. The caller holds the service lock."""
        return {'id': agent['id'], 'name': agent['name'], 'avatar': agent['avatar'], 'color': agent['color'],
                'home': agent['home'], 'folder': agent.get('folder'),
                'teams': self.team_store.rooms_of(agent['id'])}

    def team_declare_bot(self, data: dict) -> dict:
        """Declare an agent for the agent folder that it stands for. One home has one agent, and one name one agent, because
        a tool finds an agent by its name."""
        fields = member_profile(data, NO_BOT, field='name', noun='the name of the agent')
        home = checked_home(data['home']) if 'home' in data else default_home()
        with self.transaction():
            self._check_agent(fields['name'], home)
            self._check_folder(home)
            agent = dict(fields, id=uid(), home=home, archived=False, created_at=now())
            self._put('bots', agent)
            return {'bot': self._agent_view(agent)}

    def team_change_bot(self, bot_id: str, data: dict) -> dict:
        if 'home' in data:
            raise ServiceError(400, 'An agent keeps its agent folder. Remove the agent, then declare it again with the new '
                                    'home.')
        if set(data) - {'name', 'color', 'avatar', 'folder'}:
            raise ServiceError(400, 'Change only the name, color, avatar or folder.')
        with self.transaction():
            agent = self._declared_agent(bot_id)
            agent.update(member_profile(data, agent, field='name', noun='the name of the agent'))
            if 'folder' in data:
                folder = checked_folder(data['folder'])
                if folder != agent.get('folder'):
                    self._check_folder(folder, bot_id)
                agent['folder'] = folder
            self._check_agent(agent['name'], agent['home'], agent['id'])
            self._put('bots', agent)
            answer = {'bot': self._agent_view(agent)}
        self.team_wake()
        return answer

    def team_remove_bot(self, bot_id: str) -> dict:
        """Remove an agent. It first stops sharing the agent with each space, as team_unshare does, in the
        same transaction. The next pass replaces its entries with `delete` entries."""
        with self.transaction():
            self._declared_agent(bot_id)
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

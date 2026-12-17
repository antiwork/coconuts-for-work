from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import NamedTuple

from .view_as import OTHER_SPACE
from .service_base import ServiceError, now
from .space_settings import NO_SPACE

# The content size of a widget of each family, in points, as an iPhone of 6.1 inches has it. A picture is drawn this
# wide, so a display lays itself out for the widget, and cut to this height.
SIZES = {'small': (170, 170), 'medium': (364, 170), 'large': (364, 382)}
APPEARANCES = ('light', 'dark')
TILES, BARS, ROWS, TEXT = 12, 30, 4, 80
PICTURES = 200
FOLDER = 'widget-pictures'
DRAW_SECONDS = 20
NO_DRAWING = 'This Mac cannot draw a display. Run coconuts install on the Mac.'
NOT_DRAWN = 'The display could not be drawn. Try again.'
NOT_ONE = '{!r} is not one phone member of this company. Give a member ID of coconuts member.'
STATE = re.compile(r'<script\b[^>]*\bid="display-state"[^>]*>(.*?)</script>', re.DOTALL | re.IGNORECASE)
PNG = b'\x89PNG\r\n\x1a\n'


class Picture(NamedTuple):
    content: bytes
    name: str
    type: str = 'image/png'


def _text(value, most: int = TEXT) -> str:
    """A text of a tile as a widget shows it: one line, cut with an ellipsis."""
    text = ' '.join(str(value).split()) if isinstance(value, (str, int, float)) and not isinstance(value, bool) else ''
    return text if len(text) <= most else text[:most - 1].rstrip() + '…'


def money(cost: float) -> str:
    """An amount of dollars as a tile shows it."""
    return '$0' if cost <= 0 else '<$0.01' if cost < 0.005 else f'${cost:,.2f}' if cost < 1000 else f'${int(cost + 0.5):,}'


def spend_tiles(day: dict, week: dict) -> list[dict]:
    """The tiles of the AI spend from the answers of spend.py for today and for the last 7 days."""
    def turns(total):
        free = total['no_price_turns']
        return f'{total["turns"]} turn{"" if total["turns"] == 1 else "s"}' + (f', {free} with no price' if free else '')

    def change(total, label):
        # More spend is not good, and the arrow points where the spend went.
        percent = total['change']
        return None if percent is None or percent == 0 else {'text': f'{min(abs(percent), 999)}%', 'up': percent < 0,
                                                             'rise': percent > 0, 'label': label}

    def name(chat):
        if chat['kind'] == 'work':
            return f'{chat["agent"]}: work outside a session'
        if chat['kind'] == 'coconuts':
            return 'Coconuts: titles and suggestions'
        return chat.get('title') or (chat.get('member_name') and f'{chat["agent"]} with {chat["member_name"]}') or chat['agent']
    today, seven = day['total'], week['total']
    tiles = [{'kind': 'hero', 'label': 'AI spend today', 'value': money(today['cost_usd']), 'note': turns(today),
              'delta': change(today, 'vs yesterday at this hour'),
              'bars': [{'v': bucket['cost_usd']} for bucket in week['buckets']]},
             {'kind': 'stat', 'label': 'Last 7 days', 'value': money(seven['cost_usd']), 'note': turns(seven),
              'delta': change(seven, 'vs the 7 days before')},
             {'kind': 'list', 'label': 'Where it went, 7 days', 'empty': {'title': 'No turn yet'},
              # A session whose turns have no price says so: it is never $0 (spend.py).
              'rows': [{'title': name(chat), 'detail': ('no price' if chat['no_price_turns'] >= chat['turns']
                                                        else money(chat['cost_usd'])) + ' · ' + turns(chat).split(',')[0]}
                       for chat in week['chats'] if chat['turns']]}]
    return [_tile(ident, tile) for ident, tile in zip(('today', 'week', 'chats'), tiles)]


def _patched(tile, edit):
    """A tile with the edits of its session over it (board.html, `patched`): a null takes a field away."""
    if not isinstance(edit, dict):
        return edit
    out = dict(tile) if isinstance(tile, dict) else {}
    for key, value in edit.items():
        if value is None:
            out.pop(key, None)
        else:
            out[key] = _patched(out.get(key), value)
    return out


def _numbers(tile: dict) -> list[float]:
    """The bars of a tile for a widget, BARS at most, the newest last: its `bars`, else the values of its `series`."""
    values = [bar.get('v') for bar in tile.get('bars') or [] if isinstance(bar, dict)] if isinstance(tile.get('bars'), list) \
        else [point[1] for point in tile.get('series') or [] if isinstance(point, list) and len(point) == 2] \
        if isinstance(tile.get('series'), list) else []
    return [value for value in values if isinstance(value, (int, float)) and not isinstance(value, bool)][-BARS:]


def _tile(ident: str, tile: dict) -> dict:
    """One tile as a widget gets it: the fields of board-page.md that a widget draws, and no other."""
    out = {'id': ident, 'kind': tile.get('kind') if tile.get('kind') in ('hero', 'stat', 'list') else 'stat',
           'label': _text(tile.get('label'))}
    for name in ('aside', 'value', 'unit', 'note'):
        if _text(tile.get(name)):
            out[name] = _text(tile.get(name))
    for name, allowed in (('tone', ('good', 'bad', 'calm', 'alt', 'warm')), ('note_tone', ('good', 'bad'))):
        if tile.get(name) in allowed:
            out[name] = tile[name]
    delta = tile.get('delta')
    if isinstance(delta, dict) and _text(delta.get('text')):
        up = bool(delta.get('up'))
        out['delta'] = {'text': _text(delta.get('text')), 'up': up, 'rise': bool(delta.get('rise', up)),
                        'label': _text(delta.get('label'))}
    if bars := _numbers(tile):
        out['bars'] = bars
    if out['kind'] == 'list':
        rows = [row for row in tile.get('rows') or [] if isinstance(row, dict)] if isinstance(tile.get('rows'), list) else []
        out['count'] = len(rows)
        out['rows'] = [{'title': _text(row.get('title')), 'detail': _text(row.get('detail')),
                        'urgent': bool(row.get('urgent') or row.get('late'))} for row in rows[:ROWS]]
        empty = tile.get('empty')
        if isinstance(empty, dict) and _text(empty.get('title')):
            out['empty'] = _text(empty.get('title'))
    return out


def display_of(content) -> dict | None:
    """The display that HTML holds as its script `display-state`, as a widget gets it: `{"accent", "tiles"}`, or
    None for a display with no such script or with one that does not read. `tiles` is a list (a board that an agent
    saved) or an object by ID with `order`, `edits` and `hide` (the display of a session): board.html reads both the
    same way. The object of a plain dashboard (dashboard-page.md) is read in the order of its keys."""
    found = STATE.search(content) if isinstance(content, str) else None
    try:
        data = json.loads(found.group(1)) if found else content
    except ValueError:
        return None
    tiles = data.get('tiles') if isinstance(data, dict) else None
    if isinstance(tiles, list):
        listed = [(str(number + 1), tile) for number, tile in enumerate(tiles)]
    elif isinstance(tiles, dict):
        edits = data.get('edits') if isinstance(data.get('edits'), dict) else {}
        hide = data.get('hide') if isinstance(data.get('hide'), dict) else {}
        order = data['order'] if isinstance(data.get('order'), list) else sorted(tiles)
        listed = [(ident, _patched(tiles[ident], edits[ident]) if isinstance(edits.get(ident), dict) else tiles[ident])
                  for ident in dict.fromkeys(ident for ident in order if isinstance(ident, str))
                  if isinstance(tiles.get(ident), dict) and not hide.get(ident)]
    else:
        return None
    accent = data.get('accent') if data.get('accent') in ('green', 'blue', 'violet') else ''
    return {'accent': accent, 'tiles': [_tile(ident, tile) for ident, tile in listed if isinstance(tile, dict)][:TILES]}


def drawing_tool(environment=None) -> Path | None:
    """The `coconut` tool of the coconuts command whose LaunchAgent runs this service, which draws a display, else None."""
    environment = os.environ if environment is None else environment
    helper = environment.get('COCONUT_TEAM_HELPER') or ''
    tool = Path(helper).parent / 'coconut' if helper else None
    return tool if tool and tool.parent.name == 'Helpers' and tool.is_file() else None


def draw_with_tool(html: str, width: int, height: int, scale: int, dark: bool) -> bytes:
    """The PNG of the top of a display, drawn by the tool of the coconuts command. No shell reads the arguments."""
    tool = drawing_tool()
    if tool is None:
        raise ServiceError(503, NO_DRAWING)
    with tempfile.TemporaryDirectory(prefix='coconut-widget-') as folder:
        source, picture = Path(folder) / 'index.html', Path(folder) / 'picture.png'
        source.write_text(html, encoding='utf-8')
        try:
            subprocess.run([str(tool), 'widget', 'draw', '--file', str(source), '--out', str(picture), '--width',
                            str(width), '--height', str(height), '--scale', str(scale), '--appearance',
                            'dark' if dark else 'light'], check=True, timeout=DRAW_SECONDS,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return picture.read_bytes()
        except (OSError, subprocess.SubprocessError):
            raise ServiceError(503, NOT_DRAWN) from None


class Widgets:
    """The routes of the widgets. Service mixes this class in before ViewAs."""

    # What draws a display: `(html, width, height, scale, dark) -> PNG`. A test puts its own in its place.
    widget_draw = staticmethod(draw_with_tool)
    _widget_drawing = threading.Lock()

    def _widget_sessions(self, space: str, member: str) -> dict:
        """The turns of the agents of the company that wait or run now, the oldest first. Each chat has its title:
        a chat of another member than `member` names that member. The caller holds the service lock."""
        row = self.team_store.room(space)
        names = self._phone_names(row)
        shares = self.team_store.shares(space)
        groups = self.team_store.groups
        at = '''(SELECT d.created_at FROM team_directs d WHERE d.room=t.room AND d.entry=t.entry)'''
        if groups:
            at = f'''COALESCE({at}, (SELECT g.created_at FROM team_group_messages g WHERE g.room=t.room AND g.entry=t.entry))'''
        found: dict[tuple, dict] = {}
        for bot, started, chat, since in self.db.execute(f'''SELECT t.bot, t.started, {self.team_store.trigger_chat},
                {at} FROM team_triggers t WHERE t.room=? ORDER BY t.number''', (space,)):
            kind, _, rest = chat.partition(':')
            if kind not in ('direct', 'group') or not since:
                continue
            item = found.setdefault((bot, chat), {'bot': bot, 'kind': kind, 'rest': rest, 'since': since, 'working': False})
            item['working'] = item['working'] or bool(started)
        items = []
        for item in found.values():
            share = shares.get(item['bot'])
            state = {'state': 'working' if item['working'] else 'waiting', 'since': item['since']}
            if item['kind'] == 'direct':
                owner, _, thread = item['rest'].partition(':')
                title = self.db.execute('''SELECT title FROM team_direct_threads WHERE room=? AND member=? AND bot=?
                    AND thread=?''', (space, owner, share, thread)).fetchone()
                agent = names.get(share, '')
                items.append({'kind': 'direct', 'private': False, **state, 'agent': agent,
                              'title': _text(title[0]) if title and title[0] else agent,
                              'chat': f't-{space}-{share}', 'thread': thread or 'main',
                              **({'member': owner} if owner != member else {})})
            else:
                group = self._group(space, item['rest'])
                if group is None:
                    continue
                items.append({'kind': 'group', 'private': False, **state, 'agent': names.get(share, ''),
                              'title': _text(group['name']), 'chat': group['id']})
        return {'working': sum(1 for item in items if item['state'] == 'working'),
                'waiting': sum(1 for item in items if item['state'] == 'waiting'), 'items': items}

    def _widget_spend(self, space: str, member: str, offset=None) -> dict | None:
        """The AI spend of the company for a widget: the sums of today and of the last 7 days, and their tiles. None
        while the company has `ai_spend` off. Each member of a company sees each sum (spend.py)."""
        if not self.space_feature(space, 'ai_spend'):
            return None
        day, week = (self._phone_spend(space, member, {'range': name, 'tz': offset}) for name in ('day', 'week'))
        fields = ('cost_usd', 'turns', 'no_price_turns', 'change')
        return {'today': {name: day['total'][name] for name in fields},
                'week': {name: week['total'][name] for name in fields}, 'tiles': spend_tiles(day, week)}

    def widget_glance(self, space: str, member: str, viewer: str | None = None, offset=None) -> dict:
        """What the widgets of a phone member of the company show now. With `viewer`, another member of the company
        looks in: view_as.py writes the line of the log, and the top priority is the read of the viewer, because the
        Mac read it from GitHub as that person."""
        view = {} if viewer is None else {'viewer': viewer, 'view_seconds': self._view_seen(space, viewer, member)}
        with self.lock:
            row = self.team_store.room(space)
            name = self.db.execute('SELECT name FROM team_phones WHERE room=? AND member=?', (space, member)).fetchone()
            if row is None or name is None:
                raise ServiceError(404, NO_SPACE if row is None else NOT_ONE.format(member))
            sessions = self._widget_sessions(space, member)
        at, top = now(), self.github_top(viewer or member)
        spend = self._widget_spend(space, member, offset)
        active = [{'id': 'ask:' + item['thread'], 'title': item['title']} for item in sessions['items']
                  if item.get('thread') and item['thread'] != 'main']
        fixed = {'sessions': {'kind': 'sessions', 'title': 'Active sessions', 'active': active,
                              'line': '\n'.join(item['title'] for item in active) or 'No active sessions'},
                 'top-priority': {'kind': 'top_priority', 'title': 'Top priority',
                                  'line': top.get('title', ''), 'url': top.get('url')}}
        if spend:
            fixed['spend'] = {'kind': 'spend', 'title': 'AI spend', 'display': {'tiles': spend['tiles']}}
        with self.lock:
            widgets = [dict(fixed[ident], id=ident, pinned=True, size='medium', state='ready', as_of=at)
                       if ident in fixed else self._bento_session(space, ident)
                       for ident in self.bento_of(space, member) if ident != 'spend' or spend]
        return {'room': space, 'name': row['name'], 'member': member, 'member_name': name[0], 'as_of': at,
                **view, 'widgets': widgets, 'sessions': sessions, 'top_priority': top,
                'spend': spend and {name: spend[name] for name in ('today', 'week')},
                'sizes': {size: {'width': width, 'height': height} for size, (width, height) in SIZES.items()}}

    def widget_picture(self, space: str, member: str, data: dict, viewer: str | None = None) -> Picture:
        """The picture of a display for a widget of the member: a PNG of its top in one size and one appearance."""
        if viewer is not None:
            self._view_seen(space, viewer, member)
        key, size = data.get('session'), data.get('size', 'medium')
        appearance, scale = data.get('appearance', 'light'), str(data.get('scale', '2'))
        if not isinstance(key, str) or size not in SIZES or appearance not in APPEARANCES or scale not in ('1', '2', '3'):
            raise ServiceError(400, 'Give a session ID, size (small, medium or large), appearance (light or '
                                    'dark) and scale (1, 2 or 3).')
        with self.lock:
            if self.db.execute('SELECT 1 FROM team_phones WHERE room=? AND member=?', (space, member)).fetchone() is None:
                raise ServiceError(404, NOT_ONE.format(member))
            item = self._session(space, key)
            html = json.loads(item['display']).get('html') if item['display'] else None
        if not html:
            raise ServiceError(404, 'This session has no HTML display.')
        name = hashlib.sha256('\n'.join((space, key, item['shown_at'], size, appearance, scale, html)).encode()).hexdigest()
        folder = Path(self.root) / FOLDER
        path = folder / f'{name}.png'
        # One drawing at a time: a WebKit view for each request of each widget would be many at once.
        with self._widget_drawing:
            if not folder.is_symlink() and not path.is_symlink() and path.is_file():
                os.utime(path)
                return Picture(path.read_bytes(), f'{key}.png')
            width, height = SIZES[size]
            picture = self.widget_draw(html, width, height, int(scale), appearance == 'dark')
            if not isinstance(picture, bytes) or not picture.startswith(PNG):
                raise ServiceError(503, NOT_DRAWN)
            self._widget_keep(folder, path, picture)
        return Picture(picture, f'{key}.png')

    def _widget_keep(self, folder: Path, path: Path, picture: bytes) -> None:
        """Keep a picture, readable only by this user, and drop the pictures that were asked for the longest ago over
        PICTURES. A folder that is a link keeps nothing: the picture is drawn again."""
        if folder.is_symlink():
            return
        try:
            folder.mkdir(mode=0o700, exist_ok=True)
            temporary = folder / f'.{path.name}.{os.getpid()}'
            handle = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
            with os.fdopen(handle, 'wb') as stream:
                stream.write(picture)
            os.replace(temporary, path)
            kept = sorted((item for item in folder.glob('*.png') if not item.is_symlink()),
                          key=lambda item: item.stat().st_mtime)
            for old in kept[:-PICTURES]:
                old.unlink(missing_ok=True)
        except OSError:
            return

    def _widget_member(self, space: str, wanted) -> str:
        """The member that a tool names by ID or by a name that one member has."""
        with self.lock:
            if self.team_store.room(space) is None:
                raise ServiceError(404, NO_SPACE)
            people = self.db.execute('SELECT member, name FROM team_phones WHERE room=?', (space,)).fetchall()
        named = [member for member, name in people if isinstance(wanted, str) and wanted.strip() in (member, name)]
        if len(named) != 1:
            raise ServiceError(409, NOT_ONE.format(wanted))
        return named[0]

    def _team_route(self, method: str, path: str, data: dict):
        parts = path.strip('/').split('/')[2:]
        if not self.team_phones or len(parts) not in (3, 4) or parts[0] != 'rooms' or parts[2] != 'widgets' \
                or parts[3:] not in ([], ['picture']) or method != 'GET':
            return super()._team_route(method, path, data)
        member = self._widget_member(parts[1], data.get('member'))
        return self.widget_picture(parts[1], member, data) if parts[3:] \
            else self.widget_glance(parts[1], member, offset=data.get('tz'))

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = ''):
        parts = path.strip('/').split('/')
        if len(parts) not in (5, 6) or parts[:3] != ['v1', 'team', 'rooms'] or parts[4] != 'widgets' \
                or parts[5:] not in ([], ['picture']):
            return super().phone_request(method, path, data, place, repeat)
        # The company of the phone decides.
        if parts[3] != place[0]:
            raise ServiceError(403, OTHER_SPACE)
        if method != 'GET':
            raise ServiceError(405, 'A widget only reads.')
        # `member` names another member of the company: a look into the widgets of that member, as a view of the member.
        asked = data.get('member') if isinstance(data, dict) else None
        member, viewer = (place[1], None) if asked in (None, '', place[1]) else (asked, place[1])
        if not isinstance(member, str):
            raise ServiceError(404, NOT_ONE.format(member))
        if parts[5:]:
            return self.widget_picture(place[0], member, data, viewer)
        return self.widget_glance(place[0], member, viewer, data.get('tz') if isinstance(data, dict) else None)

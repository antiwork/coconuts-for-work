from __future__ import annotations

import html
from html.parser import HTMLParser
import json
from pathlib import Path
import re

from . import company
from .pairing_link import unpadded
from .service_base import ServiceError
from .widgets import TILES

SLOT = re.compile(r'\{\{([A-Za-z_][A-Za-z_0-9]{0,63})\}\}')
LIMIT = 16 * 1024


def webhook_base(root):
    try:
        config = json.loads(company.source().read_text())
        app = config['app_updates']
        web = app['url']
        route = json.loads((Path(root) / 'tunnel/route.json').read_text())
        if (app.get('connector') and company.URL.fullmatch(web) and route['relay'] == config['relay']['url']
                and re.fullmatch('[a-f0-9]{64}', route['route']) and unpadded(route['mac_key'], 32)):
            return f"{web}/webhook/{route['route']}/{route['mac_key']}"
    except (OSError, TypeError, AttributeError, KeyError, ValueError):
        pass
    raise ServiceError(409, 'Set up the hosted connector and the phone relay of this Mac first.')


class TextSlots(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.names = []

    def handle_data(self, data):
        if not self.cdata_elem:
            self.names.extend(SLOT.findall(data))


def scalar(value):
    return type(value) in (int, float) or isinstance(value, str) and not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]', value)


def record(value, required, extra, flags, more=()):
    return (isinstance(value, dict) and not value.keys() - {required, extra, *flags, *more}
            and scalar(value.get(required)) and str(value[required]).strip()
            and all(scalar(value.get(key, '')) for key in (extra, *more))
            and all(type(value.get(key, False)) is bool for key in flags))


def fill(content, data):
    if not isinstance(data, dict):
        raise ServiceError(400, 'Send one JSON object with the named values.')
    try:
        encoded = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
        if len(encoded.encode()) > LIMIT:
            raise ServiceError(413, 'Send at most 16 KiB of widget data.')
    except (ValueError, RecursionError):
        raise ServiceError(400, 'Give valid text and finite numbers for widget data.') from None
    names = set()

    def value(name, kind='text'):
        names.add(name)
        item = data.get(name)
        if kind == 'rows':
            if not isinstance(item, list) or not all(record(row, 'title', 'detail', ('urgent', 'late'), ('note', 'url')) for row in item):
                raise ServiceError(400, f'Expected {name} to be a list of rows with title and optional detail, note, url and urgent flag.')
        elif kind == 'delta':
            if not record(item, 'text', 'label', ('up', 'rise')):
                raise ServiceError(400, f'Expected {name} to have text and optional label, up and rise flags.')
        elif not scalar(item):
            raise ServiceError(400, f'Expected {name} to be text or a number.')
        return item

    if isinstance(content, str):
        if len(content) > 1024 * 1024:
            raise ServiceError(400, 'Give self-contained HTML up to 1 MB.')
        parser = TextSlots()
        parser.feed(content)
        parser.close()
        if parser.names != SLOT.findall(content):
            raise ServiceError(400, 'Place {{name}} in HTML text only, outside tags, scripts and styles.')
        if len(parser.names) > 128:
            raise ServiceError(400, 'Use at most 128 placeholders.')
        result = SLOT.sub(lambda m: html.escape(str(value(m[1]))), content)
    else:
        tiles = content.get('tiles') if isinstance(content, dict) else None
        if not isinstance(tiles, list) or len(tiles) > TILES or not all(isinstance(t, dict) for t in tiles):
            raise ServiceError(400, f'Give HTML or up to {TILES} tiles with named values.')
        result = {**content, 'tiles': [dict(tile) for tile in tiles]}
        for tile in result['tiles']:
            for key in ('value', 'label', 'delta', 'rows'):
                field = tile.get(key)
                if isinstance(field, str) and (match := SLOT.fullmatch(field)):
                    if key == 'rows' and tile.get('kind') != 'list':
                        raise ServiceError(400, 'Give rows to a list tile.')
                    tile[key] = value(match[1], key)
    if not names:
        raise ServiceError(400, 'Name a value with {{name}} in a tile or HTML text before setting data.')
    if data.keys() != names:
        raise ServiceError(400, 'Expected exactly these data fields: ' + ', '.join(sorted(names)) + '.')
    return result, encoded

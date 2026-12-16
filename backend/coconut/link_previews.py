"""The previews of the links of a chat for the phones of the members (docs/exact.md, "Links in a chat").

A message with a web address shows a card of it under its bubbles. The phone reads a GitHub issue or pull request
itself, as the person, with its own sign-in to GitHub (exact/app.ts, `loadLinks`), so a private repository shows only to
a member who may read it. Every other address it asks this Mac, which reads the public page once and answers what a
card shows: no cookie, no sign-in and no secret goes with the read, so a page that needs a sign-in shows only its
address.

Route, for the phone of each member of the space:

- `GET /v1/link?url=<address>`: `{"url", "kind", "site", "title", "text", "image"}`. `kind` is `tweet` for a post of
  X (read from the public oEmbed of X), `mail` for Gmail (which no public read opens: the card names Gmail and opens the
  thread there), `github` for a page of github.com, else `link` (the Open Graph or the title of the page). Each value
  is plain text of at most a few hundred characters; `image` is an https address or empty. A page that does not
  answer, or that is not a web page, answers the same fields empty but `url`, `kind` and `site`: the card then shows
  the address alone.

The read goes only to a public address on port 80 or 443: a name that resolves to a loopback, private, link-local or
other reserved address is refused, also after a redirect, so a link in a chat cannot make this Mac read its own
network. The Mac keeps each answer in memory for an hour (CACHE at most) and answers each member at most PER_MINUTE new
reads a minute.
"""
from __future__ import annotations

from html import unescape
from html.parser import HTMLParser
import http.client
import ipaddress
import json
import socket
import ssl
import threading
import time
from urllib.parse import urlencode, urljoin, urlsplit

from .service_base import ServiceError
from .team_store import unicode_text

TIMEOUT = 5
MAX_BYTES = 512 * 1024
MAX_URL = 2048
REDIRECTS = 3
LIFETIME = 3600
CACHE = 500
PER_MINUTE = 60
AGENT = 'Mozilla/5.0 (compatible; Coconuts link preview)'
MAIL_HOSTS = {'mail.google.com'}
X_HOSTS = {'x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'mobile.x.com'}
OEMBED_X = 'https://publish.twitter.com/oembed'
BAD_LINK = 'Give a web address that starts with http:// or https://.'


def site_of(host: str) -> str:
    host = host.lower().removeprefix('www.')
    if host in MAIL_HOSTS:
        return 'Gmail'
    if host in {h.removeprefix('www.') for h in X_HOSTS}:
        return 'X'
    if host == 'github.com':
        return 'GitHub'
    return host


def kind_of(host: str, path: str) -> str:
    host = host.lower()
    if host in MAIL_HOSTS:
        return 'mail'
    if host in X_HOSTS and '/status/' in path:
        return 'tweet'
    if host.removeprefix('www.') == 'github.com':
        return 'github'
    return 'link'


def checked_url(value) -> tuple[str, str, str]:
    """The address, its host and its path, or a refusal 400 for anything that is not an http(s) address."""
    if not unicode_text(value) or not 0 < len(value) <= MAX_URL or any(c.isspace() for c in value):
        raise ServiceError(400, BAD_LINK)
    parts = urlsplit(value)
    if parts.scheme not in ('http', 'https') or not parts.hostname or parts.username or parts.password:
        raise ServiceError(400, BAD_LINK)
    try:
        parts.port
    except ValueError:
        raise ServiceError(400, BAD_LINK) from None
    return value, parts.hostname, parts.path


def public_address(host: str, port: int) -> str:
    """One public IP address of the host, or a refusal: a link may not make this Mac read its own network."""
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        raise LookupError(host) from None
    addresses = [info[4][0] for info in found]
    for address in addresses:
        ip = ipaddress.ip_address(address.split('%', 1)[0])
        if not ip.is_global or ip.is_multicast:
            raise PermissionError(host)
    if not addresses:
        raise LookupError(host)
    return addresses[0]


class _Pinned(http.client.HTTPSConnection):
    """An HTTPS connection to the address that `public_address` checked, with the certificate of the host."""

    def __init__(self, host: str, address: str, port: int):
        super().__init__(host, port, timeout=TIMEOUT, context=ssl.create_default_context())
        self._address = address

    def connect(self):
        sock = socket.create_connection((self._address, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


class _Plain(http.client.HTTPConnection):
    def __init__(self, host: str, address: str, port: int):
        super().__init__(host, port, timeout=TIMEOUT)
        self._address = address

    def connect(self):
        self.sock = socket.create_connection((self._address, self.port), self.timeout)


def read_public(url: str) -> tuple[str, str, bytes]:
    """GET a public address: the final address, its content type and at most MAX_BYTES of its body."""
    for _ in range(REDIRECTS + 1):
        parts = urlsplit(url)
        if parts.scheme not in ('http', 'https') or not parts.hostname:
            raise PermissionError(url)
        port = parts.port or (443 if parts.scheme == 'https' else 80)
        if port not in (80, 443):
            raise PermissionError(url)
        address = public_address(parts.hostname, port)
        connection = (_Pinned if parts.scheme == 'https' else _Plain)(parts.hostname, address, port)
        try:
            path = (parts.path or '/') + (f'?{parts.query}' if parts.query else '')
            connection.request('GET', path, headers={'User-Agent': AGENT, 'Accept': 'text/html,application/json',
                                                     'Accept-Language': 'en'})
            reply = connection.getresponse()
            if reply.status in (301, 302, 303, 307, 308) and reply.getheader('Location'):
                url = urljoin(url, reply.getheader('Location'))
                continue
            if reply.status != 200:
                raise LookupError(reply.status)
            return url, reply.getheader('Content-Type', ''), reply.read(MAX_BYTES)
        finally:
            connection.close()
    raise LookupError('redirects')


class _Meta(HTMLParser):
    """The Open Graph and Twitter tags, the description and the title of the head of a page."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ''
        self._in_title = False
        self.done = False

    def handle_starttag(self, tag, attrs):
        if self.done:
            return
        attrs = {k.lower(): (v or '') for k, v in attrs}
        if tag == 'meta':
            name = (attrs.get('property') or attrs.get('name') or '').lower()
            if name and 'content' in attrs and name not in self.meta:
                self.meta[name] = attrs['content']
        elif tag == 'title':
            self._in_title = True
        elif tag == 'body':
            self.done = True

    def handle_endtag(self, tag):
        if tag == 'title':
            self._in_title = False
        elif tag == 'head':
            self.done = True

    def handle_data(self, data):
        if self._in_title and not self.title:
            self.title = data


def clean(text: str, limit: int) -> str:
    text = ' '.join(unescape(text or '').split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'


def image_of(value: str, base: str) -> str:
    image = urljoin(base, value.strip()) if value else ''
    return image if image.startswith('https://') and len(image) <= MAX_URL else ''


def page_preview(url: str) -> dict:
    final, kind, body = read_public(url)
    if 'html' not in kind.lower():
        return {}
    charset = 'utf-8'
    if 'charset=' in kind.lower():
        charset = kind.lower().split('charset=', 1)[1].split(';')[0].strip() or 'utf-8'
    try:
        text = body.decode(charset, 'replace')
    except LookupError:
        text = body.decode('utf-8', 'replace')
    parser = _Meta()
    try:
        parser.feed(text)
    except Exception:  # noqa: BLE001 - a broken page gives what was read before the break
        pass
    meta = parser.meta
    return {'title': clean(meta.get('og:title') or meta.get('twitter:title') or parser.title, 200),
            'text': clean(meta.get('og:description') or meta.get('twitter:description') or meta.get('description'), 300),
            'image': image_of(meta.get('og:image') or meta.get('twitter:image') or '', final)}


class _Paragraph(HTMLParser):
    """The words of the first paragraph of the oEmbed HTML of a post of X."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.words: list[str] = []
        self._depth = 0
        self._seen = False

    def handle_starttag(self, tag, attrs):
        if tag == 'p' and not self._seen:
            self._depth = 1
        elif tag == 'br' and self._depth:
            self.words.append('\n')

    def handle_endtag(self, tag):
        if tag == 'p' and self._depth:
            self._depth = 0
            self._seen = True

    def handle_data(self, data):
        if self._depth:
            self.words.append(data)


def post_preview(url: str) -> dict:
    _, _, body = read_public(f'{OEMBED_X}?' + urlencode({'url': url, 'omit_script': 1, 'dnt': 'true'}))
    data = json.loads(body.decode('utf-8', 'replace'))
    if not isinstance(data, dict):
        return {}
    paragraph = _Paragraph()
    paragraph.feed(str(data.get('html') or ''))
    handle = str(data.get('author_url') or '').rstrip('/').rsplit('/', 1)[-1]
    name = clean(str(data.get('author_name') or ''), 80)
    return {'title': f'{name} @{handle}' if name and handle else name,
            'text': clean(''.join(paragraph.words), 300), 'image': ''}


def preview(url: str) -> dict:
    """What the card of one address shows. A read that fails gives the empty fields."""
    url, host, path = checked_url(url)
    kind = kind_of(host, path)
    answer = {'url': url, 'kind': kind, 'site': site_of(host), 'title': '', 'text': '', 'image': ''}
    if kind == 'mail':
        return answer
    try:
        answer.update(post_preview(url) if kind == 'tweet' else page_preview(url))
    except (OSError, LookupError, PermissionError, ValueError, http.client.HTTPException):
        pass
    return answer


class LinkPreviews:
    """`GET /v1/link` of the phones of the members."""

    def _init_team_phones(self, phones: bool) -> None:
        super()._init_team_phones(phones)
        self._links_lock = threading.Lock()
        self._links: dict[str, tuple[float, dict]] = {}
        self._links_reads: dict[str, list[float]] = {}

    def phone_request(self, method: str, path: str, data: dict, place: tuple[str, str], repeat: str = '') -> dict:
        if (method, path) != ('GET', '/v1/link'):
            return super().phone_request(method, path, data, place, repeat)
        url, _, _ = checked_url(data.get('url'))
        stamp = time.monotonic()
        with self._links_lock:
            kept = self._links.get(url)
            if kept and stamp - kept[0] < LIFETIME:
                return kept[1]
            member = place[1]
            reads = [at for at in self._links_reads.get(member, ()) if stamp - at < 60]
            if len(reads) >= PER_MINUTE:
                raise ServiceError(429, 'Too many requests. Wait one minute.')
            self._links_reads[member] = reads + [stamp]
        answer = preview(url)
        with self._links_lock:
            if len(self._links) >= CACHE:
                for old in sorted(self._links, key=lambda k: self._links[k][0])[:CACHE // 10 or 1]:
                    del self._links[old]
            self._links[url] = (stamp, answer)
        return answer

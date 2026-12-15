"""The cards of the links of a chat (backend/coconut/link_previews.py): what the Mac reads, and what it refuses."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'backend'))

from coconut import link_previews  # noqa: E402
from coconut.service import Service  # noqa: E402
from coconut.service_base import ServiceError  # noqa: E402

ROOM, ANN = 'a' * 64, '1' * 64
PAGE = (b'<html><head><title>Plain title</title><meta property="og:title" content="Acme &amp; the launch">'
        b'<meta property="og:description" content="Three plans."><meta property="og:image" content="/card.png">'
        b'</head><body>x</body></html>')


class Links(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        (Path(self.root) / 'team-phones').write_text('')
        self.service = Service(self.root, phones=True)
        self.addCleanup(self.service.close)

    def link(self, url):
        return self.service.phone_request('GET', '/v1/link', {'url': url}, (ROOM, ANN))

    def test_a_page_gives_its_open_graph_card(self):
        with mock.patch.object(link_previews, 'read_public',
                               return_value=('https://acme.example/launch', 'text/html; charset=utf-8', PAGE)) as read:
            got = self.link('https://acme.example/launch')
            self.link('https://acme.example/launch')
        self.assertEqual(got, {'url': 'https://acme.example/launch', 'kind': 'link', 'site': 'acme.example',
                               'title': 'Acme & the launch', 'text': 'Three plans.',
                               'image': 'https://acme.example/card.png'})
        # The second read of the same address comes from memory.
        self.assertEqual(read.call_count, 1)

    def test_a_post_of_x_comes_from_the_public_oembed(self):
        body = json.dumps({'author_name': 'Acme', 'author_url': 'https://twitter.com/acme',
                           'html': '<blockquote><p>Live at nine<br>today</p>&mdash; Acme</blockquote>'}).encode()
        with mock.patch.object(link_previews, 'read_public', return_value=('', 'application/json', body)) as read:
            got = self.link('https://x.com/acme/status/1')
        self.assertIn('publish.twitter.com/oembed', read.call_args[0][0])
        self.assertEqual((got['kind'], got['site'], got['title'], got['text']), ('tweet', 'X', 'Acme @acme', 'Live at nine today'))

    def test_gmail_is_never_read(self):
        with mock.patch.object(link_previews, 'read_public') as read:
            got = self.link('https://mail.google.com/mail/u/0/#inbox/abc')
        read.assert_not_called()
        self.assertEqual((got['kind'], got['site'], got['title']), ('mail', 'Gmail', ''))

    def test_only_a_web_address_is_taken(self):
        for bad in ('file:///etc/passwd', 'javascript:alert(1)', 'https://', 'https://a b.example', 'https://u:p@acme.example',
                    'x' * 3000, 7, None):
            with self.assertRaises(ServiceError) as caught:
                self.link(bad)
            self.assertEqual(caught.exception.status, 400, bad)

    def test_the_network_of_the_mac_is_never_read(self):
        for url in ('http://127.0.0.1/', 'http://localhost:80/', 'http://169.254.169.254/latest/meta-data/',
                    'http://10.0.0.1/', 'http://192.168.1.1/', 'http://[::1]/', 'http://0.0.0.0/'):
            with self.assertRaises(PermissionError, msg=url):
                link_previews.read_public(url)
        # A port other than 80 or 443 is refused before any name is looked up.
        with mock.patch.object(link_previews.socket, 'getaddrinfo') as lookup:
            with self.assertRaises(PermissionError):
                link_previews.read_public('http://acme.example:8080/')
        lookup.assert_not_called()
        # A refused read still answers the card with the address alone.
        got = self.link('http://127.0.0.1/admin')
        self.assertEqual((got['title'], got['text'], got['image']), ('', '', ''))

    def test_each_member_has_a_limit_of_new_reads(self):
        with mock.patch.object(link_previews, 'preview', side_effect=lambda url: {'url': url}):
            for n in range(link_previews.PER_MINUTE):
                self.link(f'https://acme.example/{n}')
            with self.assertRaises(ServiceError) as caught:
                self.link('https://acme.example/one-more')
            self.assertEqual(caught.exception.status, 429)
            # An address that is kept costs no read.
            self.assertEqual(self.link('https://acme.example/0'), {'url': 'https://acme.example/0'})


if __name__ == '__main__':
    unittest.main()

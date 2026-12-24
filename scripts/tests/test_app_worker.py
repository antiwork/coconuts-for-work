"""The wrangler.toml of the Worker of the updates (scripts/app.py): its address and the companies with no Mac."""
import sys
import tomllib
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app  # noqa: E402


def company(url: str, **connector) -> dict:
    return {'cloudflare_account_id': '1234567890abcdef1234567890abcdef', 'relay': {'url': 'https://relay.globex.test', 'worker': 'globex-relay'},
            'app_updates': {'url': url, 'worker': 'globex-app', **({'connector': connector} if connector else {})}}


class Settings(unittest.TestCase):
    def test_an_address_of_the_company_is_a_custom_domain_and_the_only_address(self):
        found = tomllib.loads(app.settings(company('https://work.globex.test', rate_limit='7', companies='8')))
        self.assertEqual(found['routes'], [{'pattern': 'work.globex.test', 'custom_domain': True}])
        self.assertFalse(found['workers_dev'])
        self.assertEqual([one['name'] for one in found['ratelimits']], ['MCP_LIMIT', 'START_LIMIT'])
        self.assertEqual([one['binding'] for one in found['services']], ['WIDGETS', 'RELAY'])

    def test_a_workers_dev_address_and_this_computer_have_no_route(self):
        for url in ('https://globex-app.globex.workers.dev', 'http://127.0.0.1:8799'):
            found = tomllib.loads(app.settings(company(url)))
            self.assertNotIn('routes', found)
            self.assertTrue(found['workers_dev'])
            self.assertNotIn('ratelimits', found)


if __name__ == '__main__':
    unittest.main()

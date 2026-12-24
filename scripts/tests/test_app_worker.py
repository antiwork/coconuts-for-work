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


class SignIn(unittest.TestCase):
    def test_the_worker_answers_the_sign_in_before_the_files(self):
        found = tomllib.loads(app.settings(company('https://work.globex.test', rate_limit='7')))
        self.assertIn('/signin/*', found['assets']['run_worker_first'])

    def test_the_app_shows_the_accounts_of_the_company_file_github_first(self):
        self.assertEqual(app.sign_ins(company('https://work.globex.test', rate_limit='7')), [])
        sign_in = {'name': 'Globex', 'google': {'client_id': 'b', 'domain': 'globex.test'}, 'github': {'client_id': 'a', 'organization': 'globex'}}
        self.assertEqual(app.sign_ins(company('https://work.globex.test', rate_limit='7', sign_in=sign_in)), ['github', 'google'])

    def test_the_company_file_takes_a_sign_in_and_refuses_one_with_no_organization(self):
        import copy
        import json
        import company as company_file
        schema = json.loads(company_file.SCHEMA.read_text())
        example = json.loads(company_file.EXAMPLE.read_text())
        good = copy.deepcopy(example)
        good['app_updates']['connector']['sign_in'] = {'name': 'Globex', 'github': {'client_id': 'Ov23abc', 'organization': 'globex'},
                                                        'google': {'client_id': '1-a.apps.googleusercontent.com', 'domain': 'globex.test'}}
        self.assertEqual(company_file.problems(good, schema), [])
        for change in ({'github': {'client_id': 'Ov23abc'}}, {'google': {'client_id': 'x', 'domain': 'Globex'}},
                       {'github': {'client_id': 'a', 'organization': 'globex', 'secret': 'x'}}):
            bad = copy.deepcopy(good)
            bad['app_updates']['connector']['sign_in'].update(change)
            self.assertNotEqual(company_file.problems(bad, schema), [], change)


if __name__ == '__main__':
    unittest.main()

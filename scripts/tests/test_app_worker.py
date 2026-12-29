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
        self.assertLessEqual({'/signin/*', '/connect/*', '/delete-account'}, set(found['assets']['run_worker_first']))

    def test_a_server_sells_a_plan_only_with_a_checkout_and_a_price(self):
        found, checkout = company('https://work.globex.test', rate_limit='7'), 'https://store.globex.test/checkout?product=abc'
        self.assertIsNone(app.plan(found))
        self.assertIsNone(app.plan({**found, 'monthly_price_per_user': '$9'}))
        sold = {**found, 'monthly_price_per_user': '$9', 'checkout_url': checkout}
        self.assertEqual(app.plan(sold), {'price': '$9', 'checkout': checkout, 'app': None})
        self.assertEqual(app.plan({**sold, 'bundle_ids': {'phone': 'com.globex.app'}})['app'], 'com.globex.app')
        with self.assertRaisesRegex(SystemExit, 'Give both'):
            app.plan({**found, 'checkout_url': checkout})

    def test_the_app_shows_the_accounts_of_the_company_file_github_first(self):
        self.assertEqual(app.sign_ins(company('https://work.globex.test', rate_limit='7')), [])
        sign_in = {'google': {'client_id': 'b'}, 'github': {'client_id': 'a'}}
        self.assertEqual(app.sign_ins(company('https://work.globex.test', rate_limit='7', sign_in=sign_in)), ['github', 'google'])

    def test_each_company_has_an_address_in_the_zone_beside_the_address_of_the_app(self):
        sign_in = {'addresses': 'globex.test', 'github': {'client_id': 'a'}}
        found = tomllib.loads(app.settings(company('https://app.globex.test', rate_limit='7', sign_in=sign_in)))
        self.assertEqual(found['routes'], [{'pattern': 'app.globex.test', 'custom_domain': True},
                                           {'pattern': '*.globex.test/*', 'zone_name': 'globex.test'}])
        local = tomllib.loads(app.settings(company('http://127.0.0.1:8799', rate_limit='7', sign_in=sign_in)))
        self.assertNotIn('routes', local)

    def test_the_company_file_takes_a_sign_in_and_refuses_keys_it_does_not_know(self):
        import copy
        import json
        import company as company_file
        schema = json.loads(company_file.SCHEMA.read_text())
        good = json.loads(company_file.EXAMPLE.read_text())
        good['app_updates']['connector']['sign_in'] = {'addresses': 'globex.test', 'github': {'client_id': 'Ov23abc'},
                                                        'google': {'client_id': '1-a.apps.googleusercontent.com', 'domain': 'globex.test'}}
        self.assertEqual(company_file.problems(good, schema), [])
        for change in ({'github': {'organization': 'globex'}}, {'google': {'client_id': 'x', 'domain': 'Globex'}},
                       {'github': {'client_id': 'a', 'secret': 'x'}}, {'addresses': 'https://globex.test'}):
            bad = copy.deepcopy(good)
            bad['app_updates']['connector']['sign_in'].update(change)
            self.assertNotEqual(company_file.problems(bad, schema), [], change)

    def test_the_company_file_takes_a_github_app_and_never_its_secret(self):
        import json
        import company as company_file
        schema = json.loads(company_file.SCHEMA.read_text())
        good = {'slug': 'globex-reads', 'client_id': 'Iv23abc'}
        for given, right in ((good, True), ({'slug': 'globex-reads'}, False), ({**good, 'slug': '../x'}, False), ({**good, 'private_key': 'x'}, False)):
            found = json.loads(company_file.EXAMPLE.read_text())
            found['app_updates']['connector']['github_app'] = given
            self.assertEqual(company_file.problems(found, schema) == [], right, given)


if __name__ == '__main__':
    unittest.main()

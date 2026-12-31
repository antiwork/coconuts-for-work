"""The wrangler.toml of the Worker of the updates (scripts/app.py): its address and the companies with no Mac."""
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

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
        self.assertEqual(found['browser'], {'binding': 'BROWSER'})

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
        self.assertIn('/connect/*', found['assets']['run_worker_first'])
        self.assertIn('/delete-account', found['assets']['run_worker_first'])

    def test_a_server_sells_a_plan_only_with_a_checkout_and_a_price(self):
        found, checkout = company('https://work.globex.test', rate_limit='7'), 'https://store.globex.test/checkout?product=abc'
        self.assertIsNone(app.plan(found))
        self.assertIsNone(app.plan({**found, 'monthly_price_per_user': '$9'}))
        sold = {**found, 'monthly_price_per_user': '$9', 'checkout_url': checkout}
        self.assertEqual(app.plan(sold), {'price': '$9', 'checkout': checkout, 'app': None, 'free': None})
        self.assertEqual(app.plan({**sold, 'bundle_ids': {'phone': 'com.globex.app'}})['app'], 'com.globex.app')
        for days in (0, 14):
            self.assertEqual(app.plan({**sold, 'free_days': days})['free'], days)
        for alone in ({'checkout_url': checkout}, {'free_days': 14}, {'free_days': 0, 'monthly_price_per_user': '$9'}):
            with self.assertRaisesRegex(SystemExit, 'Give both'):
                app.plan({**found, **alone})

    def test_a_plan_gives_the_app_its_price_and_lets_only_its_checkout_into_a_frame(self):
        free = {**company('https://work.globex.test', rate_limit='7'), 'site': {'url': 'https://www.globex.test'}}
        sold = {**free, 'monthly_price_per_user': '$9', 'checkout_url': 'https://store.globex.test/checkout?product=abc'}
        # A price alone is for the site: this server asks nobody to pay.
        for found, price, days, frame in ((free, '', '', "'none'"), ({**free, 'monthly_price_per_user': '$9'}, '', '', "'none'"),
                                          (sold, r'\$9', '', 'https://store.globex.test'), ({**sold, 'free_days': 14}, r'\$9', '14', 'https://store.globex.test')):
            with tempfile.TemporaryDirectory() as folder, patch('connect.bundle'), patch.object(app, 'APP', Path(folder)), \
                    patch.dict(app.os.environ, {'COCONUTS_COMPANY': 'company.json'}):
                app.env(found)
                app.worker(Path(folder), found, {})
                self.assertIn(f'EXPO_PUBLIC_COCONUTS_PRICE={price}\nEXPO_PUBLIC_COCONUTS_FREE={days}\nEXPO_PUBLIC_COCONUTS_SITE=https://www.globex.test\n',
                              (Path(folder) / '.env.local').read_text())
                self.assertIn(f"frame-ancestors 'none'; frame-src {frame}; base-uri 'none'", (Path(folder) / 'worker.js').read_text())

    def test_the_app_shows_the_accounts_of_the_company_file_github_first(self):
        self.assertEqual(app.sign_ins(company('https://work.globex.test', rate_limit='7')), [])
        sign_in = {'google': {'client_id': 'b'}, 'github': {'client_id': 'a'}}
        self.assertEqual(app.sign_ins(company('https://work.globex.test', rate_limit='7', sign_in=sign_in)), ['github', 'google'])

    def test_the_app_offers_a_personal_google_account_only_where_one_comes_in(self):
        google = {'client_id': 'b'}
        for sign_in, comes in (({'google': google}, True), ({'google': google, 'github': {'client_id': 'a'}, 'addresses': 'globex.test'}, True),
                               ({'google': {**google, 'domain': 'globex.test'}}, False), ({'github': {'client_id': 'a'}}, False), ({}, False)):
            found = company('https://work.globex.test', rate_limit='7', **({'sign_in': sign_in} if sign_in else {}))
            self.assertEqual(app.personal(found), comes, sign_in)
            with tempfile.TemporaryDirectory() as folder, patch.object(app, 'APP', Path(folder)), patch.dict(app.os.environ, {'COCONUTS_COMPANY': 'company.json'}):
                app.env(found)
                self.assertIn(f'EXPO_PUBLIC_COCONUTS_PERSONAL={"1" if comes else ""}\n', (Path(folder) / '.env.local').read_text())
        self.assertFalse(app.personal({}))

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
        good['app_updates']['connector']['github_app'] = {'client_id': 'Iv23abc', 'slug': 'coconuts-for-work'}
        self.assertEqual(company_file.problems(good, schema), [])
        for change in ({'github': {'organization': 'globex'}}, {'google': {'client_id': 'x', 'domain': 'Globex'}},
                       {'github': {'client_id': 'a', 'secret': 'x'}}, {'addresses': 'https://globex.test'}):
            bad = copy.deepcopy(good)
            bad['app_updates']['connector']['sign_in'].update(change)
            self.assertNotEqual(company_file.problems(bad, schema), [], change)


if __name__ == '__main__':
    unittest.main()

"""The company of a deployment (scripts/company.py): where it comes from, and what it puts into the files of the tools."""
import copy
import json
import os
import re
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import company  # noqa: E402

ROOT = company.ROOT


def other():
    """A company in which each value differs from the example."""
    return {
        'publisher': 'Globex Corporation',
        'apple_team_id': 'Z9Y8X7W6V5',
        'bundle_ids': {'phone': 'org.globex.work', 'exact': 'org.globex.work.exact', 'mac': 'org.globex.work.mac'},
        'cloudflare_account_id': '1234567890abcdef1234567890abcdef',
        'relay': {'url': 'https://relay.globex.test', 'worker': 'globex-relay'},
        'links': {'host': 'join.globex.test', 'zone': 'globex.test', 'worker': 'globex-links'},
        'updates': {'url': 'https://updates.globex.test', 'worker': 'globex-updates'},
        'site': {'url': 'https://work.globex.test', 'worker': 'globex-site', 'support_email': 'help@globex.test',
                 'iphone_url': 'https://apps.apple.com/app/id9876543210'},
    }


def server():
    """The file of a company that runs its own Macs with the apps of a publisher: the relay, and nothing else."""
    return {'relay': {'url': 'https://relay.globex.test'}}


def stores():
    """The pages of the apps of a company whose apps are public in both stores."""
    return {'app_store_url': 'https://apps.apple.com/app/id1122334455',
            'google_play_url': 'https://play.google.com/store/apps/details?id=org.globex.work'}


def web():
    """The updates of the app of a company (`app_updates`): at their address the same app runs in a browser."""
    return {'url': 'https://app.globex.test', 'worker': 'globex-app',
            'certificate': '-----BEGIN CERTIFICATE-----\nGlobex\n-----END CERTIFICATE-----\n'}


class Source(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root, self.home = Path(self.folder.name) / 'root', Path(self.folder.name) / 'home'
        (self.home / '.config/coconuts').mkdir(parents=True)
        self.root.mkdir()

    def source(self, environ=None):
        return company.source(environ or {}, self.root, self.home)

    def test_a_fresh_clone_has_the_example_company(self):
        self.assertEqual(self.source(), company.EXAMPLE)
        self.assertTrue(company.is_example(self.source()))

    def test_each_place_wins_over_the_next(self):
        (self.home / '.config/coconuts/company.json').write_text('{}')
        self.assertEqual(self.source(), self.home / '.config/coconuts/company.json')
        (self.root / 'company.json').write_text('{}')
        self.assertEqual(self.source(), self.root / 'company.json')
        self.assertEqual(self.source({company.ENVIRONMENT: '/somewhere/acme.json'}), Path('/somewhere/acme.json'))

    def test_a_release_refuses_the_example_company(self):
        with self.assertRaisesRegex(company.CompanyError, 'No company is set'):
            company.load(release=True, environ={company.ENVIRONMENT: str(company.EXAMPLE)})
        self.assertEqual(company.load(environ={company.ENVIRONMENT: str(company.EXAMPLE)}), company.read(company.EXAMPLE))

    def test_a_named_file_that_is_missing_fails_and_never_falls_back(self):
        with self.assertRaisesRegex(company.CompanyError, 'nothing.json'):
            company.load(environ={company.ENVIRONMENT: str(self.root / 'nothing.json')})


class Schema(unittest.TestCase):
    def problems(self, change):
        value = other()
        change(value)
        return company.problems(value, json.loads(company.SCHEMA.read_text()))

    def test_the_example_and_another_company_fit(self):
        self.assertEqual(company.read(company.EXAMPLE)['publisher'], 'Acme, Inc.')
        self.assertEqual(self.problems(lambda value: None), [])

    def test_a_wrong_file_says_what_is_wrong(self):
        self.assertEqual(self.problems(lambda value: value.pop('relay')), ['company.relay is missing'])
        self.assertEqual(self.problems(lambda value: value['links'].update(colour='red')), ['company.links.colour is not a known key'])
        self.assertIn('company.apple_team_id does not match', self.problems(lambda value: value.update(apple_team_id='short'))[0])
        self.assertIn('company.relay.url', self.problems(lambda value: value['relay'].update(url='https://relay.example/'))[0])
        for url in ('http://relay.globex.test', 'http://127.0.0.1', 'http://127.0.0.1:8797/', 'http://127.0.0.1:8797.globex.test',
                    'http://127x0.0.1:8797', 'http://127.0.0.1:8797\n'):
            self.assertIn('company.relay.url', self.problems(lambda value: value['relay'].update(url=url))[0], url)
        self.assertEqual(self.problems(lambda value: value.update(bundle_ids='one')), ['company.bundle_ids must be an object'])
        # A quote or a backslash in a value would break out of the string that render() writes.
        self.assertTrue(self.problems(lambda value: value.update(publisher='A "quoted" name')))
        # A line break at the end would break the line of $GITHUB_ENV that carries the value.
        self.assertTrue(self.problems(lambda value: value.update(publisher='Globex Corporation\n')))
        self.assertTrue(self.problems(lambda value: value.update(apple_team_id='Z9Y8X7W6V5\n')))

    def test_the_repository_names_no_beta_test_of_apple(self):
        # VISION.md, decision 14: the iPhone app is a production build. Only that decision and this test name the
        # beta service of Apple.
        word = 'test' + 'flight'
        files = subprocess.run(['git', 'ls-files', '-z'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split('\0')
        found = []
        for name in filter(None, files):
            path = ROOT / name
            if name in ('VISION.md', 'scripts/tests/test_company.py') or not path.is_file():
                continue
            try:
                text = path.read_text(encoding='utf-8')
            except UnicodeDecodeError:
                continue
            if word in text.lower():
                found.append(name)
        self.assertEqual(found, [])
        self.assertIn('**Production builds, no TestFlight.**', (ROOT / 'VISION.md').read_text())

    def test_a_store_link_is_a_page_of_its_store(self):
        self.assertEqual(self.problems(lambda value: value.update(stores=stores())), [])
        self.assertEqual(self.problems(lambda value: value.update(stores={})), [])
        self.assertEqual(self.problems(lambda value: value.update(
            stores={'app_store_url': 'https://apps.apple.com/us/app/work/id9876543210?pt=1&ct=site'})), [])
        # A link to a beta of the app is no page of a store: the site would say that the app is there.
        self.assertIn('company.stores.app_store_url does not match', self.problems(
            lambda value: value.update(stores={'app_store_url': 'https://beta.apple.com/join/Globex00'}))[0])
        self.assertIn('company.stores.google_play_url does not match', self.problems(
            lambda value: value.update(stores={'google_play_url': 'https://play.google.com/apps/internaltest/4701'}))[0])
        self.assertEqual(self.problems(lambda value: value.update(
            stores={'google_play_url': stores()['google_play_url'] + '&hl=en_US&gl=US'})), [])
        # A page of the store that is not the page of an app, and a package that is none.
        for url in ('https://apps.apple.com/garbage', 'https://apps.apple.com/us/developer/globex/id42',
                    'https://apps.apple.com/app/work', 'https://apps.apple.com/app/id'):
            self.assertIn('company.stores.app_store_url does not match', self.problems(
                lambda value: value.update(stores={'app_store_url': url}))[0], url)
        for package in ('..', 'work', 'org.9lives', 'org.globex.work&id=org.other.app', 'org.globex.work '):
            self.assertIn('company.stores.google_play_url does not match', self.problems(lambda value: value.update(
                stores={'google_play_url': f'https://play.google.com/store/apps/details?id={package}'}))[0], package)
        # A space or a line break would write a second rule into _redirects.
        for url in ('https://apps.apple.com/app/id1 https://elsewhere.test 301', 'https://apps.apple.com/app/id1\n/x /y'):
            self.assertTrue(self.problems(lambda value: value.update(stores={'app_store_url': url})), url)
        self.assertEqual(self.problems(lambda value: value.update(stores={'other_url': 'https://store.globex.test'})),
                         ['company.stores.other_url is not a known key'])

    def test_a_client_of_a_service_is_checked_too(self):
        def clients(**client):
            return lambda value: value.setdefault('app_updates', {}).setdefault('connector', {}).update(
                sources={'clients': {'https://accounts.globex.test': client}})
        good = {'client_id': 'app-1', 'scopes': {'https://mcp.globex.test/mcp': 'read'}}
        found = lambda **client: [one for one in self.problems(clients(**client)) if '.sources.' in one]
        self.assertEqual(found(**good), [])
        self.assertIn('client_id is missing', found(scopes={})[0])
        self.assertIn('secret is not a known key', found(**good, secret='x')[0])
        self.assertIn('must be a string', found(**good, ask={'prompt': 1})[0])

    def test_a_price_is_a_currency_and_an_amount(self):
        for price in ('$9', '€9.50', 'CHF 9', 'R$ 9,90'):
            self.assertEqual(self.problems(lambda value: value.update(monthly_price_per_user=price)), [], price)
        # The page says "per user per month" after it, and takes it as it is.
        for price in ('9', 'free', '$9/month', '<b>$9</b>', '$9\n', 9):
            self.assertTrue(self.problems(lambda value: value.update(monthly_price_per_user=price)), price)

    def test_a_checkout_names_one_product(self):
        for url in ('https://store.globex.test/checkout?product=abc',
                    'https://store.globex.test/checkout?product=a-b_1&option=t1%3D%3D&recurrence=monthly'):
            self.assertEqual(self.problems(lambda value: value.update(checkout_url=url)), [], url)
        for url in ('https://store.globex.test/l/abc', 'https://store.globex.test/checkout', 'http://store.globex.test/checkout?product=abc',
                    'https://store.globex.test/checkout?product=abc&option=<b>', 'https://store.globex.test/checkout?product=abc\n', 9):
            self.assertTrue(self.problems(lambda value: value.update(checkout_url=url)), url)

    def test_free_days_are_a_whole_number(self):
        for days in (0, 14):
            self.assertEqual(self.problems(lambda value: value.update(free_days=days)), [], days)
        for days in (-1, 1.5, '14', True, None):
            self.assertEqual(self.problems(lambda value: value.update(free_days=days)), [f'company.free_days must be a whole number from 0 up: {days!r}'])

    def test_a_scratch_company_has_its_relay_on_this_mac_and_makes_no_release(self):
        value = other()
        value['relay']['url'] = 'http://127.0.0.1:8797'
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'company.json'
            path.write_text(json.dumps(value))
            environ = {company.ENVIRONMENT: str(path)}
            self.assertEqual(company.load(environ=environ), value)
            for more in ({'release': True}, {'publisher': True}):
                with self.assertRaisesRegex(company.CompanyError, 'scratch company'):
                    company.load(environ=environ, **more)

    def test_a_file_that_does_not_fit_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'company.json'
            path.write_text(json.dumps({'publisher': 'Globex'}))
            with self.assertRaisesRegex(company.CompanyError, 'does not fit company.schema.json'):
                company.read(path)
            path.write_text('{')
            with self.assertRaisesRegex(company.CompanyError, 'is not JSON'):
                company.read(path)


class Render(unittest.TestCase):
    def test_the_example_company_changes_no_byte(self):
        example = company.read(company.EXAMPLE)
        for name in company.FILES:
            text = (ROOT / name).read_text()
            self.assertEqual(company.render(name, text, example), text, name)

    def test_each_worker_gets_the_values_of_the_company(self):
        links = tomllib.loads(company.render_file('links/wrangler.toml', other()))
        self.assertEqual(links['name'], 'globex-links')
        self.assertEqual(links['routes'], [{'pattern': 'https://join.globex.test/*', 'zone_name': 'globex.test'}])
        self.assertEqual(links['vars'], {
            'APP_BUNDLE_ID': 'org.globex.work', 'MAC_BUNDLE_ID': 'org.globex.work.mac', 'APPLE_TEAM_ID': 'Z9Y8X7W6V5',
            'LINKS_HOST': 'join.globex.test', 'INSTALL_URL': 'https://updates.globex.test/install'})
        self.assertEqual(links['services'], [{'binding': 'RELAY', 'service': 'globex-relay'}])
        relay = tomllib.loads(company.render_file('relay/wrangler.toml', other()))
        self.assertEqual((relay['name'], relay['account_id']), ('globex-relay', '1234567890abcdef1234567890abcdef'))
        self.assertNotIn('routes', relay)
        self.assertEqual({key: relay['vars'][key] for key in ('APP_BUNDLE_ID', 'APP_BUNDLE_IDS', 'APPLE_TEAM_ID')},
                         {'APP_BUNDLE_ID': 'org.globex.work', 'APP_BUNDLE_IDS': 'org.globex.work,org.globex.work.exact',
                          'APPLE_TEAM_ID': 'Z9Y8X7W6V5'})
        updates = tomllib.loads(company.render_file('updates/wrangler.toml', other()))
        self.assertEqual((updates['name'], updates['account_id']), ('globex-updates', '1234567890abcdef1234567890abcdef'))

    def test_no_value_of_the_example_company_is_left_in_what_a_tool_reads(self):
        for name in company.FILES:
            rendered = company.render_file(name, other())
            read_by_tool = '\n'.join(line for line in rendered.splitlines() if not line.lstrip().startswith(('#', '//')))
            self.assertNotRegex(read_by_tool.lower(), r'acme|a1b2c3d4e5|0{32}', name)

    def test_a_value_that_is_not_in_files_fails_the_render(self):
        text = (ROOT / 'updates/wrangler.toml').read_text() + '\n[vars]\nMAC_BUNDLE_ID = "com.acme.coconuts.mac"\n'
        with self.assertRaisesRegex(company.CompanyError, "still holds 'com.acme.coconuts'"):
            company.render('updates/wrangler.toml', text, other())

    def test_a_company_may_share_a_value_with_the_example(self):
        value = other()
        value['relay']['worker'] = 'acme-coconuts-relay'
        self.assertEqual(tomllib.loads(company.render_file('relay/wrangler.toml', value))['name'], 'acme-coconuts-relay')


class Commands(unittest.TestCase):
    """The commands on a copy of the files, so a test never changes a file of the checkout."""

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        for name in ('scripts/company.py', 'company.example.json', 'company.schema.json', *company.FILES):
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            (self.root / name).write_bytes((ROOT / name).read_bytes())
        self.file = self.root / 'globex.json'
        self.file.write_text(json.dumps(other()))

    def run_tool(self, *arguments, company_file=True, **environment):
        base = {key: value for key, value in os.environ.items()
                if key not in (company.ENVIRONMENT, 'GITHUB_ACTIONS', 'COCONUT_EXACT_VARIANT', 'COCONUT_EXACT_BUNDLE_ID')}
        base['HOME'] = str(self.root / 'home')
        if company_file:
            base[company.ENVIRONMENT] = str(self.file)
        return subprocess.run([sys.executable, str(self.root / 'scripts/company.py'), *arguments], capture_output=True,
                              text=True, env={**base, **environment})

    def test_check_says_where_the_company_is_from(self):
        self.assertIn(f'The company is Globex Corporation, from {self.file}', self.run_tool('check', '--release').stdout)
        fresh = self.run_tool('check', company_file=False)
        self.assertEqual(fresh.returncode, 0, fresh.stderr)
        self.assertIn('the example of company.example.json', fresh.stdout)

    def test_a_file_may_have_a_key_of_a_later_commit(self):
        self.file.write_text(json.dumps({**other(), 'play_store_id': '1234567890'}))
        result = self.run_tool('check', '--release')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('This commit does not read: play_store_id.', result.stdout)

    def test_a_release_without_a_company_fails_with_one_line(self):
        for arguments in (('check', '--release'), ('github-env',), ('render', 'updates/wrangler.toml')):
            result = self.run_tool(*arguments, company_file=False)
            self.assertEqual(result.returncode, 1, arguments)
            self.assertEqual(len(result.stderr.strip().splitlines()), 1, result.stderr)
            self.assertIn('No company is set', result.stderr)
        self.assertFalse((self.root / 'updates/wrangler.company.toml').exists())

    def test_github_masks_hide_each_value_of_the_company_and_none_of_the_example(self):
        example = company.read(company.EXAMPLE)
        mine = json.loads(json.dumps(example))
        mine['publisher'] = 'Juno Works, Inc.'
        mine['apple_team_id'] = 'JUNO123456'
        mine['relay']['url'] = 'https://push.juno.example'
        found = company.masks(mine, example)
        for text in ('Juno Works, Inc.', 'JUNO123456', 'https://push.juno.example'):
            self.assertIn(text, found)
        # A value made from two of them, as the signing identity is, hides whole, before its parts.
        whole = company.values(mine)['developer_id']
        self.assertIn(whole, found)
        self.assertLess(found.index(whole), found.index('JUNO123456'))
        self.assertEqual(company.masks(example, example), [])
        self.assertTrue(all(len(text) >= company.MASK_FROM for text in found))
        self.assertFalse(set(found) & {str(text) for text in company._leaves(example)})

    def test_the_step_of_the_company_hides_the_values_before_it_names_one(self):
        text = (ROOT / '.github/actions/company/action.yml').read_text()
        self.assertLess(text.index('company.py" github-masks'), text.index('company.py" check --release'))
        self.assertLess(text.index('company.py" github-masks'), text.index('company.py" github-env'))

    def test_github_env_names_the_signing_identity(self):
        self.assertEqual(self.run_tool('github-env').stdout.splitlines(), [
            'COMPANY_PUBLISHER=Globex Corporation', 'COMPANY_APPLE_TEAM_ID=Z9Y8X7W6V5',
            'COMPANY_DEVELOPER_ID=Developer ID Application: Globex Corporation (Z9Y8X7W6V5)'])

    def test_get_prints_one_value(self):
        self.assertEqual(self.run_tool('get', 'relay_url').stdout, 'https://relay.globex.test\n')
        self.assertEqual(self.run_tool('get', 'phone_id').stdout, 'org.globex.work\n')
        self.assertEqual(self.run_tool('get', 'nothing').returncode, 1)

    def test_render_writes_the_file_of_the_company_next_to_the_committed_one(self):
        committed = (self.root / 'links/wrangler.toml').read_bytes()
        result = self.run_tool('render', 'links/wrangler.toml')
        target = self.root / 'links/wrangler.company.toml'
        self.assertEqual(Path(result.stdout.strip()).resolve(), target.resolve())
        self.assertEqual(tomllib.loads(target.read_text())['name'], 'globex-links')
        self.assertEqual((self.root / 'links/wrangler.toml').read_bytes(), committed)

class Repository(unittest.TestCase):
    def test_the_real_company_is_not_in_the_repository(self):
        ignored = subprocess.run(['git', '-C', str(ROOT), 'check-ignore', 'company.json', 'links/wrangler.company.toml'],
                                 capture_output=True, text=True).stdout.split()
        self.assertEqual(ignored, ['company.json', 'links/wrangler.company.toml'])
        tracked = subprocess.run(['git', '-C', str(ROOT), 'ls-files', 'company.json', '*wrangler.company.toml'],
                                 capture_output=True, text=True).stdout
        self.assertEqual(tracked, '')


class ServerAndPublisher(unittest.TestCase):
    """A company that runs its own Macs with the standard app fills in the relay only. A publisher fills in each key."""

    def write(self, value):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / 'company.json'
        path.write_text(json.dumps(value))
        return path

    def test_the_file_of_a_server_fits_and_gives_the_relay(self):
        found = company.values(company.read(self.write(server())))
        self.assertEqual(found['relay_url'], 'https://relay.globex.test')

    def test_a_previous_company_file_still_works_without_a_public_route(self):
        value = other()
        value['relay']['public_pages_domain'] = 'retired.globex.test'
        self.assertEqual(company.problems(value, json.loads(company.SCHEMA.read_text())), [])
        self.assertNotIn('retired.globex.test', company.render_file('relay/wrangler.toml', value))

    def test_a_server_needs_no_key_of_an_app(self):
        self.assertEqual(company.problems(server(), json.loads(company.SCHEMA.read_text())), [])
        self.assertEqual(json.loads(company.SCHEMA.read_text())['required'], ['relay'])

    def test_a_build_says_in_one_line_what_the_file_of_a_server_lacks(self):
        path = self.write(server())
        with self.assertRaisesRegex(company.CompanyError, 'describes a server only.*bundle_ids.*site'):
            company.load(publisher=True, environ={company.ENVIRONMENT: str(path)})
        with self.assertRaisesRegex(company.CompanyError, 'no value for mac_id'):
            company.values(server())['mac_id']

    def test_the_example_and_another_company_have_each_key_of_a_publisher(self):
        self.assertEqual(company.missing_for_publisher(company.read(company.EXAMPLE)), [])
        self.assertEqual(company.missing_for_publisher(other()), [])
        self.assertIn('relay.worker', company.missing_for_publisher(server()))

    def test_the_example_company_is_known_by_its_host(self):
        self.assertTrue(company.made_up(company.read(company.EXAMPLE)))
        self.assertFalse(company.made_up(other()))
        self.assertFalse(company.made_up(server()))
        with self.assertRaisesRegex(company.CompanyError, 'example company'):
            company.refuse_example(company.read(company.EXAMPLE), 'A deploy')
        company.refuse_example(other(), 'A deploy')


class Rendered(unittest.TestCase):
    """What is built or served with the values of the company, outside of the files of the first tools."""

    def test_the_install_script_gets_the_feed_the_id_and_the_team(self):
        script = company.render_file('updates/install.sh', other())
        for line in ('UPDATES_URL="https://updates.globex.test"', 'BUNDLE_ID="org.globex.work.mac"', 'TEAM_ID="Z9Y8X7W6V5"'):
            self.assertIn(line + '\n', script)
        self.assertEqual(subprocess.run(['bash', '-n'], input=script, text=True).returncode, 0)

    def test_the_installer_keeps_retrying_a_busy_port(self):
        script = company.render_file('updates/install.sh', other()).rsplit('main "$@"', 1)[0]
        script += '''
TOOL=report
report() { echo "Why: $REASON"; }
status_field() { if [ "$SECONDS" -ge 120 ]; then echo running; else echo stopped; fi; }
sleep() { SECONDS=$((SECONDS + $1)); }
unset SECONDS
SECONDS=0
wait_for service running 900
'''
        for reason, expected in [('The service could not listen: Address already in use', 0),
                                 ('This data folder belongs to an old full Coconuts install, so Coconuts does not start here.', 1)]:
            result = subprocess.run(['bash'], input=script, text=True, capture_output=True, timeout=10,
                                    env=dict(os.environ, REASON=reason))
            self.assertEqual(result.returncode, expected, result.stderr)
            self.assertIn(reason, result.stderr if expected else result.stdout)

    def test_the_install_script_of_the_example_company_installs_nothing(self):
        with tempfile.TemporaryDirectory() as home:
            result = subprocess.run(['bash', str(ROOT / 'updates/install.sh')], capture_output=True, text=True,
                                    env={'PATH': '/usr/bin:/bin', 'HOME': home, 'COCONUT_APP_FOLDERS': home})
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stderr.strip(), 'Coconuts: This is the install script of the example company. Use the '
                             'install command of your company (docs/company.md).')
            self.assertEqual(os.listdir(home), [])

    def test_the_site_gets_the_values_of_the_company_and_the_two_files_of_a_deployment(self):
        import company_site
        with tempfile.TemporaryDirectory() as folder:
            config = company_site.build(Path(folder) / 'site', other())
            site = config.parent
            self.assertEqual(tomllib.loads(config.read_text())['name'], 'globex-site')
            self.assertIn('mailto:help@globex.test', (site / 'privacy.html').read_text())
            self.assertIn('mailto:help@globex.test', (site / 'terms.html').read_text())
            self.assertIn(f'between you and {other()["publisher"]} for', (site / 'terms.html').read_text())
            self.assertIn('mailto:help@globex.test', (site / 'index.html').read_text())
            self.assertIn('https://work.globex.test/og.jpg', (site / 'index.html').read_text())
            self.assertEqual((site / '_redirects').read_text(), '/iphone https://apps.apple.com/app/id9876543210 302\n'
                             '/install https://updates.globex.test/install 302\n')
            self.assertEqual(json.loads((site / 'server.json').read_text()), {**server(), 'links': {'host': 'join.globex.test'}})
            self.assertEqual(company.read(site / 'server.json')['relay'], server()['relay'])
            for name in ('index.html', 'privacy.html', 'terms.html', '_redirects', 'server.json', 'wrangler.toml'):
                self.assertNotIn('acme', (site / name).read_text().lower().replace('acme.workcoconut', ''), name)

    def test_the_site_shows_a_store_only_for_a_company_with_its_link(self):
        import company_site
        app_store, google_play = 'href="/iphone">Download on the App Store</a>', 'href="/android">Get it on Google Play</a>'
        # The page itself hides the words about Android next to the button of Google Play (`.too`).
        coming = 'iPhone <span class="too">and Android </span>apps are coming soon.'
        sections = [f'id="{name}"' for name in ('main', 'film', 'teams', 'need', 'get')]

        def shown(page):
            """What a browser reads: the page without its comments, line by line."""
            return [line for line in re.sub(r'<!--.*?-->', '', page, flags=re.DOTALL).splitlines() if line.strip()]
        # The committed page is the one of the example company, with no app in a store: it names no store, sends
        # nobody to /iphone, and says only that the apps are coming soon: nothing of a review or a test.
        committed = '\n'.join(shown((ROOT / 'site/index.html').read_text()))
        self.assertNotRegex(committed, 'App Store|Google Play|/android|/iphone|qr.svg|not public yet')
        with tempfile.TemporaryDirectory() as folder:
            def build(name, **more):
                site = company_site.build(Path(folder) / name, {**other(), **more}).parent
                page = (site / 'index.html').read_text()
                # No part is left for a browser to skip, and no mark of one. Each section is still there.
                for file in ('index.html', 'privacy.html', 'terms.html'):
                    self.assertNotRegex((site / file).read_text(), r'(app-store|google-play|web-app|price)(:|-->)', (name, file))
                self.assertEqual([section for section in sections if page.count(section) != 1], [], name)
                # Each address of the page leads somewhere: a file, a redirect, a place on the page.
                redirects = (site / '_redirects').read_text()
                routes = {'/', '/privacy', '/terms'} | {line.split()[0] for line in redirects.splitlines()}
                for file in ('index.html', 'privacy.html', 'terms.html'):
                    text = (site / file).read_text()
                    named = set(re.findall(r'(?:src|srcset|href)="(/[^"#]*)"', text)) - routes
                    self.assertEqual([path for path in sorted(named) if not (site / path[1:]).is_file()], [], (name, file))
                    places = set(re.findall(r'href="#([^"]+)"', text))
                    self.assertEqual([place for place in sorted(places) if f'id="{place}"' not in text], [], (name, file))
                return page, redirects
            # The example company has an app in a browser (`app_updates`) and no store link, and so has this company.
            page, redirects = build('web', app_updates=web())
            self.assertEqual('\n'.join(shown(page)), committed.replace('https://www.acme.example', 'https://work.globex.test').replace('support@acme.example', 'help@globex.test'))
            self.assertNotIn('/android', redirects)
            page, redirects = build('none')
            self.assertNotRegex(page, 'App Store|Google Play|/android|/iphone|qr.svg')
            self.assertEqual(page.count(coming), 2)
            self.assertNotIn('/android', redirects)
            page, redirects = build('both', stores=stores())
            self.assertEqual((page.count(app_store), page.count(google_play), page.count('qr.svg')), (3, 3, 0))
            self.assertNotIn(coming, page)
            # /iphone follows the app into the store.
            self.assertEqual(redirects, '/iphone https://apps.apple.com/app/id1122334455 302\n'
                             '/android https://play.google.com/store/apps/details?id=org.globex.work 302\n'
                             '/install https://updates.globex.test/install 302\n')
            page, redirects = build('android', stores={'google_play_url': stores()['google_play_url']})
            self.assertEqual((page.count(google_play), page.count(coming)), (3, 2))
            self.assertIn('body:has(.play) .too { display: none; }', page)
            self.assertEqual(page.count('<a class="button quiet play" href="/android">'), 1)
            self.assertNotRegex(page, 'App Store|/iphone|qr.svg')
            self.assertTrue(redirects.startswith('/iphone https://apps.apple.com/app/id9876543210 302\n/android '))
            page, redirects = build('iphone', stores={'app_store_url': stores()['app_store_url']})
            self.assertEqual((page.count(app_store), page.count('qr.svg')), (3, 0))
            self.assertNotRegex(page, 'Google Play|/android|coming soon')
            self.assertNotIn('/android', redirects)
            # A link to the app of another company is refused: Google Play shows an app by its package.
            with self.assertRaisesRegex(company.CompanyError, 'names the package org.other.app'):
                build('other', stores={'google_play_url': 'https://play.google.com/store/apps/details?id=org.other.app'})

    def test_the_site_says_log_in_only_for_a_company_whose_app_runs_in_a_browser(self):
        import company_site
        log_in, start = 'href="/app">Log in</a>', '<a class="button" href="/app">Start in your browser</a>'

        def shown(page):
            """What a person reads: the page without its comments and without its styles."""
            return re.sub(r'<!--.*?-->|<style>.*?</style>', '', page, flags=re.DOTALL)
        with tempfile.TemporaryDirectory() as folder:
            # `app_updates.url` is where the Worker of the updates serves the app to a browser (scripts/app.py).
            site = company_site.build(Path(folder) / 'web', {**other(), 'app_updates': web(), 'stores': stores()}).parent
            page = (site / 'index.html').read_text()
            # "Log in" stands in the top and in the foot. The first button of the page starts in the browser, and so
            # does the one at the end of the film.
            self.assertEqual((page.count(log_in), page.count(start)), (2, 2))
            self.assertEqual(re.search(r'<a class="button"[^>]*>[^<]*</a>', page[page.index('<main'):]).group(), start)
            self.assertIn(log_in, page[page.index('<header'):page.index('</header>')])
            # /app follows the app to that address. It stands after the stores and before /install.
            self.assertEqual((site / '_redirects').read_text(), '/iphone https://apps.apple.com/app/id1122334455 302\n'
                             '/android https://play.google.com/store/apps/details?id=org.globex.work 302\n'
                             '/app https://app.globex.test 302\n/install https://updates.globex.test/install 302\n')
            # A company without `app_updates` has no app in a browser: the page has no such link and speaks of no
            # browser, and the site has no /app.
            for name, more in (('none', {}), ('stores', {'stores': stores()})):
                site = company_site.build(Path(folder) / name, {**other(), **more}).parent
                page = shown((site / 'index.html').read_text())
                self.assertNotRegex(page, 'Log in|"/app"|your browser', name)
                self.assertIn('Run your own server', page, name)
                self.assertNotRegex((site / '_redirects').read_text(), r'(?m)^/app ', name)
        # The retired Mac service: a new person never meets it, and the privacy page keeps one section for old ones.
        committed = shown((ROOT / 'site/index.html').read_text())
        self.assertEqual((committed.count(log_in), committed.count(start)), (2, 2))
        self.assertNotRegex(committed, r'(?i)\bMac\b|/install|coconuts setup|member invite|bento|relay|resize')
        self.assertEqual(company_site.web_app(company.read(company.EXAMPLE)), 'https://coconuts-app-updates.acme.example')

    def test_the_site_names_a_price_only_for_a_company_with_one(self):
        import company_site

        def built(**more):
            with tempfile.TemporaryDirectory() as folder:
                return (company_site.build(Path(folder) / 'site', {**other(), **more}).parent / 'index.html').read_text()
        priced, bare = built(monthly_price_per_user='€9.50'), built()
        price, none = '€9.50 per user per month.', 'Coconuts charges nothing today.'

        def rest(page):
            """The page without its two places for a price: the line below the first button, and the part `need`."""
            page = page.replace(f'      <p class="fine">{price}</p>\n', '')
            return re.sub(r'<section [^>]*id="need".*?</section>', '', page, flags=re.DOTALL)
        self.assertEqual((priced.count(price), priced.count(none)), (2, 0))
        for page in (priced, bare):
            self.assertIn('<h3>Free on your own server.</h3>', page)
        self.assertEqual((bare.count(none), 'per user' in bare), (1, False))
        # No more of the page differs.
        self.assertEqual(rest(priced), rest(bare))

    def test_the_terms_and_the_privacy_page_speak_of_payments_only_for_a_company_with_a_price(self):
        import company_site
        with tempfile.TemporaryDirectory() as folder:
            for more in ({'monthly_price_per_user': '€9.50'}, {}):
                site = company_site.build(Path(folder) / 'site', {**other(), **more}).parent
                terms, privacy = ((site / name).read_text() for name in ('terms.html', 'privacy.html'))
                found = ['<h2>Paying for our server</h2>' in terms, 'Our server costs €9.50 per user' in terms,
                         terms.count('mailto:help@globex.test') == 2, '<h2>Payments</h2>' in privacy]
                self.assertEqual(found, [bool(more)] * 4)
                self.assertNotRegex(terms + privacy, r'\{price\}|acme')
        for name in ('terms.html', 'privacy.html'):
            page = (ROOT / 'site' / name).read_text()
            with self.assertRaisesRegex(company.CompanyError, f'site/{name} has a part with a mark that is missing'):
                company_site.page_parts(name, page.replace(':price-->', ''), other())

    def test_a_page_that_lost_a_mark_of_a_part_fails_the_build(self):
        import company_site
        page = (ROOT / 'site/index.html').read_text()
        # A page with no part for a switch: each of its parts is gone, marks and lines.
        for name in ('google-play', 'web-app', 'price'):
            gone = re.sub(rf'(?ms)^<!--{name}(:|-->)\n.*?^(:{name}-->|<!--/{name}-->)\n', '', page)
            with self.assertRaisesRegex(company.CompanyError, f'has no part for {name}'):
                company_site.page_parts('index.html', gone, other())
        # One lost mark would let the next part of the same name end the first, and cut the page between them.
        for mark in ('<!--app-store:', ':app-store-->', '<!--google-play:', ':google-play-->', '<!--no-app-store-->',
                     '<!--/no-app-store-->', '<!--web-app-->', '<!--/web-app-->', '<!--no-web-app:',
                     ':no-web-app-->'):
            self.assertIn(mark, page)
            for lost in (page.replace(mark, '', 1), ''.join(page.rsplit(mark, 1))):
                for more in ({}, {'stores': stores()}, {'app_updates': web()}):
                    with self.assertRaisesRegex(company.CompanyError, 'a mark that is missing', msg=mark):
                        company_site.page_parts('index.html', lost, {**other(), **more})
        both = {**other(), 'stores': stores(), 'app_updates': web()}
        # Two parts that cross: the close of the first stands after the open of the second.
        crossed = page.replace(':app-store-->\n<!--google-play:\n', '<!--google-play:\n:app-store-->\n', 1)
        self.assertNotEqual(crossed, page)
        # A part inside another, and a mark with other text on its line.
        nested = page.replace('<!--google-play:\n', '<!--google-play:\n<!--web-app-->\n', 1)
        beside = page.replace('<!--web-app-->\n', '  <!--web-app-->\n', 1)
        for damaged in (crossed, nested, beside):
            for value in (other(), both):
                with self.assertRaisesRegex(company.CompanyError, 'a mark that is missing or misplaced'):
                    company_site.page_parts('index.html', damaged, value)
        # A link that lost both marks would stay for a company without the web app.
        first = page.index('<!--web-app-->\n')
        bare = page[:first] + page[first:].replace('<!--web-app-->\n', '', 1).replace('<!--/web-app-->\n', '', 1)
        with self.assertRaisesRegex(company.CompanyError, 'has href="/app" outside the parts of web-app'):
            company_site.page_parts('index.html', bare, other())
        # So would the place of a price, for a company without one. A price in the words of the page is not the one of
        # the company.
        with self.assertRaisesRegex(company.CompanyError, 'has {price} outside the parts of price'):
            company_site.page_parts('index.html', page + '{price}', other())
        with self.assertRaisesRegex(company.CompanyError, 'has no {price} in the parts of price'):
            company_site.page_parts('index.html', page.replace('{price}', '€7'), {**other(), 'monthly_price_per_user': '€9.50'})

    def test_the_site_is_not_deployed_with_an_app_where_nobody_can_start(self):
        import company_site
        from unittest import mock
        for connector, code in (({}, 1), ({'claude': 'https://claude.ai/callback'}, 1), ({'companies': '12002'}, 0), ({'sign_in': {'google': {}}}, 0)):
            value = {**other(), 'app_updates': {**web(), 'connector': connector}}
            with self.subTest(connector), tempfile.TemporaryDirectory() as folder, \
                    mock.patch.object(company_site.companies, 'load', return_value=value), \
                    mock.patch.object(company_site.subprocess, 'run', return_value=mock.Mock(returncode=0)) as run, \
                    mock.patch('sys.stdout'), mock.patch('sys.stderr') as error:
                self.assertEqual(company_site.main(['deploy', '--output', folder + '/site']), code)
                self.assertEqual(run.called, code == 0)
                self.assertEqual('Nobody can start a company' in str(error.mock_calls), code == 1)

    def test_the_web_app_and_the_redirects_take_only_what_works(self):
        import company_site
        # The app pairs in a browser only at an HTTPS host with no port. The site is no place for it.
        for url in ('http://app.globex.test', 'https://:', 'https://app.globex.test:70000', 'https://app.globex.test:8443',
                    'https://APP.globex.test', 'https://app.globex.test/path', 'https://work.globex.test'):
            with self.assertRaisesRegex(company.CompanyError, 'app_updates.url is', msg=url):
                company_site.web_app({**other(), 'app_updates': {**web(), 'url': url}})
        self.assertEqual(company_site.web_app({**other(), 'app_updates': {**web(), 'url': 'http://127.0.0.1:8799'}}),
                         'http://127.0.0.1:8799')
        value = {**other(), 'app_updates': web()}
        # A page with no line break at its end still gets one rule on each line.
        self.assertEqual(company_site.redirects('/iphone https://apps.apple.com/app/id1 302', value),
                         '/iphone https://apps.apple.com/app/id1 302\n/app https://app.globex.test 302\n'
                         '/install https://updates.globex.test/install 302\n')
        with self.assertRaisesRegex(company.CompanyError, 'two redirects for /app'):
            company_site.redirects('/app https://elsewhere.test 302\n', value)
        self.assertEqual(set(company_site.STORES), {'app-store', 'google-play'})
        self.assertEqual(company_site.PARTS, ('app-store', 'google-play', 'web-app', 'price'))
        with self.assertRaisesRegex(company.CompanyError, 'no rule that Cloudflare takes'):
            company_site.redirects('/iphone https://apps.apple.com/app/id1?' + 'a' * 1000 + ' 302\n', value)


    def test_the_site_shows_the_examples_of_a_company_all_of_them_or_none(self):
        import company_site
        committed = (ROOT / 'site/index.html').read_text()
        kinds = {}
        for place in company_site.PLACE.finditer(committed):
            kinds.setdefault(place['key'], set()).add(place['kind'])
        # A build can fill each example of the committed page, and the page says that they are examples.
        self.assertEqual(len(company_site.PLACE.findall(committed)),
                         company_site.SCRIPT.sub('', committed).count('data-ex'))
        for place in company_site.PLACE.finditer(committed):
            self.assertTrue(company_site.HOLDS[place['kind']].fullmatch(place['old']), place['key'])
        self.assertIn('data-ex="home.note">Three people of a made\u2011up company, with sample data.</figcaption>', committed)
        values = {key: [3, 0, 12] if '-bars' in found else f'<{key}> & more' for key, found in kinds.items()}
        faces = sorted(f'faces/{path.name}' for path in (ROOT / 'site/faces').iterdir())
        self.assertTrue(faces)

        def built(values, pictures=faces, named='mine', link=None):
            with tempfile.TemporaryDirectory() as folder:
                mine = Path(folder) / 'mine'
                (mine / 'faces').mkdir(parents=True)
                (mine / 'examples.json').write_text(json.dumps(values))
                for name in pictures:
                    (mine / name).write_bytes(name.encode())
                if link:
                    (mine / link).unlink()
                    (mine / link).symlink_to(ROOT / 'site' / link)
                site = {**other()['site'], **({'examples': named} if named else {})}
                # A build that is refused leaves the site of the build before as it was.
                last = Path(folder) / 'site/last'
                last.parent.mkdir()
                last.write_text('the build before')
                try:
                    found = company_site.build(last.parent, {**other(), 'site': site}, Path(folder)).parent
                except company.CompanyError:
                    self.assertEqual([path.name for path in last.parent.iterdir()], ['last'])
                    raise
                self.assertFalse(last.exists())
                return (found / 'index.html').read_text(), [(found / name).read_bytes() for name in faces]
        page, pictures = built(values)
        self.assertIn('data-ex="home.note">&lt;home.note&gt; &amp; more</figcaption>', page)
        self.assertIn('data-ex-bars="film.a.bars"><i style="height:25%"></i><i style="height:2%"></i>'
                      '<i style="height:100%"></i></div>', page)
        self.assertEqual(pictures, [name.encode() for name in faces])
        # Nothing else of the page changes, and a company without the key keeps the page and the faces of site/.
        plain, made_up = built(values, named=None)
        self.assertEqual(company_site.PLACE.sub('', page), company_site.PLACE.sub('', plain))
        self.assertIn('of a made\u2011up company, with sample data.</figcaption>', plain)
        self.assertEqual(made_up, [(ROOT / 'site' / name).read_bytes() for name in faces])
        for wrong, said in (
                ({key: value for key, value in values.items() if key != 'film.ask'}, 'no value for film.ask'),
                ({**values, 'home.9.name': 'Nobody'}, 'no place in site/index.html: home.9.name'),
                ({**values, 'film.a.bars': '3, 0, 12'}, 'film.a.bars takes a list'),
                ({**values, 'film.a.bars': [3, -1]}, 'film.a.bars takes a list'),
                ({**values, 'film.a.bars': [3, float('inf')]}, 'film.a.bars takes a list'),
                ({**values, 'film.a.bars': [1.5, 10 ** 400]}, 'film.a.bars takes a list'),
                ({**values, 'film.a.bars': [1] * 61}, 'film.a.bars takes a list'),
                ({**values, 'home.note': ['a']}, 'home.note takes a text'),
                ({**values, 'home.note': True}, 'home.note takes a text'),
                (list(values), 'is no object')):
            with self.assertRaisesRegex(company.CompanyError, said):
                built(wrong)
        # The folder holds each face and no other file: a made-up face never stands beside a name of the company.
        for wrong, said in ((faces[1:], faces[0]), ([*faces, 'faces/more.webp'], 'faces/more.webp'),
                            ([*faces, 'index.html'], 'index.html')):
            with self.assertRaisesRegex(company.CompanyError, f'nothing else: {said}'):
                built(values, wrong)
        # A link is refused: it would put a file from another place on the site.
        with self.assertRaisesRegex(company.CompanyError, f'holds a link.*: {faces[0]}\\.$'):
            built(values, link=faces[0])
        with self.assertRaisesRegex(company.CompanyError, 'examples.json: No such file'):
            built(values, named='other')
        # An example that is written in another way than PLACE is one that no build could fill.
        for lost in ('<p data-ex="a" class="n">1</p>', '<p data-ex="a"><p>1</p></p>', '<p data-ex-more="a">1</p>',
                     '<p data-ex="a">1 <b>of 2</b></p>', '<p data-ex-bars="a"><i></i></p>'):
            with self.assertRaisesRegex(company.CompanyError, 'an example that no build can fill'):
                company_site.page_examples(lost, {'a': 1})
        self.assertEqual(company_site.page_examples('<p class="bars" data-ex-bars="a"><i style="height:9%"></i></p>', {'a': []}),
                         '<p class="bars" data-ex-bars="a"></p>')

    def test_the_first_page_reads_live_values_only_for_a_company_with_their_address(self):
        import company_site
        committed = (ROOT / 'site/index.html').read_text()
        site = {**other()['site'], 'examples': 'mine'}
        self.assertEqual(committed.count(company_site.LIVE), 1)
        self.assertEqual(company_site.page_live(committed, {**other(), 'site': site}), committed)
        live = company_site.page_live(committed, {**other(), 'site': {**site, 'live': '/live.json'}})
        self.assertEqual(live, committed.replace('<body>', '<body data-live="/live.json">'))
        with self.assertRaisesRegex(company.CompanyError, 'site.live needs site.examples'):
            company_site.page_live(committed, {**other(), 'site': {**other()['site'], 'live': '/live.json'}})
        with self.assertRaisesRegex(company.CompanyError, 'does not hold one <body>'):
            company_site.page_live('<body class="a">', {**other(), 'site': {**site, 'live': '/live.json'}})
        pattern = json.loads((ROOT / 'company.schema.json').read_text())['properties']['site']['properties']['live']['pattern']
        for good in ('/live.json', '/a/live.json', 'https://live.globex.test/board.json'):
            self.assertRegex(good, pattern)
        for bad in ('//elsewhere.test/live.json', 'live.json', 'http://globex.test/a', '/a"onload="b', '/../a',
                    'https://globex.test', 'javascript:alert(1)'):
            self.assertNotRegex(bad, pattern)

    def test_the_site_of_the_example_company_is_never_deployed(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/company_site.py'), 'deploy', '--output',
                                 str(Path(tempfile.mkdtemp()) / 'site')], capture_output=True, text=True,
                                env={**os.environ, company.ENVIRONMENT: str(company.EXAMPLE)})
        self.assertEqual(result.returncode, 1)
        self.assertIn('example company', result.stderr)


if __name__ == '__main__':
    unittest.main()

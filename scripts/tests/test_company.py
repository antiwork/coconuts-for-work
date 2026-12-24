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
        'mac': {'label_prefix': 'org.globex.work.run', 'sparkle_public_key': 'mJ8dBqY1sLk0u2bq6x8WcT1mZp3n9Jr4Hq5eV7aKf0E='},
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

    def test_each_release_workflow_loads_the_company_before_it_builds(self):
        for name in ('mac-release.yml',):
            text = (ROOT / '.github/workflows' / name).read_text()
            self.assertIn('uses: ./.github/actions/company', text, name)
            self.assertIn('json: ${{ secrets.COCONUTS_COMPANY_JSON || vars.COCONUTS_COMPANY_JSON }}', text, name)
            self.assertNotIn('json: ${{ vars.COCONUTS_COMPANY_JSON }}', text, name)
            jobs = text[text.index('\njobs:'):]
            builds = [jobs.index(build) for build in ('mac_command.py build',) if build in jobs]
            self.assertLess(jobs.index('uses: ./.github/actions/company'), min(builds), name)

    def test_each_job_that_reads_a_value_of_the_company_loads_it_first(self):
        # The feed that the plan of a Mac release reads is a value of the company.
        for name, reads in (('mac-release.yml', 'mac_feed.py latest-build'),):
            jobs = (ROOT / '.github/workflows' / name).read_text()
            jobs = jobs[jobs.index('\njobs:'):]
            self.assertLess(jobs.index('uses: ./.github/actions/company'), jobs.index(reads), name)


def run_python(program, cwd, **environment):
    """A script of an install, as its own process with a scratch HOME."""
    return subprocess.run([sys.executable, '-c', program], cwd=cwd, capture_output=True, text=True,
                          env={'PATH': os.environ['PATH'], **environment})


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
        with self.assertRaisesRegex(company.CompanyError, 'describes a server only.*bundle_ids.*mac'):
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


class Readers(unittest.TestCase):
    """The service, host.py and the Swift code read the company without scripts/company.py. Each has the example
    company as its fallback, and the three agree with company.example.json."""

    def test_each_fallback_is_the_example_company(self):
        example = company.read(company.EXAMPLE)
        sys.path.insert(0, str(ROOT / 'backend'))
        from coconut import company as service
        import host
        self.assertEqual(service.EXAMPLE['relay'], {'url': example['relay']['url']})
        self.assertEqual(host.EXAMPLE_COMPANY, {'label_prefix': example['mac']['label_prefix'], 'relay': example['relay']['url']})
        swift = (ROOT / 'mac/Sources/CoconutKit/Company.swift').read_text()
        for value in (example['bundle_ids']['mac'], example['mac']['label_prefix'], example['relay']['url']):
            self.assertIn(f'"{value}"', swift)

    def install(self, value=None):
        """A folder with the layout of an install: the scripts, the service reader and, with a value, a company file."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name) / 'install'
        for name in ('scripts/host.py', 'backend/coconut/company.py', 'company.example.json'):
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes((ROOT / name).read_bytes())
        (root / 'backend/coconut/__init__.py').write_text('')
        if value is not None:
            (root / 'company.json').write_text(json.dumps(value))
        return root

    def host(self, root, **environment):
        result = run_python('import host, json; print(json.dumps([host.LOGIN_ITEM_LABEL, host.TUNNEL_LABEL, host.deployment()]))',
                            root / 'scripts', HOME=str(root.parent), **environment)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def service(self, root):
        result = run_python('from coconut import company; import json; print(json.dumps([company.relay_url("."), '
                            'company.made_up(), company.describe(".")]))',
                            root / 'backend', HOME=str(root.parent))
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_an_install_reads_the_company_file_of_its_folder(self):
        root = self.install(other())
        self.assertEqual(self.host(root), ['org.globex.work.run.service', 'org.globex.work.run.tunnel',
                                           {'label_prefix': 'org.globex.work.run', 'relay': 'https://relay.globex.test', 'example': False}])
        relay, example, line = self.service(root)
        self.assertEqual((relay, example), ('https://relay.globex.test', False))
        self.assertIn('The relay is https://relay.globex.test.', line)

    def test_an_install_without_a_file_is_the_example_company(self):
        root = self.install()
        labels = self.host(root)
        self.assertEqual(labels[0], 'com.acme.coconuts.login.service')
        self.assertTrue(labels[2]['example'])
        relay, example, line = self.service(root)
        self.assertEqual((relay, example), ('https://coconuts-relay.acme.example', True))
        self.assertIn('this is the example company', line)

    def test_a_file_that_is_wrong_gives_the_example_company_and_the_service_says_why(self):
        root = self.install()
        (root / 'company.json').write_text('{"relay": {"url": "ftp://nothing"}}')
        self.assertTrue(self.host(root)[2]['example'])
        self.assertIn('is not a company file', self.service(root)[2])

    def test_the_named_file_wins_for_the_host_script_of_an_update(self):
        # scripts/deploy.py runs the host.py of the new package while the folder has no company file yet.
        root = self.install()
        path = root.parent / 'package-company.json'
        path.write_text(json.dumps(other()))
        self.assertEqual(self.host(root, COCONUTS_COMPANY=str(path))[0], 'org.globex.work.run.service')

    def test_a_server_file_has_the_relay_and_the_labels_of_no_app(self):
        labels = self.host(self.install(server()))
        self.assertEqual(labels[2], {'label_prefix': 'com.acme.coconuts.login', 'relay': 'https://relay.globex.test', 'example': False})

    def test_the_example_company_gets_no_login_service(self):
        root = self.install()
        result = subprocess.run([sys.executable, str(root / 'scripts/host.py'), 'install-service'], capture_output=True,
                                text=True, env={'PATH': os.environ['PATH'], 'HOME': str(root.parent)})
        self.assertEqual(result.returncode, 1)
        self.assertEqual(len(result.stderr.strip().splitlines()), 1, result.stderr)
        self.assertIn('example company', result.stderr)
        self.assertFalse((root.parent / 'Library').exists())


class Install(unittest.TestCase):
    """scripts/deploy.py: which package may become the Coconuts of a Mac."""

    def setUp(self):
        import deploy
        self.deploy = deploy
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)

    def package(self, value):
        files = {} if value is None else {'company.json': json.dumps(value).encode()}
        return self.deploy.Package(files=files, hashes={}, package_id='0' * 64)

    def test_a_package_of_the_example_company_never_installs(self):
        example = company.read(company.EXAMPLE)
        with self.assertRaisesRegex(self.deploy.DeployError, 'example company'):
            self.deploy.check_company(self.package(example), self.root)

    def test_a_package_without_a_company_file_is_refused(self):
        with self.assertRaisesRegex(self.deploy.DeployError, 'no company file'):
            self.deploy.check_company(self.package(None), self.root)

    def test_a_package_of_a_company_installs_and_updates_its_own_install(self):
        self.deploy.check_company(self.package(other()), self.root)
        (self.root / 'company.json').write_text(json.dumps(other()))
        self.deploy.check_company(self.package(other()), self.root)

    def test_a_package_of_another_company_never_replaces_an_install(self):
        (self.root / 'company.json').write_text(json.dumps(other()))
        third = copy.deepcopy(other())
        third['mac']['label_prefix'] = 'com.initech.work'
        with self.assertRaisesRegex(self.deploy.DeployError, 'another company'):
            self.deploy.check_company(self.package(third), self.root)

    def test_a_company_may_move_its_relay_with_an_update(self):
        (self.root / 'company.json').write_text(json.dumps(other()))
        moved = copy.deepcopy(other())
        moved['relay']['url'] = 'https://relay2.globex.test'
        self.deploy.check_company(self.package(moved), self.root)

    def test_the_company_file_is_a_path_of_the_package(self):
        for name in ('company.json', 'company.example.json', 'company.schema.json'):
            self.assertTrue(self.deploy.allowed_path(name), name)
        self.assertFalse(self.deploy.allowed_path('company.real.json'))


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

    def test_a_guide_gets_the_values_of_the_company_the_longest_first(self):
        text = ('curl -fsSL https://coconuts-updates.acme.example/install | bash; com.acme.coconuts.mac, '
                'com.acme.coconuts.login.service and com.acme.coconuts; team A1B2C3D4E5')
        self.assertEqual(company.render_text(text, other()),
                         'curl -fsSL https://updates.globex.test/install | bash; org.globex.work.mac, '
                         'org.globex.work.run.service and org.globex.work; team Z9Y8X7W6V5')
        self.assertEqual(company.render_text(text, company.read(company.EXAMPLE)), text)

    def test_the_guides_of_the_repository_name_the_example_install_command(self):
        example = company.values(company.read(company.EXAMPLE))
        for name in ('README.md', 'skills/coconut/references/pairing.md', 'docs/install-and-update.md'):
            self.assertIn(f'curl -fsSL {example["install_url"]} | bash', (ROOT / name).read_text(), name)

    def test_the_helper_of_the_company_log_compiles_the_host_of_the_company(self):
        with tempfile.TemporaryDirectory() as scratch:
            paths = company.sources([ROOT / 'scripts/team-helper.swift', ROOT / 'tunnel/TeamLog.swift'], Path(scratch), other())
            self.assertEqual(paths[0], ROOT / 'scripts/team-helper.swift')
            self.assertIn('static let webHost = "join.globex.test"', paths[1].read_text())
            # The file of a server without `links.host`: the helper still compiles, from the committed file.
            self.assertEqual(company.sources([ROOT / 'tunnel/TeamLog.swift'], Path(scratch), server()), [ROOT / 'tunnel/TeamLog.swift'])
            hosted = company.sources([ROOT / 'tunnel/TeamLog.swift'], Path(scratch), {**server(), 'links': {'host': 'join.globex.test'}})
            self.assertIn('static let webHost = "join.globex.test"', hosted[0].read_text())
            same = company.sources([ROOT / 'tunnel/TeamLog.swift'], Path(scratch), company.read(company.EXAMPLE))
            self.assertEqual(same[0].read_text(), (ROOT / 'tunnel/TeamLog.swift').read_text())

    def test_the_site_gets_the_values_of_the_company_and_the_two_files_of_a_deployment(self):
        import company_site
        with tempfile.TemporaryDirectory() as folder:
            config = company_site.build(Path(folder) / 'site', other())
            site = config.parent
            self.assertEqual(tomllib.loads(config.read_text())['name'], 'globex-site')
            self.assertIn('mailto:help@globex.test', (site / 'privacy.html').read_text())
            self.assertIn('https://work.globex.test/og.jpg', (site / 'index.html').read_text())
            self.assertEqual((site / '_redirects').read_text(), '/iphone https://apps.apple.com/app/id9876543210 302\n'
                             '/install https://updates.globex.test/install 302\n')
            self.assertEqual(json.loads((site / 'server.json').read_text()), {**server(), 'links': {'host': 'join.globex.test'}})
            self.assertEqual(company.read(site / 'server.json')['relay'], server()['relay'])
            for name in ('index.html', 'privacy.html', '_redirects', 'server.json', 'wrangler.toml'):
                self.assertNotIn('acme', (site / name).read_text().lower().replace('acme.workcoconut', ''), name)

    def test_the_site_shows_a_store_only_for_a_company_with_its_link(self):
        import company_site
        app_store, google_play = 'href="/iphone">Download on the App Store</a>', 'href="/android">Get it on Google Play</a>'
        sections = [f'id="{name}"' for name in ('main', 'how', 'teams', 'need', 'get')]

        def shown(page):
            """What a browser reads: the page without its comments, line by line."""
            return [line for line in re.sub(r'<!--.*?-->', '', page, flags=re.DOTALL).splitlines() if line.strip()]
        # The committed page is the one of the example company, with no app in a store: it names no store, sends
        # nobody to /iphone, and says nothing of a review or a test, which a missing link does not prove.
        committed = '\n'.join(shown((ROOT / 'site/index.html').read_text()))
        self.assertNotRegex(committed, 'App Store|Google Play|/android|/iphone|qr.svg|not public yet')
        with tempfile.TemporaryDirectory() as folder:
            def build(name, **more):
                site = company_site.build(Path(folder) / name, {**other(), **more}).parent
                page = (site / 'index.html').read_text()
                # No part is left for a browser to skip, and no mark of one. Each section is still there.
                for file in ('index.html', 'privacy.html'):
                    self.assertNotRegex((site / file).read_text(), r'(app-store|google-play|web-app|start)(:|-->)', (name, file))
                self.assertEqual([section for section in sections if page.count(section) != 1], [], name)
                # Each address of the page leads somewhere: a file, a redirect, a place on the page.
                redirects = (site / '_redirects').read_text()
                routes = {'/', '/privacy'} | {line.split()[0] for line in redirects.splitlines()}
                for file in ('index.html', 'privacy.html'):
                    text = (site / file).read_text()
                    named = set(re.findall(r'(?:src|href|poster)="(/[^"#]*)"', text)) - routes
                    self.assertEqual([path for path in sorted(named) if not (site / path[1:]).is_file()], [], (name, file))
                    places = set(re.findall(r'href="#([^"]+)"', text))
                    self.assertEqual([place for place in sorted(places) if f'id="{place}"' not in text], [], (name, file))
                return page, redirects
            # The example company has an app in a browser (`app_updates`) and no store link, and so has this company.
            page, redirects = build('mac', app_updates=web())
            self.assertIn('Start with a Mac.', page)
            self.assertNotIn('/start', page + redirects)
            page, redirects = build('web', app_updates={**web(), 'connector': {'companies': '12002'}})
            self.assertIn('Start in the app.', page)
            self.assertIn('/start https://app.globex.test 302', redirects)
            self.assertEqual('\n'.join(shown(page)), committed.replace('https://www.acme.example', 'https://work.globex.test'))
            self.assertNotIn('/android', redirects)
            page, redirects = build('none')
            self.assertNotRegex(page, 'App Store|Google Play|/android|/iphone|qr.svg')
            self.assertEqual(page.count('Read about the app'), 1)
            self.assertNotIn('/android', redirects)
            page, redirects = build('both', stores=stores())
            self.assertEqual((page.count(app_store), page.count(google_play), page.count('qr.svg')), (2, 2, 0))
            self.assertNotIn('Read about the app', page)
            # /iphone follows the app into the store.
            self.assertEqual(redirects, '/iphone https://apps.apple.com/app/id1122334455 302\n'
                             '/android https://play.google.com/store/apps/details?id=org.globex.work 302\n'
                             '/install https://updates.globex.test/install 302\n')
            page, redirects = build('android', stores={'google_play_url': stores()['google_play_url']})
            self.assertEqual((page.count(google_play), page.count('Read about the app')), (2, 1))
            self.assertNotRegex(page, 'App Store|/iphone|qr.svg')
            self.assertTrue(redirects.startswith('/iphone https://apps.apple.com/app/id9876543210 302\n/android '))
            page, redirects = build('iphone', stores={'app_store_url': stores()['app_store_url']})
            self.assertEqual((page.count(app_store), page.count('qr.svg')), (2, 0))
            self.assertNotRegex(page, 'Google Play|/android|Read about the app')
            self.assertNotIn('/android', redirects)
            # A link to the app of another company is refused: Google Play shows an app by its package.
            with self.assertRaisesRegex(company.CompanyError, 'names the package org.other.app'):
                build('other', stores={'google_play_url': 'https://play.google.com/store/apps/details?id=org.other.app'})

    def test_the_site_says_log_in_only_for_a_company_whose_app_runs_in_a_browser(self):
        import company_site
        log_in, in_browser = 'href="/app">Log in</a>', 'href="/app">Open in your browser</a>'

        def shown(page):
            """What a person reads: the page without its comments and without its styles."""
            return re.sub(r'<!--.*?-->|<style>.*?</style>', '', page, flags=re.DOTALL)
        with tempfile.TemporaryDirectory() as folder:
            # `app_updates.url` is where the Worker of the updates serves the app to a browser (scripts/app.py).
            site = company_site.build(Path(folder) / 'web', {**other(), 'app_updates': web(), 'stores': stores()}).parent
            page = (site / 'index.html').read_text()
            # "Log in" stands in the top, in the part for a team and in the foot. The button stands beside the stores.
            self.assertEqual((page.count(log_in), page.count(in_browser)), (3, 1))
            self.assertIn(log_in, page[page.index('<header'):page.index('</header>')])
            self.assertIn('The app is for iPhone, iPad, Android and the browser.', page)
            # /app follows the app to that address. It stands after the stores and before /install.
            self.assertEqual((site / '_redirects').read_text(), '/iphone https://apps.apple.com/app/id1122334455 302\n'
                             '/android https://play.google.com/store/apps/details?id=org.globex.work 302\n'
                             '/app https://app.globex.test 302\n/install https://updates.globex.test/install 302\n')
            # A company without `app_updates` has no app in a browser: the page has no such link, and the site no /app.
            site = company_site.build(Path(folder) / 'none', other()).parent
            page = shown((site / 'index.html').read_text())
            self.assertNotRegex(page, 'Log in|"/app"|[Ii]n your browser|and the browser|Pair this browser')
            # Such a company gets one pairing code for the app, and no step for the computer of a member.
            self.assertIn('Make widgets with Claude Code or Codex on the company’s Mac.', page)
            self.assertNotIn('a second step', page)
            self.assertIn('The app is for iPhone, iPad and Android.', page)
            self.assertNotRegex((site / '_redirects').read_text(), r'(?m)^/app ')
        # No account and no password exist: a browser pairs with the invite link of a member. Beside "Log in", the
        # page promises neither.
        committed = shown((ROOT / 'site/index.html').read_text())
        self.assertEqual((committed.count(log_in), committed.count(in_browser)), (3, 1))
        self.assertEqual(re.findall(r'(?i)(?<!no )\b(?:account|password)|sign up', committed), [])
        # A first visit is no log-in: the page says how a browser gets paired.
        self.assertIn('Open your private invite and choose Pair this browser.', committed)
        self.assertIn('a second step that connects Claude Code or Codex', committed)
        self.assertEqual(company_site.web_app(company.read(company.EXAMPLE)), 'https://coconuts-app-updates.acme.example')

    def test_a_page_that_lost_a_mark_of_a_part_fails_the_build(self):
        import company_site
        page = (ROOT / 'site/index.html').read_text()
        # A page with no part for a switch: each of its parts is gone, marks and lines.
        for name in ('google-play', 'web-app'):
            gone = re.sub(rf'(?ms)^<!--{name}(:|-->)\n.*?^(:{name}-->|<!--/{name}-->)\n', '', page)
            with self.assertRaisesRegex(company.CompanyError, f'has no part for {name}'):
                company_site.page_parts(gone, other())
        # One lost mark would let the next part of the same name end the first, and cut the page between them.
        for mark in ('<!--app-store:', ':app-store-->', '<!--google-play:', ':google-play-->', '<!--no-app-store-->',
                     '<!--/no-app-store-->', '<!--web-app-->', '<!--/web-app-->', '<!--no-web-app:',
                     ':no-web-app-->'):
            self.assertGreater(page.count(mark), 1, mark)
            for lost in (page.replace(mark, '', 1), ''.join(page.rsplit(mark, 1))):
                for more in ({}, {'stores': stores()}, {'app_updates': web()}):
                    with self.assertRaisesRegex(company.CompanyError, 'a mark that is missing', msg=mark):
                        company_site.page_parts(lost, {**other(), **more})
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
                    company_site.page_parts(damaged, value)
        # A link that lost both marks would stay for a company without the web app.
        first = page.index('<!--web-app-->\n')
        bare = page[:first] + page[first:].replace('<!--web-app-->\n', '', 1).replace('<!--/web-app-->\n', '', 1)
        with self.assertRaisesRegex(company.CompanyError, 'has a link to /app outside the parts of web-app'):
            company_site.page_parts(bare, other())

    def test_the_privacy_page_speaks_of_our_server_only_where_a_company_can_start_there(self):
        import company_site
        committed = (ROOT / 'site/privacy.html').read_text()
        ours = 'A company runs on our server or on its own Mac.', 'On our server this data is encrypted with a key that we hold'
        with tempfile.TemporaryDirectory() as folder:
            def build(name, updates):
                page = company_site.build(Path(folder) / name, {**other(), 'app_updates': updates}).parent / 'privacy.html'
                return page.read_text()
            started = build('start', {**web(), 'connector': {'companies': '12002'}})
            for words in ours:
                self.assertIn(words, started)
            self.assertNotIn('<h2>What stays on your devices</h2>', started)
            for name, updates in (('mac', web()), ('connector', {**web(), 'connector': {'claude': 'https://claude.ai/callback'}})):
                page = build(name, updates)
                self.assertNotRegex(page, 'our server|Our server')
                self.assertIn('<h2>What stays on your devices</h2>', page)
                self.assertEqual(page.count('<h2>'), started.count('<h2>'))
        # A lost mark stops the build: it would publish both texts, or neither.
        value = {**other(), 'app_updates': web()}
        for mark in ('<!--start-->\n', '<!--/start-->\n', ':no-start-->\n'):
            with self.assertRaisesRegex(company.CompanyError, 'site/privacy.html has a part with a mark'):
                company_site.page_parts(committed.replace(mark, '', 1), value, 'privacy.html')
        with self.assertRaisesRegex(company.CompanyError, 'site/privacy.html has no part for start'):
            company_site.page_parts('<p>Privacy</p>\n', value, 'privacy.html')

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
        self.assertEqual(company_site.PARTS, ('app-store', 'google-play', 'web-app', 'start'))
        with self.assertRaisesRegex(company.CompanyError, 'no rule that Cloudflare takes'):
            company_site.redirects('/iphone https://apps.apple.com/app/id1?' + 'a' * 1000 + ' 302\n', value)


    def test_the_site_of_the_example_company_is_never_deployed(self):
        result = subprocess.run([sys.executable, str(ROOT / 'scripts/company_site.py'), 'deploy', '--output',
                                 str(Path(tempfile.mkdtemp()) / 'site')], capture_output=True, text=True,
                                env={**os.environ, company.ENVIRONMENT: str(company.EXAMPLE)})
        self.assertEqual(result.returncode, 1)
        self.assertIn('example company', result.stderr)


if __name__ == '__main__':
    unittest.main()

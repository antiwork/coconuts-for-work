#!/usr/bin/env python3
"""Build and deploy the public site of a deployment (site/) with the values of its company file.

The files of site/ hold the example company (company.example.json): the address of the site, the mail address of the
privacy page, the legal name (`publisher`) on the page with the terms, where /iphone goes, and the account and the name
of the Worker. This script writes a copy of the folder with the values of the company (docs/company.md) and adds what
only a deployment has:

  /install       a redirect to the install script of its updates, so `curl -fsSL <site>/install | bash` is its one-line
                 install of the coconuts command
  /server.json   the values of a server (`relay.url`, `links.host`): what the company
                 file of a company holds that runs its own Macs with the apps of this publisher
  store links    the buttons of an app that is public in a store (`stores` of the company file). With
                 `stores.app_store_url` the page says "Download on the App Store" and /iphone goes
                 to that page. With `stores.google_play_url` it says "Get it on Google Play" and /android goes there.
                 Without a link the page says only that the phone apps are coming soon, and site/ is
                 committed like that (STORES).
  web app        the buttons that start in a browser, and "Log in" (`app_updates.url` of the company file): /app goes
                 to that address. Without it the page has no such link and the site has no /app. The example company
                 has it, so site/ is committed with the links (WEB_APP). A deploy refuses an app where nobody can start
                 (STARTS).
  price          what a user costs for a month on the server of the company (`monthly_price_per_user` of the company
                 file). Without it the page names no price, and site/ is committed like that (PRICE). The terms and
                 the privacy page have their section on payments only with it.
  examples       what the widgets of the first page show (`site.examples` of the company file): a folder with a value
                 for each example of the page and a picture for each face. Without it the page shows the made-up
                 company of site/ (EXAMPLES).

    company_site.py build [--output <folder>]    write the site of the company, by default into build/site
    company_site.py deploy [--output <folder>]   build, then `wrangler deploy` that folder. It refuses the example company.

"""
from __future__ import annotations

from pathlib import Path
import argparse
import html
import json
import re
import shutil
import urllib.parse
import subprocess
import sys

import company as companies

ROOT = companies.ROOT
SITE = ROOT / 'site'
# The text files, and the values of the example company that they hold, by their name in company.values().
TEXT = {
    'index.html': ('site_url', 'support_email'),
    'privacy.html': ('support_email',),
    'terms.html': ('publisher', 'support_email'),
    '_redirects': ('iphone_url',),
}
# The parts of a page (PAGES) that a value of the company file switches, by their name in the page: a store by its link in
# `stores` (STORES names the key), the web app by `app_updates.url`, and the price by `monthly_price_per_user`. A part
# is the lines between two marks, each mark on a line of its own. It stands in the page in one of two ways:
#     <!--app-store:                                   inside one comment: the committed page does not show it
#       <a href="/iphone">Download on the App Store</a>
#     :app-store-->
#     <!--web-app-->                                   between two comments: the committed page shows it
#       <a href="/app">Log in</a>
#     <!--/web-app-->
# A part with the name of a switch (app-store) is for a company with the value, and a part with "no-" before the name
# (no-app-store) is for a company without it. The committed page is the page of the example company, which has no
# store link, no price and a web app: so a store part is inside a comment and a no-app-store part is not, and a web-app
# part is not inside a comment and a no-web-app part is. A switch needs a part for a company with the value, and may
# have none for a company without it.
STORES = {'app-store': 'app_store_url', 'google-play': 'google_play_url'}
WEB_APP = 'web-app'
PRICE = 'price'
PARTS = (*STORES, WEB_APP, PRICE)
# The settings of `app_updates.connector` that let a new person start a company in the app.
STARTS = ('sign_in', 'companies')
# The Wrangler version of the relay (relay/package.json).
WRANGLER = 'wrangler@4.130.0'


def store_links(company: dict) -> dict[str, str]:
    """The store links of the company, by the name of their part of the page (STORES)."""
    found = company.get('stores') or {}
    links = {part: found[key] for part, key in STORES.items() if found.get(key)}
    if 'google-play' in links:
        # Google Play shows an app by its package: a link to another package would send people to another app.
        package = urllib.parse.parse_qs(urllib.parse.urlsplit(links['google-play']).query).get('id', [''])
        phone = (company.get('bundle_ids') or {}).get('phone')
        if package != [phone]:
            raise companies.CompanyError(f'stores.google_play_url names the package {", ".join(package)}, and the '
                                         f'Android app of this company is {phone} (bundle_ids.phone).')
    return links


# What each switch of PARTS puts in the page: a link, or the place of the price. A page for a company without the value
# does not have it, and a page for a company with the value does.
PUTS = {'app-store': 'href="/iphone"', 'google-play': 'href="/android"', WEB_APP: 'href="/app"', PRICE: '{price}'}
# The pages with parts, and what each switch puts in them.
PAGES = {'index.html': PUTS, 'terms.html': {PRICE: PUTS[PRICE]}, 'privacy.html': {PRICE: '<h2>Payments</h2>'}}
HOST = re.compile(r'[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+')
# The longest rule that Cloudflare takes in _redirects.
LONGEST_RULE = 1000


def web_app(company: dict) -> str | None:
    """The address where the app of the company runs in a browser: the Worker of its updates serves it there
    (scripts/app.py). None for a company without `app_updates`. It fails for an address that a browser could not pair
    at: the app pairs only at an HTTPS host with no port, and a test on this Mac at http://127.0.0.1 or localhost."""
    url = (company.get('app_updates') or {}).get('url') or None
    if url is None:
        return None
    try:
        found = urllib.parse.urlsplit(url)
        port = found.port
    except ValueError:
        found, port = None, None
    local = found is not None and found.scheme == 'http' and found.hostname in ('127.0.0.1', 'localhost')
    public = (found is not None and found.scheme == 'https' and port is None and found.netloc == found.hostname
              and HOST.fullmatch(found.netloc or ''))
    if not (local or public) or found.path not in ('', '/') or found.query or found.fragment:
        raise companies.CompanyError(f'app_updates.url is no address for "Log in" of the site: {url}. It takes '
                                     'https, a host in small letters, no port and no path.')
    site = urllib.parse.urlsplit((company.get('site') or {}).get('url') or '')
    if (found.scheme, found.netloc) == (site.scheme, site.netloc):
        raise companies.CompanyError(f'app_updates.url is the address of the site itself ({url}): /app would lead '
                                     'back to the site.')
    return url


def switched(company: dict) -> set[str]:
    """The names of PARTS that the company has a value for."""
    return (set(store_links(company)) | ({WEB_APP} if web_app(company) else set())
            | ({PRICE} if company.get('monthly_price_per_user') else set()))


def _marks() -> dict[str, tuple[str, str, str]]:
    """Each mark of a part, by its line: the name of the part, how it stands (inside one comment, or between two)
    and whether the line opens or closes it."""
    marks = {}
    for part in PARTS:
        for name in (part, f'no-{part}'):
            marks[f'<!--{name}:'] = (name, 'hidden', 'open')
            marks[f':{name}-->'] = (name, 'hidden', 'close')
            marks[f'<!--{name}-->'] = (name, 'shown', 'open')
            marks[f'<!--/{name}-->'] = (name, 'shown', 'close')
    return marks


def page_parts(name: str, text: str, company: dict) -> str:
    """The page `name` of PAGES with the parts for what the company has (a store link, a web app, a price), and without the parts
    for a company that has none. The price goes in its place. It reads the page line by line and fails when a mark is
    missing, not on its own line, inside another part or crossed with one, so an edit of the page cannot drop a store
    or the web app, or cut what stands between two parts, without a word. It also fails when the page that comes out
    has a link or a price (PAGES) that the company does not have, or lacks one that it has."""
    on, marks = switched(company), _marks()

    def wrong(what: str) -> companies.CompanyError:
        return companies.CompanyError(f'site/{name} has a part with a mark that is missing or misplaced: {what} '
                                      '(PARTS of scripts/company_site.py).')
    kept, open_part, seen = [], None, set()
    for number, line in enumerate(text.splitlines(keepends=True), 1):
        mark = marks.get(line.rstrip('\n'))
        if mark is None:
            if any(found in line for found in marks):
                raise wrong(f'line {number} has a mark that is not on its own line')
            if open_part is None or open_part[2]:
                kept.append(line)
            continue
        mark_name, form, side = mark
        if side == 'open':
            if open_part is not None:
                raise wrong(f'line {number} opens {mark_name} inside {open_part[0]}')
            positive = not mark_name.startswith('no-')
            part = mark_name if positive else mark_name[len('no-'):]
            open_part = (mark_name, form, (part in on) == positive)
            if positive:
                seen.add(part)
        elif open_part is None or open_part[:2] != (mark_name, form):
            raise wrong(f'line {number} closes {mark_name}, which is not open like that')
        else:
            open_part = None
    if open_part is not None:
        raise wrong(f'{open_part[0]} is never closed')
    page = ''.join(kept)
    for part, put in PAGES[name].items():
        if part not in seen:
            raise companies.CompanyError(f'site/{name} has no part for {part} (PARTS of scripts/company_site.py).')
        if (put in page) != (part in on):
            found = 'has no {} in' if part in on else 'has {} outside'
            raise companies.CompanyError(f'site/{name} {found.format(put)} the parts of {part} '
                                         '(PARTS of scripts/company_site.py).')
    return page.replace(PUTS[PRICE], company.get('monthly_price_per_user', ''))


# The examples of the first page: what its widgets show. site/ is committed with the ones of a made-up company. A
# company with `site.examples` shows its own: a folder, counted from the folder of the company file, with EXAMPLES (an
# object with one value for each key of the page) and FACES (a picture for each one of site/faces, by its name). A key
# stands in the page as the last attribute of an element (PLACE), and that element holds what a build writes there
# and nothing else (HOLDS):
#     data-ex="key"        the text of the element: a text or a whole number
#     data-ex-bars="key"   a bar for each number of a list, as high as the number is of the largest one
#     data-ex-dots="key"   as many dots as the whole number says
# One key may stand in several places. The attributes stay in the page: with `site.live` the script of the page writes
# newer values there, from a file that the company keeps (LIVE).
EXAMPLES = 'examples.json'
FACES = 'faces'
PLACE = re.compile(r'<(?P<tag>[a-z0-9]+)(?P<rest>[^<>]*) data-ex(?P<kind>|-bars|-dots)="(?P<key>[^"<>]*)">'
                   r'(?P<old>.*?)</(?P=tag)>', re.DOTALL)
HOLDS = {'': re.compile(r'[^<>]*'), '-bars': re.compile(r'(<i style="height:\d+%"></i>)*'),
         '-dots': re.compile(r'(<i></i>)*')}
# The script of the page names the attributes too. It is no example.
SCRIPT = re.compile(r'<script>.*?</script>', re.DOTALL)
# The most bars or dots of one place: a widget has no room for more. And the largest number of a bar: a count has no
# more digits, and a number without an end is none.
MOST = 60
LARGEST = 10 ** 12
# The element of the first page that gets the address of `site.live`. The page of a company without one reads no file.
LIVE = '<body>'


def examples(folder: Path) -> dict:
    """The examples of a company: EXAMPLES of its folder. It fails for a folder with another file than EXAMPLES and
    the pictures of FACES, and for one that lacks a picture: the faces of site/ belong to its made-up company. And it
    fails for a link in the folder, which would put a file from another place on the site."""
    path = folder / EXAMPLES
    try:
        found = json.loads(path.read_text(encoding='utf-8'))
    except OSError as error:
        raise companies.CompanyError(f'{path}: {error.strerror or error} (site.examples of the company '
                                     'file).') from None
    except ValueError as error:
        raise companies.CompanyError(f'{path} is not JSON: {error}') from None
    if not isinstance(found, dict):
        raise companies.CompanyError(f'{path} is no object with a value for each example of site/index.html.')

    linked = sorted(file.relative_to(folder).as_posix() for file in folder.rglob('*') if file.is_symlink())
    if linked:
        raise companies.CompanyError(f'{folder} holds a link, and a build copies no file from another place: '
                                     f'{", ".join(linked)}.')

    def files(root: Path) -> set[str]:
        return {file.relative_to(root).as_posix() for file in root.rglob('*')
                if file.is_file() and not file.name.startswith('.')}
    have, want = files(folder) - {EXAMPLES}, {f'{FACES}/{name}' for name in files(SITE / FACES)}
    if have != want:
        raise companies.CompanyError(f'{folder} holds {EXAMPLES} and a picture for each one of site/{FACES}, and '
                                     f'nothing else: {", ".join(sorted(have ^ want))}.')
    return found


def page_examples(text: str, found: dict) -> str:
    """The first page with the examples of a company (EXAMPLES) in place of the ones of site/. It is all or nothing:
    it fails when the page shows a key that the company has no value for, when a value has no place in the page, when
    a value is not what its place takes, and when the page has an example that this cannot read (PLACE)."""
    used = set()
    unread = companies.CompanyError('site/index.html has an example that no build can fill: its attribute is not the '
                                    'last one of its element, or the element holds more than its text, its bars or '
                                    'its dots (PLACE and HOLDS of scripts/company_site.py).')

    def wrong(key: str, takes: str) -> companies.CompanyError:
        return companies.CompanyError(f'{EXAMPLES}: {key} takes {takes}, and it is {json.dumps(found[key])[:80]}.')

    def whole(value) -> bool:
        return isinstance(value, int) and not isinstance(value, bool) and value >= 0

    def put(place: re.Match) -> str:
        key, kind = place['key'], place['kind']
        if not HOLDS[kind].fullmatch(place['old']):
            raise unread
        if key not in found:
            raise companies.CompanyError(f'{EXAMPLES} has no value for {key}, which site/index.html shows.')
        value = found[key]
        used.add(key)
        if kind == '-bars':
            if not (isinstance(value, list) and len(value) <= MOST and all(
                    isinstance(one, (int, float)) and not isinstance(one, bool) and 0 <= one <= LARGEST
                    for one in value)):
                raise wrong(key, f'a list of at most {MOST} numbers from 0 to {LARGEST:,}')
            top = max(value, default=0) or 1
            inner = ''.join(f'<i style="height:{max(2, round(100 * one / top))}%"></i>' for one in value)
        elif kind == '-dots':
            if not (whole(value) and value <= MOST):
                raise wrong(key, f'a whole number from 0 to {MOST}')
            inner = '<i></i>' * value
        elif isinstance(value, str) or whole(value):
            inner = html.escape(str(value), quote=False)
        else:
            raise wrong(key, 'a text or a whole number')
        return f'<{place["tag"]}{place["rest"]} data-ex{kind}="{key}">{inner}</{place["tag"]}>'
    page, places = PLACE.subn(put, text)
    if places != SCRIPT.sub('', text).count('data-ex'):
        raise unread
    if set(found) - used:
        raise companies.CompanyError(f'{EXAMPLES} has a value with no place in site/index.html: '
                                     f'{", ".join(sorted(set(found) - used))}.')
    return page


def redirects(text: str, company: dict) -> str:
    """_redirects of the site: the rules of the page as it is committed, then the ones that only a deployment has.
    It fails for two rules for one path, where Cloudflare would take the first, and for a rule that is too long."""
    rules = [line for line in text.splitlines() if line.strip()]
    if 'google-play' in store_links(company):
        rules.append(f'/android {store_links(company)["google-play"]} 302')
    if web_app(company):
        # The buttons that start, and "Log in": the app of the company in a browser.
        rules.append(f'/app {web_app(company)} 302')
    rules.append(f'/install {companies.values(company)["install_url"]} 302')
    paths = [rule.split()[0] for rule in rules]
    for rule, path in zip(rules, paths):
        if paths.count(path) > 1:
            raise companies.CompanyError(f'The site has two redirects for {path}.')
        if len(rule) > LONGEST_RULE or len(rule.split()) != 3:
            raise companies.CompanyError(f'The redirect of {path} is no rule that Cloudflare takes: {rule[:120]}')
    return '\n'.join(rules) + '\n'


def page_live(text: str, company: dict) -> str:
    """The first page with the address of `site.live`, which its script reads while a person looks at the page. It
    fails for a company without examples of its own: live numbers would stand beside the ones of a made-up company."""
    live = company['site'].get('live')
    if not live:
        return text
    if not company['site'].get('examples'):
        raise companies.CompanyError('site.live needs site.examples: the page shows them until the file answers.')
    if text.count(LIVE) != 1:
        raise companies.CompanyError(f'site/index.html does not hold one {LIVE} for site.live.')
    return text.replace(LIVE, f'<body data-live="{html.escape(live)}">')


def render(name: str, text: str, company: dict, example: dict | None = None) -> str:
    """The text of a file of TEXT with the values of the company. It fails when the file lost an example value."""
    old = companies.values(companies.read(companies.EXAMPLE) if example is None else example)
    new = companies.values(company)
    if 'app-store' in store_links(company):
        # /iphone is the address of each button: it follows the app into the App Store.
        new['iphone_url'] = store_links(company)['app-store']
    for field in TEXT[name]:
        if old[field] not in text:
            raise companies.CompanyError(f'site/{name} does not hold the example value of {field} ({old[field]}).')
        text = text.replace(old[field], new[field])
    return text


def server_file(company: dict) -> str:
    """What a company with its own Macs and the apps of this publisher puts in its company file."""
    relay = company['relay']
    return json.dumps({'relay': {'url': relay['url']},
                       'links': {'host': company['links']['host']}}, indent=2) + '\n'


def build(output: Path, company: dict, beside: Path | None = None) -> Path:
    """Write the site of the company into `output`, which this replaces. Return the Wrangler file in it. `beside` is
    the folder of the company file: `site.examples` counts from it. Each text is made before `output` changes: a
    company file or examples that this refuses leave the site of the build before as it was."""
    texts = {}
    for name in TEXT:
        text = render(name, (SITE / name).read_text(encoding='utf-8'), company)
        texts[name] = page_parts(name, text, company) if name in PAGES else text
    named, folder = company['site'].get('examples'), None
    if named:
        if beside is None and not Path(named).expanduser().is_absolute():
            raise companies.CompanyError(f'site.examples ({named}) counts from the folder of the company file, and '
                                         'this build has none.')
        folder = (beside or Path()) / Path(named).expanduser()
        texts['index.html'] = page_examples(texts['index.html'], examples(folder))
    texts['index.html'] = page_live(texts['index.html'], company)
    texts['_redirects'] = redirects(texts['_redirects'], company)
    texts['server.json'] = server_file(company)
    texts['wrangler.toml'] = companies.render_file('site/wrangler.toml', company)
    if output.exists():
        shutil.rmtree(output)
    shutil.copytree(SITE, output)
    for name, text in texts.items():
        (output / name).write_text(text, encoding='utf-8')
    if folder:
        shutil.copytree(folder / FACES, output / FACES, dirs_exist_ok=True,
                        ignore=lambda _, names: [name for name in names if name.startswith('.')])
    return output / 'wrangler.toml'


def main(arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n', 1)[0])
    parser.add_argument('command', choices=['build', 'deploy'])
    parser.add_argument('--output', type=Path, default=ROOT / 'build/site')
    options = parser.parse_args(arguments)
    try:
        company = companies.load(publisher=True)
        if options.command == 'deploy':
            companies.refuse_example(company, 'A deploy of the site')
            connector = (company.get('app_updates') or {}).get('connector') or {}
            if web_app(company) and not any(connector.get(key) for key in STARTS):
                raise companies.CompanyError(f'Nobody can start a company at {web_app(company)}: '
                                             f'app_updates.connector has no {" and no ".join(STARTS)}. The first button of '
                                             'the site goes there. Is this the company file of the hosted server?')
        config = build(options.output.resolve(), company, companies.source().resolve().parent)
    except companies.CompanyError as error:
        print(f'company: {error}', file=sys.stderr)
        return 1
    print(config.parent)
    if options.command == 'deploy':
        return subprocess.run(['npx', '--yes', WRANGLER, 'deploy', '--config', str(config)]).returncode
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

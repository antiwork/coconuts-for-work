#!/usr/bin/env python3
"""Build and deploy the public site of a deployment (site/) with the values of its company file.

The files of site/ hold the example company (company.example.json): the address of the site, the mail address of the
privacy page, where /iphone goes, and the account and the name of the Worker. This script writes a copy of the folder
with the values of the company (docs/company.md) and adds what only a deployment has:

  /install       a redirect to the install script of its updates, so `curl -fsSL <site>/install | bash` is its one-line
                 install of the coconuts command
  /server.json   the values of a server (`relay.url`, `links.host`): what the company
                 file of a company holds that runs its own Macs with the apps of this publisher
  store links    the buttons of an app that is public in a store (`stores` of the company file). With
                 `stores.app_store_url` the page says "Download on the App Store", shows the QR code, and /iphone goes
                 to that page. With `stores.google_play_url` it says "Get it on Google Play" and /android goes there.
                 Without a link the page names no store and says nothing of where an app stands, and site/ is
                 committed like that (STORES).
  web app        the links "Log in" and "Open in your browser" of a company whose app runs in a browser
                 (`app_updates.url` of the company file): /app goes to that address. Without it the page has no
                 such link and the site has no /app. The example company has it, so site/ is committed with the
                 links (WEB_APP).

    company_site.py build [--output <folder>]    write the site of the company, by default into build/site
    company_site.py deploy [--output <folder>]   build, then `wrangler deploy` that folder. It refuses the example company.

qr.svg is a picture of the address of /iphone of one site. A company with another site draws its own.
"""
from __future__ import annotations

from pathlib import Path
import argparse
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
    'index.html': ('site_url',),
    'privacy.html': ('support_email',),
    '_redirects': ('iphone_url',),
}
# The parts of index.html that a value of the company file switches, by their name in the page: a store by its link in
# `stores` (STORES names the key), and the web app by `app_updates.url`. A part is the lines between two marks, each
# mark on a line of its own. It stands in the page in one of two ways:
#     <!--app-store:                                   inside one comment: the committed page does not show it
#       <a href="/iphone">Download on the App Store</a>
#     :app-store-->
#     <!--web-app-->                                   between two comments: the committed page shows it
#       <a href="/app">Log in</a>
#     <!--/web-app-->
# A part with the name of a switch (app-store) is for a company with the value, and a part with "no-" before the name
# (no-app-store) is for a company without it. The committed page is the page of the example company, which has no
# store link and has a web app: so a store part is inside a comment and a no-app-store part is not, and a web-app
# part is not inside a comment and a no-web-app part is. A switch needs a part for a company with the value, and may
# have none for a company without it.
STORES = {'app-store': 'app_store_url', 'google-play': 'google_play_url'}
WEB_APP = 'web-app'
PARTS = (*STORES, WEB_APP)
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


def web_app(company: dict) -> str | None:
    """The address where the app of the company runs in a browser: the Worker of its updates serves it there
    (scripts/app.py). None for a company without `app_updates`."""
    return (company.get('app_updates') or {}).get('url') or None


def switched(company: dict) -> set[str]:
    """The names of PARTS that the company has a value for."""
    return set(store_links(company)) | ({WEB_APP} if web_app(company) else set())


def _forms(name: str) -> tuple:
    """The two ways that a part with this name stands in the page, each with its pattern and its two marks: inside
    one comment, and between two comments."""
    flags = re.DOTALL | re.MULTILINE
    return ((re.compile(rf'^<!--{name}:\n(.*?)^:{name}-->\n', flags), (f'<!--{name}:', f':{name}-->')),
            (re.compile(rf'^<!--{name}-->\n(.*?)^<!--/{name}-->\n', flags), (f'<!--{name}-->', f'<!--/{name}-->')))


def page_parts(text: str, company: dict) -> str:
    """index.html with the parts for what the company has (a store link, a web app), and without the parts for a
    company that has none. It fails when the page lost a part or one mark of a part, so an edit of the page cannot
    drop a store or the web app, or cut what stands between two parts, without a word."""
    on = switched(company)
    forms = {name: _forms(name) for part in PARTS for name in (part, f'no-{part}')}
    for part in PARTS:
        if not any(pattern.search(text) for pattern, _ in forms[part]):
            raise companies.CompanyError(f'site/index.html has no part for {part} (PARTS of scripts/company_site.py).')
        for name in (part, f'no-{part}'):
            for pattern, marks in forms[name]:
                bodies = pattern.findall(text)
                # Each mark opens or closes one part, and no part holds a mark of its own kind.
                if any(text.count(mark) != len(bodies) for mark in marks) or any(mark in body for body in bodies for mark in marks):
                    raise companies.CompanyError(f'site/index.html has a part for {part} with a mark that is missing or '
                                                 f'not on its own line ({" and ".join(marks)}).')
    for part in PARTS:
        keep, drop = (part, f'no-{part}') if part in on else (f'no-{part}', part)
        for pattern, _ in forms[drop]:
            text = pattern.sub('', text)
        for pattern, _ in forms[keep]:
            text = pattern.sub(lambda match: match.group(1), text)
    return text


def render(name: str, text: str, company: dict, example: dict | None = None) -> str:
    """The text of a file of TEXT with the values of the company. It fails when the file lost an example value."""
    old = companies.values(companies.read(companies.EXAMPLE) if example is None else example)
    new = companies.values(company)
    if 'app-store' in store_links(company):
        # /iphone is the address of each button and of the QR code: it follows the app into the App Store.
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


def build(output: Path, company: dict) -> Path:
    """Write the site of the company into `output`, which this replaces. Return the Wrangler file in it."""
    if output.exists():
        shutil.rmtree(output)
    shutil.copytree(SITE, output)
    for name in TEXT:
        text = render(name, (SITE / name).read_text(encoding='utf-8'), company)
        (output / name).write_text(page_parts(text, company) if name == 'index.html' else text, encoding='utf-8')
    with (output / '_redirects').open('a', encoding='utf-8') as redirects:
        if 'google-play' in store_links(company):
            redirects.write(f'/android {store_links(company)["google-play"]} 302\n')
        if web_app(company):
            # "Log in" and "Open in your browser" of the page: the app of the company in a browser.
            redirects.write(f'/app {web_app(company)} 302\n')
        redirects.write(f'/install {companies.values(company)["install_url"]} 302\n')
    (output / 'server.json').write_text(server_file(company), encoding='utf-8')
    config = output / 'wrangler.toml'
    config.write_text(companies.render_file('site/wrangler.toml', company), encoding='utf-8')
    return config


def main(arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n', 1)[0])
    parser.add_argument('command', choices=['build', 'deploy'])
    parser.add_argument('--output', type=Path, default=ROOT / 'build/site')
    options = parser.parse_args(arguments)
    try:
        company = companies.load(publisher=True)
        if options.command == 'deploy':
            companies.refuse_example(company, 'A deploy of the site')
        config = build(options.output.resolve(), company)
    except companies.CompanyError as error:
        print(f'company: {error}', file=sys.stderr)
        return 1
    print(config.parent)
    if options.command == 'deploy':
        return subprocess.run(['npx', '--yes', WRANGLER, 'deploy', '--config', str(config)]).returncode
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

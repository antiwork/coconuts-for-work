from pathlib import Path
import hashlib
import json
import re
import subprocess
import sys

import company
from mcp_spec import URL, VERSIONS, hello, hosted, widget_tools

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'
# The pictures for a chat (app/connector/pictures.tsx) have the tiles of the app, as its web app has them.
WEB = ['--alias:react-native=react-native-web', '--resolve-extensions=.web.tsx,.web.ts,.web.js,.tsx,.ts,.jsx,.js,.json', '--jsx=automatic',
       '--define:process.env.NODE_ENV="production"', '--define:__DEV__=false', '--define:global=globalThis']


def bundle(destination: Path, web: str, relay: str, *, callbacks=None, sign_in=None, plan=None, github_app=None, sources=None, host=False) -> None:
    """The MCP server of a member's computer, or with `callbacks` the service of the companies: for the hosted
    server, or with `host` for Node.js on a computer of the company (app/service/host.ts)."""
    if not URL.fullmatch(web) or not URL.fullmatch(relay):
        raise ValueError('Give the addresses of the web app and relay.')
    spec = json.dumps({'versions': VERSIONS, 'mac': {'hello': hello(), 'tools': widget_tools(paired=True)}, 'hosted': hosted(sources)})
    defines = [f'--define:{name}={json.dumps(value)}' for name, value in (('CALLBACKS', callbacks), ('SIGNIN', sign_in), ('PLAN', plan), ('GITHUB_APP', github_app), ('SOURCES', sources))]
    entry = ['mcp.ts', '--platform=node', '--target=node22'] if callbacks is None else [
        'service/host.ts', '--platform=node', '--target=node22', '--format=cjs', '--external:./pictures', *defines] if host else [
        'connector/worker.ts', '--platform=browser', '--target=es2022', '--format=esm', *WEB, *defines]
    subprocess.run(['node_modules/.bin/esbuild', *entry, '--bundle', '--minify',
                    f'--outfile={destination.resolve()}', f'--define:MCP={spec}',
                    f'--define:process.env.EXPO_PUBLIC_COCONUTS_RELAY={json.dumps(relay)}',
                    f'--define:process.env.EXPO_PUBLIC_COCONUTS_WEB={json.dumps(web)}',
                    '--define:process.env.EXPO_PUBLIC_COCONUTS_DIRECT=""', '--define:location=undefined'], cwd=APP, check=True)


def build(folder: Path, web: str, relay: str, deployment=None) -> None:
    deployment = deployment or company.load()
    # The tools on a computer of a member say what the server can connect, as those of the server do.
    bundle(folder / 'mcp.cjs', web, relay, sources=deployment.get('app_updates', {}).get('connector', {}).get('sources'))
    (folder / 'install').write_text(company.render_file('updates/install.sh', deployment))

    def verified(file, run):
        sha = hashlib.sha256((folder / file).read_bytes()).hexdigest()
        (folder / f'{file}.sha256').write_text(sha + '\n')
        return f"""(set -eu; umask 077; dir=$(mktemp -d); trap 'rm -f "$dir/{file}" && rmdir "$dir"' EXIT; cd "$dir"; curl -fsS {web}/{file} -o {file}; echo '{sha}  {file}' | shasum -a 256 -c - || exit 1; {run})"""

    install = verified('install', '/bin/bash install')
    connect = verified('mcp.cjs', 'node mcp.cjs pair; node ~/.coconuts/mcp.cjs check')
    (folder / 'setup.txt').write_text(f"""Coconuts for Work shows your company's work in GitHub and Google Workspace as a list of live widgets.
Only proceed at the person's request on their own computer. Choose one path by the original link's # fragment.
Never print, log, forward or keep the link or its code. Use a shell without history or tracing.
Each step works once for 24 hours. Stop if a download or SHA-256 check fails.

#pair/<code> — Set up the company's Mac. Older relays keep phone codes for only 10 minutes.

1. Install coconuts if missing. This starts the service and automatic updates.
```sh
PATH="$PATH:$HOME/Library/Coconuts/Contents/Helpers" command -v coconuts >/dev/null || {install}
```

2. Pair the first member. Pass the 26 lowercase base32 characters after #pair/ as the private shell variable code.
```sh
PATH="$PATH:$HOME/Library/Coconuts/Contents/Helpers" coconuts member pair "$code"
```
This enables pairing and registers MCP with Claude Code and Codex where installed.
If there is no company and no terminal, ask once for the person's full name and company, then run
coconuts member pair <code> --you <name> --company <company> with each value quoted separately.
For several companies, ask which and add --company <company>. If expired, ask for the current message from Coconuts.
If still waiting, give the deadline or older relay warning. Ask the person to open Coconuts on the phone.
Pairing finishes automatically. Check with coconuts member. Do not run pair again.
Check coconuts status and that the MCP tool bento answers for that member.
If MCP is not connected yet, pass this line on standard input to coconuts mcp.
{{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{{"name":"bento"}}}}
Use the same PATH. Once paired say “Restart your agent, then ask it for a widget.” Stop here.

#connect/ or #invite/ — Connect a member's computer to an existing company.

Use Node.js 22+ and Claude Code or Codex. This replaces ~/.coconuts/mcp.cjs and ~/.coconuts/pairing.json
(0600 in a 0700 folder) and registers MCP for this user without a background job.
Pass the original link privately on stdin to this command.
```sh
{connect}
```
Check that your client reports connected and 'Coconuts bento answered.' If either fails, tell the member.
On success say “Restart me, then ask for a widget.”
""")
    body = """<noscript><style>body{overflow:auto;font:17px/1.5 system-ui;margin:auto;max-width:32em;padding:1em;
color-scheme:light dark;background:Canvas;color:CanvasText}#root{display:none}</style>
<h1>Coconuts for Work</h1>From your phone? Paste “Set up Coconuts for me” and this private link into your agent
on your Mac, or enable JavaScript for the Terminal command. Reopen Coconuts to pair.
<p>Each step works once for 24 hours. Older relays keep phone codes for 10 minutes.</p>
<h2>1. Get the app</h2>Open your private invite in Coconuts or pair this browser with JavaScript enabled.
<h2>2. Connect Claude Code or Codex</h2>On your phone use Share to send this link privately to your computer.
Paste “Set up Coconuts for me” and the link into your coding agent.
<p>Setup checks the download’s SHA-256 before running it.</p>
Widgets you make show up on your phone by themselves.</noscript>"""
    (folder / 'setup.html').write_text(re.sub(r'<noscript>.*?</noscript>', body, (folder / 'index.html').read_text(), flags=re.S))


if __name__ == '__main__':
    build(Path(sys.argv[1]), sys.argv[2], sys.argv[3])

from pathlib import Path
import hashlib
import json
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'
sys.path.insert(0, str(ROOT / 'backend'))
from coconut.company import URL
from coconut.mcp import DISPLAY, MEMBER, RANGES, STRING, hello, tool


def member_tool(name, description, properties, required=()):
    return tool(name, description, properties, required, company=False)


TOOLS = [
    member_tool('save_widget', 'Make a widget on my bento with title and content, or refresh it with key and content. '
                'Use self-contained HTML up to 1 MB or {"tiles":[{"kind":"hero","label":"Open issues","value":"12"}]}. '
                'Add a short line and measured usage if known.', DISPLAY, ['content']),
    member_tool('bento', 'Read my widgets in order, or another member’s by name or ID.', {'member': MEMBER}),
    member_tool('add_widget', 'Add a shared widget to my bento by its ID.', {'key': STRING}, ['key']),
    member_tool('remove_widget', 'Remove a widget from my bento by its ID. Company widgets stay.', {'key': STRING}, ['key']),
    member_tool('order', 'Move these widget IDs to the front of my bento in order.',
                {'order': {'type': 'array', 'items': STRING}}, ['order']),
    member_tool('spend', 'Read the company’s spend in dollars by session.', RANGES),
]


def build(folder: Path, web: str, relay: str) -> None:
    if not URL.fullmatch(web) or not URL.fullmatch(relay):
        raise ValueError('Give the addresses of the web app and relay.')
    spec = json.dumps({'hello': hello(member=True), 'tools': TOOLS})
    subprocess.run(['node_modules/.bin/esbuild', 'mcp.ts', '--bundle', '--platform=node', '--target=node22',
                    '--minify', f'--outfile={folder.resolve()}/mcp.cjs', f'--define:MCP={spec}',
                    f'--define:process.env.EXPO_PUBLIC_COCONUTS_RELAY={json.dumps(relay)}',
                    f'--define:process.env.EXPO_PUBLIC_COCONUTS_WEB={json.dumps(web)}',
                    '--define:process.env.EXPO_PUBLIC_COCONUTS_DIRECT=""', '--define:location=undefined'], cwd=APP, check=True)
    sha = hashlib.sha256((folder / 'mcp.cjs').read_bytes()).hexdigest()
    (folder / 'mcp.cjs.sha256').write_text(sha + '\n')
    (folder / 'setup.txt').write_text(f"""Coconuts for Work shows your company's GitHub work as live widgets.
Make them here with MCP. They appear on your bento and your phone.

This private link pairs one device. Never print, log, forward or keep it.
Only proceed at the member's request, on their computer, with Node.js 22+ and Claude Code or Codex.
This replaces ~/.coconuts/mcp.cjs and ~/.coconuts/pairing.json (0600 in a 0700 folder).
It registers coconuts for this user in each installed client. It installs no background job.

Pass the original link including its # fragment privately on stdin to this block.
Use a shell without tracing or history. Stop on any error. Verify the SHA-256 before running.

```sh
(
  set -eu
  umask 077
  dir=$(mktemp -d)
  trap 'rm -f "$dir/mcp.cjs" && rmdir "$dir"' EXIT
  cd "$dir"
  curl -fsS {web}/mcp.cjs -o mcp.cjs
  echo '{sha}  mcp.cjs' | shasum -a 256 -c - || exit 1
  node mcp.cjs pair
  node ~/.coconuts/mcp.cjs check
)
```

Check that your client reports connected and 'Coconuts bento answered.' If either fails, tell the member.
On success say: Restart me, then ask for a widget.
""")
    body = f"""<noscript><style>body{{overflow:auto;font:17px/1.5 system-ui;margin:auto;max-width:32em;padding:1em;
color-scheme:light dark;background:Canvas;color:CanvasText}}#root{{display:none}}</style>
<h1>Coconuts for Work</h1>Two steps, once. No account to make.
<h2>1. Get the app</h2>Open your private invite in Coconuts or pair this browser with JavaScript enabled.
<h2>2. Connect Claude Code or Codex</h2>On your phone use Share to send this link privately to your computer.
Paste “Set up Coconuts for me” and the link into your coding agent.
<p>The command checks the SHA-256 of <a href="/mcp.cjs">mcp.cjs</a> before running it.
<code style="overflow-wrap:anywhere">{sha}</code></p>
Widgets you make show up on your phone by themselves.</noscript>"""
    (folder / 'setup.html').write_text(re.sub(r'<noscript>.*?</noscript>', body, (folder / 'index.html').read_text(), flags=re.S))


if __name__ == '__main__':
    build(Path(sys.argv[1]), sys.argv[2], sys.argv[3])

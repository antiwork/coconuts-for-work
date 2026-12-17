from pathlib import Path
import json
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
                    '--define:process.env.EXPO_PUBLIC_COCONUTS_DIRECT=""', '--define:location=undefined'], cwd=APP, check=True)
    (folder / 'connect').write_text((APP / 'connect.sh').read_text().replace('APP_URL', web))


if __name__ == '__main__':
    build(Path(sys.argv[1]), sys.argv[2], sys.argv[3])

#!/bin/sh
set -eu
umask 077
[ "$#" = 1 ] || { echo 'Copy the full command from Coconuts.' >&2; exit 1; }
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 || !globalThis.WebSocket ? 1 : 0)' 2>/dev/null; then
  echo 'Install Node.js 22 or newer, then run this command again.' >&2
  exit 1
fi
dir="$HOME/.coconuts"
[ ! -L "$dir" ] || { echo "$dir must not be a symbolic link." >&2; exit 1; }
mkdir -p "$dir"
chmod 700 "$dir"
temp=$(mktemp -d "$dir/.connect.XXXXXXXX")
trap 'rm -f "$temp/mcp.cjs"; rmdir "$temp"' EXIT
curl -fsSL 'APP_URL/mcp.cjs' -o "$temp/mcp.cjs"
printf %s "$1" | node "$temp/mcp.cjs" pair

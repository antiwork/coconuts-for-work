# Changing Coconuts

Work in the source repository `antiwork/coconuts-for-work`.

Read `VISION.md`, `AGENTS.md` and `CONTRIBUTING.md` in the source. Only the owner changes the direction.
If a change is off track, show the owner the relevant decision before building anything.

- `app/connector/` is the server of the companies: it keeps widgets, their displays, people and cost, and answers MCP.
  The hosted server runs it as a Cloudflare Worker; `app/service/host.ts` runs it under Node.js.
- `scripts/mcp_spec.py` describes the MCP tools. `app/mcp.ts` is the MCP server of a member's computer.
- `app/` is the Expo client for iPhone, Android and the web. See `docs/app.md`.

Reproduce a fault on a scratch company (`python3 scripts/app_scratch.py --web --no-mac`). Keep pairing codes, tokens,
company data and customer details out of the repository.

Use the hosted journey (`app/journey/hosted.test.ts`) for the whole flow from a new company through a changed widget.
Verify what a member sees, including another member’s widgets and the cost. Capture before and after pictures at
phone and desktop widths in light and dark. A change to a native extension needs a new build for the affected platform.

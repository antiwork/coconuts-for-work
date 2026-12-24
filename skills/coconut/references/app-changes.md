# Changing Coconuts

Work in the source repository `antiwork/coconuts-for-work`. The command installs its own copy of
the service in `~/Coconut`. An update replaces that copy.

Read `VISION.md`, `AGENTS.md` and `CONTRIBUTING.md` in the source. Only the owner changes the direction.
If a change is off track, show the owner the relevant decision before building anything.

- `backend/coconut/` keeps widgets, their displays and cost. `mcp.py` connects Claude Code and Codex.
- `mac/` builds the `coconuts` command and its signed updates.
- `app/` is the Expo client for iPhone, Android and the web. See `docs/app.md`.

Check the installed version with `coconuts status`. Reproduce a fault on a scratch company.
Keep pairing codes, tokens, company data and customer details out of the repository.

Build the command before running the Python tests. Use the web journey for the whole flow from
pairing through a changed widget. Verify what a member sees, including another member’s widgets and
the cost. Capture before and after pictures at phone and Mac widths in light and dark.
A change to a native extension needs a new build for the affected platform.

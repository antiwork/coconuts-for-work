# The coconuts command

Run `coconuts` on the company’s Mac. The installed command is
`~/Library/Coconuts/Contents/Helpers/coconuts`. Check `coconuts help <command>` for options.

| Task | Command |
| --- | --- |
| Check the Mac, company and agent folder | `coconuts setup --json` |
| Check the service, relay, updates, MCP clients and refresh job | `coconuts status` |
| Make a company and its agent | `coconuts setup company --you Ann --company Acme --agent Juno` |
| Connect the installed clients and offer the job if a widget needs scheduled AI | `coconuts setup` |
| Connect or disconnect the company’s MCP server | `coconuts mcp install`, `coconuts mcp remove` |
| Start or stop scheduled AI refreshes | `coconuts agent on`, `coconuts agent off` |
| Pair the first member’s phone | `coconuts member pair <code> [--you <name>] [--company <company>]` |
| Invite a member to get the app and connect a computer | `coconuts member invite Ben` |
| List companies | `coconuts company` |
| Check the company’s features | `coconuts company settings` |
| Check the GitHub account | `coconuts github status` |
| Read [what waits on the agent](github-reviews.md), oldest first | `coconuts github reviews --json` |
| Set the company’s [GitHub repository](repos.md) | `coconuts github use acme/site` |
| List members and paired devices | `coconuts member` |
| See who viewed another bento | `coconuts member views` |
| Read a bento, session IDs and sizes | `coconuts member widgets Ann --json` |
| Save a widget from JSON on standard input | `coconuts member widgets save Ann` |
| Supply named values from a file or pipe for free | `coconuts widget data <key> --json <file or ->` |
| Get, replace or disable a private webhook | `coconuts widget webhook <key> [--rotate or --off]` |
| Resize a widget | `coconuts member widgets resize Ann <session ID> --size medium` |
| Add an existing widget | `coconuts member widgets add Ann <session ID>` |
| Move a widget to the top | `coconuts member widgets order Ann <session ID>` |
| Remove a member-added widget | `coconuts member widgets remove Ann <session ID>` |
| Save a picture of an HTML display | `coconuts member widgets picture Ann <session ID> --out preview.png --size large` |
| Read spend for the last week | `coconuts spend --days 7` |
| Compare sessions | `coconuts spend --by session --range week --json` |

Use a member ID for an ambiguous name. Give `--company` where required if the Mac has several companies.
Use the MCP tool `save_widget` to make or refresh a display. Record a run only once.
See [pairing](pairing.md) and [updates](updates.md).

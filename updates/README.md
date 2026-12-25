# coconut-updates

The Cloudflare Worker `coconut-updates` serves the feed of the retired `coconuts` command at
`https://coconuts-updates.acme.example/mac/command.xml`. It serves static assets only: the feed and the archives that it names.
The feed has the format of a Sparkle appcast, and the `coconuts update` of an installed command reads it.

The Mac service is retired, and this repository no longer builds or publishes it. The Worker keeps serving what the
last Mac release deployed: that feed, its archives, and two files for onboarding:

- `/install` serves `install.sh` of that release. It installs the newest command in the feed in `~/Library/Coconuts`
  and starts the service. The app's Worker serves this folder's `install.sh` and its digest for `/setup` too
  (`scripts/connect.py`).
- `/mac/download` points to the newest archive of the command.

No workflow deploys this Worker any more. `wrangler.toml` and `_headers` are its settings, should a person deploy the
last feed again by hand: `python3 scripts/company.py render updates/wrangler.toml`, then `wrangler deploy` with that
file and the files of the feed in `public/`.

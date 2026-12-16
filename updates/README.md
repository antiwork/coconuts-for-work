# coconut-updates

The Cloudflare Worker `coconut-updates` serves the feed of the `coconuts` command at
`https://coconuts-updates.acme.example/mac/command.xml`. It serves static assets only: the feed and the archives that it names.
The feed has the format of a Sparkle appcast; `coconuts update` reads it (mac/Sources/CoconutKit/CommandUpdate.swift).

The **Mac release** workflow builds `public/` with `scripts/mac_feed.py`, then runs `wrangler deploy` with this folder's `wrangler.toml`.
The Worker keeps no files between deployments, so each release downloads the archives that it keeps from the live feed.
The feed keeps its newest five archives. Cloudflare accepts at most 25 MiB for each file.

The Worker also serves two files for one-screen onboarding:

- `/install` is `updates/install.sh`. `curl -fsSL https://coconuts-updates.acme.example/install | bash` installs the newest notarized `coconuts` command in `~/Library/Coconuts`, runs `coconuts install` and starts Coconuts. It pairs no phone: its last line gives the pair command. An older message of the iPhone adds `-s <code>`, and the script puts that code in the pair command. It holds no secret.
- `/mac/download` (`_redirects`) points to the newest archive of the command.

A change to `install.sh` goes live with the next Mac release, because the release deploys this Worker.

`_headers` gives the feed a cache time of five minutes, and each archive one day. A path that does not exist answers 404.
The relay Worker `coconut-push` is a different Worker. A release never deploys it.

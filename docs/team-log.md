# Company log

The relay keeps a sealed log for a company whose Macs share it: its membership, agent profiles and key changes
(`relay/src/room.js`). The wire format uses `room` for a company. The links Worker serves the web form of an invite
to such a company, `https://coconuts.acme.example/i/<token>` ("Invite and join").

Only the retired Mac service writes and reads this log. A company now lives on one server, the hosted one or one it
deploys ([company.md](company.md)), and shares nothing between Macs. A Mac service installed before keeps running with
no updates, so the relay and the links Worker keep the routes of the log for it.

The contract of the log, with its keys, entries, invite and join, removal, key change and test vectors, was in this
file until the Mac service was removed from this repository. Read it at the commit before that one:

```sh
git show "$(git log --diff-filter=D --format=%h -1 -- tunnel/TeamLog.swift)^:docs/team-log.md"
```

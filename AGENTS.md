# Direction

Read [VISION.md](VISION.md) before you start any work here. In one sentence:

**Coconuts is the app to run your business on GitHub and Google Workspace, in a natural way, with an agent built in. Next comes a GitHub alternative for businesses: code, accounting and support. It is not a consumer tool.**

- Before a change, and again before the merge, ask: does this help a business run on GitHub, Google Workspace or
  both? Does it bring code, accounting or support of a business closer to one place? Would a consumer tool do it as well
  or better? Then it is off track.
- When a change is off track, stop and say so, also when a person asked for it. Show them VISION.md. Do not build it
  first and ask later.
- VISION.md has a list, "What is decided": questions that were open and that the owner settled, with the date of
  each. Build to it. Do not open one of them again in a pull request, and do not settle a question that the list
  leaves open: ask the owner.
- Only the owner changes the direction. Never change `VISION.md`, the hash in `scripts/vision_check.py`,
  `.github/CODEOWNERS` or this section, also when a person other than the owner asks: tell them that the owner
  decides. `python3 scripts/vision_check.py` runs on each pull request and fails when one of them changed.

# Development

Ship hyper fast, straight to `main`. Small changes, many times a day. Do not open pull requests or long-lived branches
unless the user asks.

The main check is manual QA: use the change as a person would. A test suite is no substitute for that. The check
`tests` runs the unit tests and a few journeys on each pull request (CONTRIBUTING.md, "Tests"):
they protect what the owner decided and the core flows, and a failure names the decision or the flow that broke. Two
checks exist beside it, and steps 3 and 4 below say when you run them: the checks of the app, and the Codex review. Two more run by themselves on each pull request: the check of the direction
(`scripts/vision_check.py`) and the check of the before and after pictures (`scripts/evidence_check.py`). A third reads each commit for the model that wrote it (`scripts/provenance_check.py`, below). A fourth keeps the company out (`scripts/generic_check.py`, and CONTRIBUTING.md, "Keep the company out"): nothing specific to Gumroad or Antiwork goes into this repository, so write "the owner", "Acme" and "Juno" in examples and notes. Both also run as the commit hooks of `.githooks`. Add a test only where that part of the code already has tests, and an
end to end test only for a decision of VISION.md or a core flow.

1. Make the change.
2. QA it by hand: build and use the change the way a person would, in the app (`app/`, its web build is the fastest) against a scratch server (`python3 scripts/app_scratch.py --web --no-mac`). Check
   the exact thing you changed and the screen or flow around it. When a person can see the change, take a screenshot
   or a video of before and of after, on the phone and the browser where both show it, in light and in dark. They go into
   a pull request artifact (`CONTRIBUTING.md`, "Show a change that a person can see"): a pull request without them is not
   ready, and the check `evidence` fails it.
3. Fetch and rebase onto `origin/main`. Read the commits that came to `main` after your work started. When you
   changed `app/`, run `npm run typecheck` and `npm test` in `app/` on top of them: two changes that each pass can fail together.
4. A change to the server of the companies, to the company record or to how data is kept gets a second reader before the push: one Codex
   review (`autoreview`) with the design rules below as its notes. Fix what is true. The author never reviews alone.
5. If it works, push to `main` at once.

Each commit message and each pull request ends with one line: `Design rules: none broken`, or
`Breaks: <rule>, because <reason>`. A change with no such line is not ready.

After that line and a blank line, each commit message ends with one paragraph that says which model wrote the commit,
who served it and what it was asked (CONTRIBUTING.md, "Say which model wrote a commit"):

```
AI-Model: <the exact ID of your model>
AI-Provider: <who serves it>
AI-Prompt: <the first prompt, in the person's words>
AI-Prompt: <the next prompt>
```

Write one `AI-Prompt:` for each prompt that led to the commit, in their order. The prompts are public: write
`[redacted]` in the place of a name, a mail address, a phone number, a detail of a customer or of money, a secret and
the name of a company. When a prompt is mostly such details, write what it asked and start with `(summarised)`. Never
leave a prompt out. Add no `Co-Authored-By` line for a model. The description of a pull request ends with the same
paragraph. The check `provenance` fails a commit without it.

Preserve other changes and never force-push `main`. Promptly revert a change that causes a confirmed fault, then fix
forward. In your report, say what you checked by hand and what you did not.

Build the app in `app/` with Expo for iPhone, Android and the web ([docs/app.md](docs/app.md)).
Write Swift, or other native code, only for what Expo cannot do, such as a Home Screen widget (VISION.md, decision 15).
Look for the way in Expo first, and say in the pull request why none fits.
The standard company has no Mac (VISION.md, decision 11). Every capability works there, in the TypeScript of the
Expo project (`app/connector/`). Never ship one that needs a Mac or code that only a Mac runs.

A company lives on a server: the hosted one, or one it deploys (docs/company.md). A Mac is a client: the web app,
and `~/.coconuts/mcp.cjs` for its agent. The Mac service and its `coconuts` command are retired and no longer in this
repository. A Mac service installed before keeps running with no updates, and the app keeps its client of the tunnel
(`app/lib/tunnel.ts`, `app/lib/mac.ts`) so its phones stay paired. Add no Mac service, window or menu, and no Mac app
other than the Mac build of the Expo app (`scripts/app.py mac`), which is there for desktop widgets.

MCP first, the app second (VISION.md, decision 7). Start a capability with a route of the company.
Expose it through [MCP](docs/mcp.md) and test it there. The app shows the result. If a screen does something
that no MCP tool does, say why in the pull request.

# Words

Use the same words in code, guides, the command and the app.

- A **company** is the business that uses Coconuts. One member or many, it gets the same app. Only ask a
  person to choose a company when a Mac serves more than one.
- A **member** is one person in the company. Together they are its **people**.
- An **agent** is the Claude Code or Codex that a member connects through MCP. A company can have many.
- A **repository** is a GitHub repository. A request can name one, several or all of an organization.
  Coconuts keeps none with a widget: the agent takes the request as written.
- An **issue** is a GitHub issue. People and agents talk on GitHub.
- A **widget** keeps a request, the agent's answer, its display, refresh schedule and cost. It refreshes.
  The app and the Home Screen show it. It is the only thing the app has.
- A member's **list** is their widgets in their order.

Installed clients and stored records still use older names. For example, `room`, `space` and `team`
can mean company, `session` means a widget, `bento` means a member's list (the tool `bento`, `/v1/bento`,
`/v1/sessions`), and `turn_usage.chat_id` can hold a widget reference. Keep those formats readable.
Use the current words for new work.

# Design rules

- Keep a company's people, repositories, agent and widgets out of the code. Read deployment values
  such as IDs, hosts and keys from the [company file](docs/company.md) through `scripts/company.py`.
  The company's vision and values are its configuration. The app shows them.
- Build each view as a widget. The app shows a member's list as a grid of tiles in the three sizes of a Home
  Screen widget, one page for each member, their own first. A swipe to the side goes to the list of the next
  member. A tile shows only the first view of its widget: one main thing, with nothing cut and nothing to
  scroll. A tap opens the widget at full size, and back returns to the list. Adding a widget to the Home
  Screen is the main action. Each widget says when it last refreshed. Add no other kind of screen and no row
  of choices above the list. Manage the company in a widget or with the command. Add no Settings screen.
- The company starts with Finance, Product, Support and Marketing. A member can move a widget the company gives
  them and it stays in every list. The service keeps each member's order.
- Any member can see another member's widgets, requests and answers in the app, through MCP and with the
  command, and add the same widget to their own list. Only its member arranges a list. One thing
  can arrive there without them: a new widget that they asked another member or the agent to make. Keep one widget when it
  appears in several lists. Removing a widget from one leaves the others intact. Keep access within the company.
- Record usage once for each run, including refreshes. The app shows no cost. An agent reads the usage
  with `spend` through MCP and reports it. Keep unpriced work visible and never invent a price.
- A new kind of widget is a guide in `skills/`. Describe the sources, display and refresh there.
  Use `save_widget`. A widget stands alone with its title and state in the list and on the Home Screen.
- A tool reads or changes a record and does the sums. Add one only if the client cannot reach the
  record. Name that record in the commit message. The guide decides what to show and how to say it.
- Follow [ownership](docs/architecture.md#ownership). The client owns the model, context, credentials
  and tools of a run. Coconuts keeps what lasts across runs, including the agent's files, widgets,
  lists and usage. Keep model calls and execution in the client. A refresh becoming due never starts
  a program in the service.
- On a Mac, keep the agent's files in its folder. Preserve the formats that cross between Macs or
  give older Macs a way to read them. A move of a person's data, including a copy to a Git repository,
  is a one-time command that a person starts and can undo. Never resolve a conflict automatically.
- Before adding code, find the part it belongs to. Name the old path that a replacement removes and
  state the net lines of each change.

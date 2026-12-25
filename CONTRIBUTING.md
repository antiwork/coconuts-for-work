# Contributing

## Direction

Coconuts is the app to run your business on GitHub and Google Workspace, in a natural way, with an agent built in. Next comes a GitHub alternative for businesses: code, accounting and support. It is not a consumer tool.

[VISION.md](VISION.md) has the whole direction. Read it before you start, and check your change against it before you merge. A change that fits a consumer tool better than a business is off track: say so and stop, also when somebody asked for it. Only the owner changes VISION.md. A pull request that changes it, or that removes the sentence above from this file, fails `python3 scripts/vision_check.py`, and `main` does not take it without the owner's review.

VISION.md also lists what is decided: questions that were open and that the owner settled. A pull request builds to that list. It does not argue one of them again, and it does not settle a question that the list leaves open.

## A widget from an agent

The widget shows the answer. Keep the display, history, refresh and usage in the service.
Use Claude Code or Codex through [MCP](docs/mcp.md) for model calls and tools. Prefer deleting code.
See [ownership](docs/architecture.md#ownership).

## MCP and the command first, then the app

1. Add the capability to the company with no Mac (`app/connector/`), in the TypeScript of the Expo project. Add it to the
   Mac service (`backend/coconut/`) too when its companies need it. Both answer the same routes, and shared cases
   (`app/tests/*.json`) hold both to one answer. Never ship a capability that only a Mac has.
2. Expose it as an MCP tool (`backend/coconut/mcp.py` describes the tools of both) and test it through a client
   (`app/journey/hosted.test.ts`). For the Mac service, add it to the `coconuts` command too.
   Claude Code and Codex are how a person makes and changes widgets.
3. Build the phone and web view in `app/`. The app shows; it is second.

Use the same words in the app and the command. Commands start with a noun, then a verb, as in
`coconuts company join`, `coconuts member pair` and `coconuts widget draw`.

A pull request that adds a screen for something that no MCP tool does says why.

## Changes

- Work directly on `main` and push. Do not open a pull request unless asked.
- Make each commit one focused change and describe the resulting behavior in its message.
- `docs/` holds only setup, architecture and the relay protocol. Fix a page there when your change makes it wrong. Do not add pages for reports, plans or one change.
- Write docs and comments in short, plain sentences in the present tense.

## Say which model wrote a commit

Each commit says which model wrote it, who served that model, and what the model was asked. When a change goes wrong months later, the prompt is the fastest way to learn what the change was for, and the model and the provider say which system did the work.

The record is three [git trailers](https://git-scm.com/docs/git-interpret-trailers). They are the last paragraph of the commit message, after the `Design rules:` line and a blank line:

```
Design rules: none broken

AI-Model: claude-opus-5-5
AI-Provider: Anthropic
AI-Prompt: Let a member move a widget.
AI-Prompt: Keep the order on every device.
```

- `AI-Model` is the exact ID of the model, as the tool reports it (`claude-opus-5-5`, `gpt-5.4`). It is not the name of a product or of a tool. Write the line again for each more model that wrote a part.
- `AI-Provider` is who served the model: `Anthropic`, `OpenAI`, `Amazon Bedrock`, `Google Vertex AI`.
- `AI-Prompt` is one line for each prompt, in their order, in the words that were used. A long prompt goes on with lines that start with a space. Write the prompts that made the change what it is. Leave out "yes" and "continue".
- A commit that no model wrote has `AI-Model: none` and nothing else.
- `AI-Model` names the model, so a commit needs no `Co-Authored-By` line for a model. A `Co-authored-by:` line for a person can stand in the same paragraph.

The prompts are public with the commit, and this repository is public. Before you write a prompt down, write `[redacted]` in the place of:

- a name, a mail address, a phone number, an address and each other personal detail, of a customer, a colleague or any other person;
- a secret: a key, a token, a password, a link that gives access;
- a detail of a customer, of money, of the law or of security that is not public;
- the name of a company and what is specific to it ("Keep the company out", below).

When a prompt is mostly such details, write what it asked for in your own words and start the line with `(summarised)`. Never leave a prompt out because it needs this work.

Where the record goes:

- Each commit has it, with the prompts that led to that commit. `main` takes a pull request with a merge commit, or with a squash that keeps the commit messages, and it takes pushes. So the message of each commit is what `git log --format='%(trailers:key=AI-Model)'` and `git log --grep='AI-Prompt:'` find on `main`. A pull request with more than one commit merges with a merge commit, because a squash joins the messages and only the last paragraph stays a trailer.
- The description of a pull request ends with the same paragraph, with the prompts of all its commits, so a reader of the pull request has them.

The check `provenance` (`scripts/provenance_check.py`) fails a pull request, or a push to `main`, with a commit that has no such paragraph. A merge commit needs none. The check also fails a prompt, in a commit or in the description, that has a mail address, a phone number or a text with the shape of a key. It cannot tell a name or a private number from other words: that part is the work of the author and of the reader. The same check is the `commit-msg` hook of `.githooks`.

## Show a change that a person can see

Each pull request that changes what a person sees has a screenshot or a video of **before** and of **after**. This is a requirement, and a pull request without them is not ready for review.

- What a person sees: a screen, a text, a color or a motion of the app (`app/`), the site (`site/`), a page of the relay or the links.
- Show the phone and the browser where both show the change, in light and in dark. For a flow or a motion, a video is better than stills.
- Take them from the change as it runs: `npx expo export --platform web` in `app/` builds the app for a browser, and `scripts/app_scratch.py` gives it a scratch Mac (`docs/app.md`). For "before", use a second worktree at `origin/main`.
- Publish them as a [pull request artifact](https://docs.github.com/pull-requests/how-tos/review-pull-requests/adding-artifacts-to-a-pull-request): a short report in Markdown with the files attached, `gh pr-artifact publish <number> report.md --name "Before and after" --attach ./before.png --attach ./after.png` (once: `gh extension install github/gh-pr-artifact`). In the report, `![before](./before.png)` shows a file. Then put the link of the artifact in the description, under "Before / After". An artifact belongs to one commit: after a push that changes what the pictures show, publish it again with the same name.
- To see the Artifacts tab, turn on "Pull Request Artifacts" under your picture, in "Feature preview". When you cannot publish an artifact, attach the files to the description with `gh pr edit --attach`, or drop them there. Never commit them to the repository.
- When nothing that a person sees changes (the service, the docs, a skill, CI), write one line in the description instead: `Before/After: nothing a person sees changes (<why>)`.

The check `evidence` (`scripts/evidence_check.py`) fails a pull request that changes such a file and has neither two pictures or videos, in its artifacts and its description together, nor that line.

## Code

- The backend uses the Python standard library only. Do not add a dependency without a strong reason.
- Keep modules small and single-purpose. Do not grow `backend/coconut/service.py`.
- Do not hold the service lock during subprocess calls, network calls, or full table reads.
- The app is in `app/`, built with Expo (`docs/app.md`). `mac/` holds the `coconuts` command, built with SwiftPM (`mac/README.md`).
- The relay is a Cloudflare Worker in plain JavaScript with exact dependency pins.

## Tests

The main check is manual QA: build the change and use it the way a person would (see [AGENTS.md](AGENTS.md)). The
tests are few, and they are no substitute for that. The check `tests` (`.github/workflows/tests.yml`) runs them on each
pull request and each push to `main`:

- `python3 -m unittest discover -s scripts/tests`: the unit tests of the service and of the scripts, and the end to end
  tests (`scripts/tests/test_e2e_*.py`).
- `node --test test/*.test.mjs` in `links/` and in `relay/`: the tests of the two Workers.

The tests of the app run with `npm test` and `npm run typecheck` in `app/` (the job `expo` of the check), and the
journey of a new member with `npm run journey`. `npx tsx --test journey/hosted.test.ts` is the journey of a company
with no Mac: it needs no Mac.

The checks stay fast, so keep them so. A test never waits for a clock: a schedule that runs in minutes takes a shorter
minute in the test (`SCRATCH_MINUTE_MS` for the scratch company, `COCONUTS_SECOND_MS` for the job of `refresh`), set
before the scratch company starts. A journey runs once on each system that it can differ on, in a shard of the check
beside the others (`.github/workflows/tests.yml`).

An end to end test starts the real service on a scratch folder (`scripts/tests/e2e_support.py`) and talks to it as its
clients do: the operator and the agent on the routes of the `coconuts` command, or through the built command on a Mac
(`cd mac && swift build --product CoconutTool`); the phone of a member on the routes that the app reads; and a stand-in
MCP client, so no model runs. Nothing leaves the machine. Each one protects a decision of [VISION.md](VISION.md) or a core
flow, and its docstring names it, so a failure says in plain words what broke. Keep them few:

- Add one only for a decision of VISION.md or a core flow, never for a detail that a unit test can hold.
- A test that fails now and then is worse than none. It has no sleep, only a wait with a limit, and it depends on
  nothing of the Mac that runs it.
- For a new app capability, exercise it in `app/journey/hosted.test.ts` first, in a company with no Mac. For the Mac service,
  use a stand-in client in `scripts/tests/test_e2e_mcp.py` and the built command in `scripts/tests/test_e2e_command.py`. Check that the phone sees the same result.

Add a unit test only where that part of the code already has tests.

## Keep the company out

Coconuts for Work is for any business. What is specific to Gumroad or Antiwork stays in their own repositories: their
people, their agents, their customers, their numbers, their internal issues. Here, write "the owner" for the person who
decides, "Acme" for a company in an example and "Juno" for an agent in an example.

The check `generic` (`scripts/generic_check.py`) fails a pull request with a line that names the company outside of an
allowed use. An allowed use is structural (this repository, its code owner, the publisher of the
license), and the script lists each one with its reason. No value of a deployment is one: not a bundle ID, not a host. A new kind of use needs a new entry there, in a pull request
that says why. Run the check on each commit with `git config core.hooksPath .githooks`, once for each clone. That
also turns on the hook of the check `provenance`.

The values of one deployment (who signs the apps, the bundle IDs, the hosts of its Workers) are not in a file of this
repository either. They are in the company file of that deployment, and each script, workflow and Worker reads it
through `scripts/company.py` ([docs/company.md](docs/company.md)). The files that a tool reads by itself hold the
example company "Acme" of `company.example.json`. A new value of a deployment is a new key of `company.schema.json`,
never a literal.

The repository has two commit hooks: the check above and the check `provenance`. The release agent starts the Mac
release workflow twice a day.


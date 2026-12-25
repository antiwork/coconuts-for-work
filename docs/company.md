# The company of a deployment

Coconuts for Work is for any business. One company builds, signs and hosts a deployment of it: the apps under its
Apple team, and three Cloudflare Workers under its account. The repository names no such company. Each value of a
deployment is in one JSON file, its company file.

There are two kinds of settings, and they are apart:

- **The company file** says who builds and hosts: this page. It is a setting of a build.
- **The settings of a company in the app** say what the people of a company see in the app. They are in the service, not in a
  build.

## Vision and values

Call `company_settings` over MCP with `vision`, `values` or both. Call it without those fields to read the
settings. In a [company with no Mac](#companies-with-no-mac) its first person changes them. On a company’s Mac the command does the same.

```sh
coconuts company settings set vision "Deliver orders in a day." values "Keep promises. Show the work."
coconuts company settings
```

Use plain text, up to 1,000 characters per field. An empty string clears that field. An omitted field
stays as it is. For text that looks like an option, use `coconuts company settings set vision -- "--example"`.
A Mac keeps both in the company’s `settings.json`, and a company with no Mac in its own record. Everyone in the
company can read them. Open a company widget such as Product to see them under the company’s name.
A company with neither set sees no extra text.

## The file

`company.schema.json` describes each key. `company.example.json` is the example company "Acme": a fresh clone builds
with it, and the tests run with it. Its hosts end in `.example`, a name that no real host can have, and that is how
each part knows the example company: it builds and runs its tests, and it installs, signs and deploys nothing.

The file describes two things, and a company fills in one or both.

**A server.** The Coconuts service on the Macs of a company that chooses to run its own. Only `relay.url` is required.

| Key | What it is |
|---|---|
| `relay.url` | The relay: where a Mac makes a new company, registers the route of its phones and sends notifications. |
| `links.host` | The host of the web form of an invite link. The helper of a service that is built from a clone gets it (`scripts/team.py build`). Without it, that helper makes web links of the example host: share the `coconut://team/…` form. |

**A publisher.** A company that builds its own apps and hosts their services. It fills in each other key too
(`x-publisher` of the schema lists them, and a build or a deploy without one of them fails with one line):

| Key | What it is |
|---|---|
| `publisher`, `apple_team_id` | The legal name in the Developer ID certificate, and the Apple team that signs the apps. |
| `bundle_ids.phone`, `bundle_ids.exact`, `bundle_ids.mac` | The iPhone app of the App Store; the app of `app/` (a cable build, Android); the `coconuts` command of `mac/` (its bundle id and preference domain; no Mac app ships since #800). |
| `mac.label_prefix` | The start of the launchd labels of a Mac: `<prefix>.service` (the LaunchAgent of the service), `<prefix>.update` (the hourly update check), `<prefix>.relay`, and `<prefix>.tunnel` of an earlier install. |
| `mac.sparkle_public_key` | The public half of the key that signs each archive of the update feed of the `coconuts` command. |
| `updates.url`, `updates.worker` | The update feed of the `coconuts` command (`updates/`), which also serves the install script at `/install`. |
| `app_updates.url`, `app_updates.worker`, `app_updates.certificate` | The over-the-air updates of the Expo app (`scripts/app.py`): the address and the name of their Worker, and the certificate of the key that signs each update. Optional: without it the app takes no updates. The same app runs in a browser at `app_updates.url`, and the site says "Log in" only with it ("The store links of the site"). |
| `links.zone`, `links.worker` | The invite links (`links/`): the zone of `links.host`, which is an associated domain of the apps, and the name of the Worker. |
| `relay.worker` | The name of the Worker of the relay (`relay/`). |
| `site.url`, `site.worker`, `site.support_email`, `site.iphone_url` | The public site (`site/`): its address, its Worker, the mail address of the privacy page, and where `/iphone` sends a person for the iPhone app. |
| `app_updates.connector` | Optional OAuth callbacks for `claude` and `chatgpt`, optionally `codex`, and a distinct Cloudflare `rate_limit` namespace ID. `companies`, a second namespace ID, lets anyone start [a company with no Mac](#companies-with-no-mac). See [the connector](#hosted-connector). `sign_in` lets people [sign in with an account of the company](#sign-in-with-an-account-of-the-company). |
| `android_url` | Optional address for the Android download. The invite uses this and `site.iphone_url` for the phone. |
| `stores.app_store_url`, `stores.google_play_url` | Optional. The pages of the apps in the App Store and in Google Play, each from the day that its store shows the app to everyone. The site shows the button of a store only with its link ("The store links of the site"). |
| `cloudflare_account_id` | The account of the Workers. |


A file may have a key at the top that a commit does not know yet: `check` names it and goes on. So the file of a
deployment gets a new key before the commit that reads it merges, and a new key is always a new key at the top. A
wrong known key fails.

No value is a secret: each one is in a shipped app or in a public address. The keys that sign stay secrets of the
GitHub environments.

## Use the standard app with your own server

The standard app is the app of a publisher, in the App Store and in the web, with its `coconuts` command for the Mac. A company uses it as it is and runs
the service on its own Macs: its widgets, lists and agent stay there. It builds nothing.

- **Install the `coconuts` command of the publisher** with its install script. Its source package carries the company file of the publisher, so the
  service of the Mac has the relay of the app with no file of your own. This is the path of the README.
- **Or run the service from a clone.** A clone has no company file, so it is the example company and reaches no relay.
  Write `company.json` with the values of a server, which the publisher of the app publishes at `/server.json`
  of its site (`scripts/company_site.py`): `curl -fsSL <site of the publisher>/server.json > company.json`.

What ties a server to the publisher of its app:

- **The relay.** The app of a phone reaches one relay, the one of its publisher: the address is in the binary and in
  its permissions. A pairing code needs the phone and the Mac on that relay, and a pairing link carries the relay of
  the Mac, which the app refuses when it is another one ("This Mac uses another Coconuts server"). So a server pairs
  with the standard app only through the relay of its publisher. The relay sees route ids, timing and sizes, never
  content.
- **Notifications.** The push credentials belong to the publisher of the app, and the phone registers its route on
  the relay of the app. A server sends through that relay, or its phones get no notification.
- **Invite links.** The web form of a link opens the app only on the host of the publisher (`links.host`, an
  associated domain of the app). The `coconuts` command of the publisher makes links with that host. A link carries the relay of
  its company inside, so the Macs of a company can keep their company log on another relay; their phones still
  reach them through the relay of the app.
- **Updates of the `coconuts` command.** They come from the feed of the publisher, signed with its key, with its company file.

A relay of your own does not work with the standard app: the phone cannot pair. That needs your own app.

## Fork the app

A company that publishes its own apps fills in the whole file: its Apple team and bundle ids, its relay, links and
updates Workers, its keys, its App Store record and its site. Then:

```sh
python3 scripts/company.py check --release            # the file is complete and is not the example
gh secret set COCONUTS_COMPANY_JSON --repo <owner>/<repository> < company.json
cd relay && npm run deploy                            # and links/: the Workers of the company
python3 scripts/company_site.py deploy                # the site, with /install and /server.json
```

The release workflows build the apps with the file of the secret. Its Macs install with
`curl -fsSL <site.url>/install | bash`, which is `updates.url` + `/install`.

## Where a deployment keeps its file

`scripts/company.py` takes the first of these:

1. The file that `COCONUTS_COMPANY` names.
2. `company.json` at the root of the checkout. Git ignores it.
3. `~/.config/coconuts/company.json`, for every checkout and worktree of one Mac.
4. `company.example.json`.

On GitHub, the repository secret `COCONUTS_COMPANY_JSON` holds the content of the file. Each release workflow runs
the step `.github/actions/company` after the checkout: it writes the file from the secret, outside of the checkout,
names it in `COCONUTS_COMPANY` and checks it. When the secret is not set, the run fails there with one line, so no run
builds the example company for a store.

No value of the file is a key, yet it is a secret and not a variable: GitHub prints what a step is given, and anyone
can read the log of a run of a public repository. The step also hides each value by itself
(`company.py github-masks`), so a later line that names one, such as the publisher in the environment of a step,
shows `***`. A deployment that still holds the file in a variable of the same name keeps working: set the secret, then
delete the variable (`gh variable delete COCONUTS_COMPANY_JSON`). The logs of earlier runs keep what they printed until
they are deleted or expire.

```sh
gh secret set COCONUTS_COMPANY_JSON --repo <owner>/<repository> < company.json
python3 scripts/company.py check --release    # says which company, and from which file
```

## How a file of a tool gets the values

Some tools read a value only from a file of their own. The committed file has the values of the example company, and
`FILES` of `scripts/company.py` lists which values each file has. A render changes those values and keeps each other
byte. It fails when a value of the example company is left in what the tool reads.

| File | How to build with your company |
|---|---|
| `links/wrangler.toml`, `relay/wrangler.toml` | `npm run deploy` in the folder. It writes `wrangler.company.toml` and deploys that file. |
| `updates/wrangler.toml`, `updates/install.sh` | The workflow "Mac release" renders the first and deploys it, and `scripts/mac_feed.py` writes the install script of the company into the feed. |
| `site/` | `python3 scripts/company_site.py build` writes the site of the company into `build/site`, and `deploy` deploys it. |
| `tunnel/TeamLog.swift` | It has the host of the invite links. `scripts/mac_command.py` compiles and packages the file of the company, and `scripts/team.py build` compiles it in a checkout. |
| `README.md`, `docs/`, `skills/` | They name the hosts and the ids of the example company. The source package of an install carries them with the values of its company (`render_text`), so the agent of a Mac reads the install command and the labels of its own deployment. |

A plain
`wrangler deploy` reads the example company, which names an account that does not exist, and fails.

## The store links of the site

The page of `site/` claims no store. As it is committed, and for a company file without `stores`, it names no store,
has no link to `/iphone` and says nothing of a review or a test: a missing link does not say where an app stands. Its
first button is "Start a company" where people can start one with no Mac (`app_updates.connector.companies`, the parts
`start` and `no-start`), and "Set up your Mac" elsewhere. `/iphone` stays as a redirect to `site.iphone_url`, for links that are out already.

Add a link on the day that its store shows the app to everyone. Then build and deploy the site again.

```json
"stores": {
  "app_store_url": "https://apps.apple.com/app/id1234567890",
  "google_play_url": "https://play.google.com/store/apps/details?id=com.acme.coconuts"
}
```

| Link | What the site does with it |
|---|---|
| `stores.app_store_url` | A button says "Download on the App Store". `/iphone` goes to this page instead of `site.iphone_url`. |
| `stores.google_play_url` | A button says "Get it on Google Play" and goes to `/android`, a redirect to this page. Without the link the site has no `/android`. The package of the link must be `bundle_ids.phone`. |

Each link switches alone. The schema checks the shape of a link: an App Store address that ends in the id of an app,
and a Google Play address with one package. It does not check that the store shows the app. The page has
no QR code: a picture of one address would send the visitors of each company to one site.

The web app switches in the same way, with `app_updates.url`. The Worker of the updates serves the same app to a
browser at that address ([docs/app.md](app.md)). With it, the page says "Log in" in its top, in the part for a team
and in its foot, and "Open in your browser" beside the buttons of the stores. Each one goes to `/app`, a redirect to
that address. The address must be one that a browser can pair at: HTTPS, a host in small letters, no port and no
path, and not the site itself. Without `app_updates` the page has no such link and the site has no `/app`, and the
step "Invite each member" speaks of one pairing link, with no step for the computer of a member. "Log in" makes no account
and asks for no password: a browser that is not paired shows the pairing screen, and the invite link of a member
pairs it, as it pairs a phone. The page says so beside the button. The example company has `app_updates`, so the
committed page has these links.

"Start a company" goes to `/start`, a redirect to the same address, where `app_updates.connector.companies` is set.
Elsewhere the page starts with a Mac.

In `site/index.html`, a part is the lines between two marks, and each mark stands on a line of its own. A part that
the committed page does not show is inside one comment (`<!--app-store:` to `:app-store-->`). A part that it shows
stands between two comments (`<!--web-app-->` to `<!--/web-app-->`). A part with `no-` before its name
(`no-app-store`, `no-web-app`, `no-start`) is for a company without the value. The committed page is the page of the example
company: it has a web app and no store link. `site/privacy.html` has the parts `start` and `no-start` too, so only a
site where people can start a company says what our server keeps. `PARTS` of `scripts/company_site.py` names the parts. A build reads the
page line by line. It fails when a mark is missing, not on its own line, inside another part or crossed with one, and
when the page that comes out links to a store or to the web app that the company does not have.

A Worker gets its values as variables of its `wrangler.toml` (`env.LINKS_HOST`). A workflow gets `COMPANY_PUBLISHER`,
`COMPANY_APPLE_TEAM_ID` and `COMPANY_DEVELOPER_ID` from the step.

## The coconuts command and an installed service

`scripts/mac_command.py` builds the `coconuts` command for the company of the file:

- **Info.plist** has the id of the bundle, the feed and the key of the updates, the relay, the start of the launchd
  labels (`CoconutLabelPrefix`) and the address of the iPhone app. The Swift sources name no company: the `coconut` tool
  reads these keys at each start (`mac/Sources/CoconutKit/Company.swift`). The id of the bundle is also
  its preference domain. A binary outside of the folder of the command (`swift build`) is the example company.
- **The LaunchAgents** are `<mac.label_prefix>.service` and `<mac.label_prefix>.update`, which `coconuts install` writes.
- **The source package** carries `company.json`, the file of the build. `scripts/deploy.py` installs it at the root of
  the install folder with the rest of the source, and there the service (`backend/coconut/company.py`) and the scripts
  (`scripts/host.py`, `scripts/tunnel.py`) read it. The order is the one above: `COCONUTS_COMPANY`, `company.json` of
  the folder, `~/.config/coconuts/company.json`, then the example.

A Mac that was installed before the company file gets the file with its first update, because the command brings its own
`deploy.py` and package. Until then, and for any install without a file, the service keeps the relay of the route
that its tunnel saved (`<data>/tunnel/route.json`), so its phones and its notifications go on. The relay of a company
that a Mac made or joined is in its database and never comes from the file. The service says at each start which
company file and which relay it has.

## The example company cannot become an install

A clone without a company file builds the example company. It cannot be taken for a deployment or touch one:

- The `coconuts` command of the example has its own bundle id, preference domain and labels. `coconuts install`
  refuses it with one line and writes no LaunchAgent.
- `scripts/deploy.py` refuses a package of the example company, and a package of one company over the install of
  another (other names of the LaunchAgents).
- `scripts/host.py install-service` and `scripts/tunnel.py install` write no LaunchAgent for it.
- `updates/install.sh` of the repository stops at its first line of work, `scripts/mac_command.py` signs no build of it,
  and `scripts/mac_feed.py`, `scripts/company_site.py deploy` and each release path refuse it.

## What is left in the repository

`ALLOWED` of `scripts/generic_check.py` holds no value of a deployment any more: only this repository, its code
owner and the publisher of the license.

## Hosted connector

Use the HTTPS `app_updates.url` as the issuer. Supply the exact HTTPS callback addresses
for [Claude](https://claude.com/docs/connectors/building) and
[ChatGPT](https://developers.openai.com/plugins/build/auth) in `app_updates.connector`.
The example uses their public callbacks. Check them against the registration screens
before release. Local clients may use a loopback callback with a high port and `/callback`.
A registration label never decides which app the approval names.

Set `MCP_KEY` as a **secret** on `app_updates.worker`. Generate 32 random bytes as
64 lowercase hex digits and send them privately to the secret store. Keep this value
out of the company file, builds and logs. Replacing it invalidates all existing
registrations, tokens and pairings at the Worker. Remove the old devices on the Mac.
The updates Worker needs the relay service binding, its `ConnectorGrant` SQLite Durable
Object migration and the rate limit binding generated by `scripts/app.py`. Without
connector settings or the secret, sign-in and `/mcp` are unavailable. Read
[what the Worker can see](mcp.md#what-the-hosted-connector-can-see) before enabling it.

## Companies with no Mac

`app_updates.connector.companies` is off until you set it. With it, the app at
`app_updates.url` shows "Start a company", and anyone who opens the app can start one.
The value is a second Cloudflare rate limit namespace: one address can start 5 companies a minute.

Each company is one `Company` SQLite Durable Object of the updates Worker, whose migration
`scripts/app.py` writes. Its names, widgets and values are encrypted with a key derived from
`MCP_KEY`. Whoever holds that key and the Cloudflare account can read them. A device keeps
a token, and the server keeps only the hash of that token. Replacing `MCP_KEY` makes every such
company unreadable, for good: there is no copy on a Mac.

The data of a company is erased when a person removes its last app device. A connection of Claude or Codex
that nobody uses for 30 days ends and leaves the company. Nothing erases a company that nobody opens. Taking `companies` out again
stops new companies. It does not touch the ones that exist.

## Sign in with an account of the company

`app_updates.connector.sign_in` lets people sign in at `app_updates.url` with GitHub, Google or both.
The server has one OAuth app for every company. A company sets up nothing: the company of a person is
their GitHub organization or their Google Workspace domain. It works with or without `companies`.

```json
"sign_in": {
  "addresses": "acme.example",
  "github": { "client_id": "<of the OAuth app>" },
  "google": { "client_id": "<of the OAuth client>" }
}
```

- **GitHub**: one OAuth app, with the callback `<url>/signin/github/callback`. The server asks for
  `read:org`, and reads who the person is and in which organizations they are an active member.
  An organization that limits OAuth apps is not seen until one of its owners approves the app. The person then
  reads which page of GitHub the owner opens, and can try again from there. `server` names a GitHub Enterprise Server.
- **Google**: one OAuth client of the type "Web application", with the redirect address
  `<url>/signin/google/callback`. Only a verified account of a Google Workspace comes in, and its domain is its company.
  Publish the app of the client ("In production"): the tokens of an app in testing end after 7 days, and its people sign in again.
- The secrets are secrets of the Worker: `GITHUB_CLIENT_SECRET` and `GOOGLE_CLIENT_SECRET`. A deploy keeps them.

### The address of a company

With `addresses`, each company has an address in that zone: `<name>.acme.example`. The first screen asks
for it before anything else.

1. A person types the name. An address that nobody has is theirs to take.
2. They sign in. A new address becomes the company of their organization. With more than one
   organization, they say which. Nobody takes the name of a GitHub organization that they are not in, and a
   Google Workspace takes only the name of its domain: `acme` for `acme.example`. An address that nobody
   pairs a device with in six minutes is free again.
3. From then on only the people of that organization or domain sign in at that address. The first one
   who signs in is in the company at once, with no invite.

A person who does not know the address chooses **Find my company** and signs in. They see the companies
of their own organizations or domain that exist, and choose one. The server remembers the last 20 addresses at
which people of an organization signed in, and the one with the name of the organization.

`https://<name>.acme.example` opens the app at `app_updates.url` with the company chosen. That address is
a way in. The app, the sign-in and the connection of an agent stay at `app_updates.url`, which must be
an address in the zone, for example `https://app.acme.example`. `scripts/app.py update` gives the Worker
the route `*.<zone>/*`. Add one proxied DNS record for `*` in the zone by hand. A custom domain of
another Worker in the zone keeps its address. Every other proxied name of the zone now reaches this Worker
first: a name that can be a company's opens the app, and a name that cannot (`www`, `docs`, `api`, `status`
and the like, `lib/address.ts`) goes on to what the zone has there. Each path of an address opens the app.

Without `addresses`, there is no first step: the company is the organization or the domain itself, and
a person of several organizations chooses one. `github.organization` and `google.domain` make a server
of one company: nobody else comes in.

### What the server keeps, and who stays

The server keeps the account as `github:<id>` or `google:<id>` with the person, and the name of the
account. A person who signs in again is the same person. The same human with a GitHub account and a
Google account is two people, and a company belongs to one organization or one domain, not both. The
sign-in ends with a link that pairs the device once, in five minutes.

The phone app has the same buttons. It signs in in the browser of the phone, and the end opens the app.
The app keeps a secret and gives the server its hash, and the link at the end pairs only with that secret.

To keep someone out, remove the account from the organization or the domain. The server keeps the token of the
account, encrypted with the records of the company, and asks GitHub or Google again when a device uses the
company, at most once an hour for each person. The devices of a person who no longer belongs are unpaired, their
agent too. So are those of a person who took back the access of the app, or whose organization no longer
approves it. When GitHub or Google gives no clear answer for 24 hours, the person signs in again.
The person and their list stay, and they are the same person when they come back. A check never erases a company,
also when nobody has a device any more.

What a check does not do: it does not look at people who came with an invite and no account, and it does not
stop a [webhook of a widget](mcp.md#a-webhook-for-one-widget). The lead removes a person in **People** or through their
agent for that. A person who signed in and whom the lead removes stays out, also while they are in the organization,
until the lead invites them again. They come back as the same person. This knows the account only: a person who came
with an invite and no account can still sign in with one. One person has at most 10 devices
from sign-ins: the oldest leaves when an eleventh comes.

Claude and ChatGPT are not accounts to sign in with here. They connect to a company as its agent
([Hosted connector](#hosted-connector)).

## A company on your own computer

This is a preview. It is not yet a replacement for the service of a company’s Mac.

```
cd relay && npm ci --ignore-scripts
cd ../app && npm ci
npm run company
```

The command builds the web app and runs the service of the companies under Node.js alone
([`app/service/host.ts`](../app/service/host.ts)): the same `Company` object as the hosted server, with no Worker and
no relay. It needs Node 22.13 or later and Python 3 for the build, and no Mac: Linux runs it too. It prints its address
and its folder when it is ready, and runs until Ctrl-C:

```
{"relay": "http://127.0.0.1:8790", "folder": "<checkout>/.runtime/company"}
```

Open the address in a browser of this computer and choose **Start**. The address serves the web app, the `/v1/`
routes under `/company/<route>` and `/mcp`, as the server of a company with no Mac does. People can start a company
here whatever the company file says, because this run reads only the example company.

The companies stay in the folder `company/` inside it: every record in the one file `companies.sqlite3`, and in `key`
the key that locks them. Stop the command and start it again, and they are there. Whoever has the folder can read
them, so keep it private. Without `key` nothing reads the records again. Back up the folder while the command is
stopped. Choose another folder or port with `npm run company -- --data <folder> --relay-port <port>`. Keep one port
for a folder: a browser keeps its device for one address, and the address of a webhook names it. Run one command for
a folder at a time.

Before, the command ran the companies in a local Worker with `wrangler dev` and kept them under `relay/` and `key` of
the folder. `npm run company -- --service worker` still does, and reads such a folder. Nothing moves the companies of
one kind to the other.

What the service of a Mac has and this does not have yet:

- **One command to install it.** This runs from a checkout with its packages.
- **A start with the computer.** It runs while its terminal is open.
- **Updates.** It runs the code of the checkout. Pull, then start it again.
- **Phones, for a person who installs it.** The service can run behind the tunnel of a Mac
  ([relay-transport.md](relay-transport.md#the-same-sidecar-in-typescript)): `host.ts --mac <folder> --tunnel-port <port>`
  beside `tunnel.ts run --backend 127.0.0.1:<port>`. A link of such a company names the route and the key of the
  tunnel, a phone pairs through the relay as with a Mac today, and its token works only with the key of that phone.
  `journey/mac.test.ts` does this with a browser. No command installs or starts the two yet, and `npm run company`
  alone still listens on `127.0.0.1` with no tunnel.
- **The `coconuts` command** ([mac/README.md](../mac/README.md)). Manage the company in the app and through `/mcp`.
- What every [company with no Mac](architecture.md#a-company-with-no-mac) lacks: a picture of an HTML widget for the
  Home Screen.

## An address of your own, deployed from main

`app_updates.url` can be an address in a zone of the company’s Cloudflare account, for example
`https://work.acme.example`. `scripts/app.py update` then makes it a custom domain of the Worker,
and the Worker has no `workers.dev` address beside it. Cloudflare writes the DNS record.

The workflow `Hosted deploy` runs `scripts/app.py update` on each push to main. It is off until the
repository variable `COCONUTS_HOSTED_DEPLOY` is `true`. Its environment `hosted` holds
`COCONUTS_COMPANY_JSON`, `COCONUTS_APP_UPDATES_KEY` (the private key of `app_updates.certificate`) and
`CLOUDFLARE_API_TOKEN`. The company file of that environment can name another Worker and another
address than the file of the releases. Then a push to main changes a server for tests, and the apps
of the stores keep their updates. Set `MCP_KEY` on that Worker once, by hand. A deploy keeps it.

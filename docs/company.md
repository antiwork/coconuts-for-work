# The company of a deployment

Coconuts for Work is for any business. One company builds, signs and hosts a deployment of it: the apps under its
Apple team, and its Cloudflare Workers under its account. The server of the companies is one of them: a company uses
the hosted server of a publisher, or deploys its own ("Fork the app", "An address of your own, deployed from main"),
or runs one on a computer of its own ("A company on your own computer"). No service is installed on a Mac. The
repository names no such company. Each value of a deployment is in one JSON file, its company file.

There are two kinds of settings, and they are apart:

- **The company file** says who builds and hosts: this page. It is a setting of a build.
- **The settings of a company in the app** say what the people of a company see in the app. They are on the server, not in a
  build.

## Vision and values

Call `set_company_settings` over MCP with `vision`, `values` or both, and `company_settings` to read them.
The first person of the company changes them.

Use plain text, up to 1,000 characters per field. An empty string clears that field. An omitted field
stays as it is. The company keeps both in its own record. Everyone in the
company can read them. Open a company widget such as Product to see them under the company’s name.
A company with neither set sees no extra text.

## The file

`company.schema.json` describes each key. `company.example.json` is the example company "Acme": a fresh clone builds
with it, and the tests run with it. Its hosts end in `.example`, a name that no real host can have, and that is how
each part knows the example company: it builds and runs its tests, and it installs, signs and deploys nothing.

The file describes two things, and a company fills in one or both.

**A server.** The Mac service of a company that ran its own. That service is retired: an installed one keeps running
with no updates, and this repository no longer builds it. Only `relay.url` is required.

| Key | What it is |
|---|---|
| `relay.url` | The relay: where a Mac made a new company, registers the route of its phones and sends notifications. |
| `links.host` | The host of the web form of an invite link. |

**A publisher.** A company that builds its own apps and hosts their services. It fills in each other key too
(`x-publisher` of the schema lists them, and a build or a deploy without one of them fails with one line):

| Key | What it is |
|---|---|
| `publisher`, `apple_team_id` | The legal name in the Developer ID certificate, which the terms page of the site also names, and the Apple team that signs the apps. |
| `bundle_ids.phone`, `bundle_ids.exact`, `bundle_ids.mac` | The iPhone app of the App Store; the app of `app/` (a cable build, Android); the retired `coconuts` command (the bundle id of its last release, which the links Worker and the installer name). |
| `updates.url`, `updates.worker` | The update feed of the retired `coconuts` command (`updates/`). It keeps serving the last release and the install script at `/install`. |
| `app_updates.url`, `app_updates.worker`, `app_updates.certificate` | The over-the-air updates of the Expo app (`scripts/app.py`): the address and the name of their Worker, and the certificate of the key that signs each update. Optional: without it the app takes no updates. The same app runs in a browser at `app_updates.url`, and the site says "Log in" only with it ("The store links of the site"). |
| `links.zone`, `links.worker` | The invite links (`links/`): the zone of `links.host`, which is an associated domain of the apps, and the name of the Worker. |
| `relay.worker` | The name of the Worker of the relay (`relay/`). |
| `site.url`, `site.worker`, `site.support_email`, `site.iphone_url` | The public site (`site/`): its address, its Worker, the mail address of the privacy page, the terms page and the site's Report a problem link, and where `/iphone` sends a person for the iPhone app. Read `site/terms.html` before your first deploy: its age, liability and law are the choices of this publisher, and only the name and the mail address change with your file. |
| `app_updates.connector` | Optional OAuth callbacks for `claude` and `chatgpt`, optionally `codex`, and a distinct Cloudflare `rate_limit` namespace ID. `companies`, a second namespace ID, lets anyone start [a company](#companies-on-the-server). See [the connector](#hosted-connector). `sign_in` lets people [sign in with an account of the company](#sign-in-with-an-account-of-the-company). |
| `site.examples` | Optional. What the widgets of the first page of the site show: [the examples of your company](#the-examples-of-the-first-page). Without it the page shows a made-up company. |
| `site.live` | Optional, and only with `site.examples`. The address of a file with newer values for those widgets: [live numbers](#live-numbers-on-the-first-page). Without it the page keeps the values of the build. |
| `android_url` | Optional address for the Android download. The invite uses this and `site.iphone_url` for the phone. |
| `stores.app_store_url`, `stores.google_play_url` | Optional. The pages of the apps in the App Store and in Google Play, each from the day that its store shows the app to everyone. The site shows the button of a store only with its link ("The store links of the site"). |
| `monthly_price_per_user` | Optional. The price for each user and month on your server, such as `$9`. The site names a price only with this key ("The store links of the site"). |
| `checkout_url` | Optional. The checkout that sells [a plan for the server](#a-plan-for-the-server) at `monthly_price_per_user`. Without it the server asks nobody to pay. |
| `free_days` | Optional, with `checkout_url`. After so many days of a company, [a new person needs a free seat](#a-seat-for-a-new-person). Nobody who is in the company loses access. Without it nobody needs a seat to join. |
| `cloudflare_account_id` | The account of the Workers. |


A file of an earlier commit may still have the key `mac`: `check` names it as a key that this commit does not
read, and goes on. A file may have a key at the top that a commit does not know yet: `check` names it and goes on. So the file of a
deployment gets a new key before the commit that reads it merges, and a new key is always a new key at the top. A
wrong known key fails.

No value is a secret: each one is in a shipped app or in a public address. The keys that sign stay secrets of the
GitHub environments.

## A Mac service installed before

The standard app is the app of a publisher, in the App Store and on the web. A company that installed the retired Mac
service of the publisher keeps it running with no updates, and the standard app still pairs with it. What ties it to
the publisher:

- **The relay.** The app of a phone reaches one relay, the one of its publisher: the address is in the binary and in
  its permissions. A pairing link carries the relay of the Mac, which the app refuses when it is another one ("This
  Mac uses another Coconuts server"). The relay sees route ids, timing and sizes, never content.
- **Notifications.** The push credentials belong to the publisher of the app, and the phone registers its route on
  the relay of the app.
- **Invite links.** The web form of a link opens the app only on the host of the publisher (`links.host`, an
  associated domain of the app).

The site of a publisher still publishes the values of such a server at `/server.json` (`scripts/company_site.py`).

## Fork the app

A company that publishes its own apps fills in the whole file: its Apple team and bundle ids, its relay, links and
updates Workers, its keys, its App Store record and its site. Then:

```sh
python3 scripts/company.py check --release            # the file is complete and is not the example
gh secret set COCONUTS_COMPANY_JSON --repo <owner>/<repository> < company.json
cd relay && npm run deploy                            # and links/: the Workers of the company
python3 scripts/company_site.py deploy                # the site, with /install and /server.json
```

The workflows build the apps and deploy the hosted server with the file of the secret.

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
| `updates/wrangler.toml`, `updates/install.sh` | The Worker of the feed of the retired Mac service, and its install script. No workflow deploys the Worker any more. `scripts/connect.py` renders the install script that the app's server serves at `/install`. |
| `site/` | `python3 scripts/company_site.py build` writes the site of the company into `build/site`, and `deploy` deploys it. |
| `README.md`, `docs/`, `skills/` | They name the hosts and the ids of the example company. |

A plain
`wrangler deploy` reads the example company, which names an account that does not exist, and fails.

## The store links of the site

The page of `site/` claims no store. As it is committed, and for a company file without `stores`, it names no store,
has no link to `/iphone` and says nothing of a review or a test. It says only that the phone apps are coming soon. Its
first button opens the app in a browser. `/iphone` stays as a redirect to `site.iphone_url`, for links that are out already.

Add a link on the day that its store shows the app to everyone, and only when that app can start or join a company on
the server at `app_updates.url`. Then build and deploy the site again.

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

The web app switches in the same way, with `app_updates.url`: its Worker serves the app to a browser
([docs/app.md](app.md)). With it, the first button and "Log in" go to `/app`, a redirect to that address. The address
must be one that a browser can pair at: HTTPS, a host in small letters, no port and no path, and not the site itself.
Without `app_updates` the page has no such link and speaks of no browser, the site has no `/app`, and the first button
leads to this guide.

The price switches in the same way, with `monthly_price_per_user`. With it, the page gives the price for each user and
month on your server. Without it, the page says that Coconuts charges nothing today. In both cases it says that Coconuts
is free on a server of your own. The key also puts the sections on payments into the terms (`site/terms.html`) and the
privacy page (`site/privacy.html`). Read them before you set it: they are your promise on renewal, refunds and a new
price. The key only changes these pages: it charges nobody.

The page tells a new person to sign in with GitHub or Google and start a company. So `deploy` refuses a company file
whose app lets nobody start one: `app_updates.connector` needs `sign_in` or `companies`.

In `site/index.html`, a part is the lines between two marks, and each mark stands on a line of its own. A part that
the committed page does not show is inside one comment (`<!--app-store:` to `:app-store-->`). A part that it shows
stands between two comments (`<!--web-app-->` to `<!--/web-app-->`). A part with `no-` before its name
(`no-app-store`, `no-price`) is for a company without the value. The committed page is the page of the example
company: it has a web app, no store link and no price. `PARTS` of `scripts/company_site.py` names the parts. A build reads the
page line by line. It fails when a mark is missing, not on its own line, inside another part or crossed with one, and
when the page that comes out has a link or a price that the company does not have.

### The examples of the first page

The widgets of `site/index.html` are examples: the ones in the film at the top, with the question to the agent, and the
three Home Screens below it, each with the person who made it. The repository holds the ones of a made-up company: its
numbers, its people and their faces (`site/faces`), and a line below the Home Screens that says so. Your site can show
your own. Set `site.examples` to a folder, counted from the folder of your company file (a full path works too):

```
examples/
  examples.json     one value for each example of the page
  faces/home-1.webp a picture for each one of site/faces, with the same name: the person behind a Home Screen, cut out,
                    a square of 400 pixels with no ground, the head in the upper half and the shoulders down to the
                    lower edge
```

`examples.json` is one object. Each key is the name of an example in the page, where it stands as the last attribute
of an element:

| In the page | The value | What a build writes |
|---|---|---|
| `data-ex="film.a.number"` | A text or a whole number. | The text of the element. |
| `data-ex-bars="film.a.bars"` | A list of at most 60 numbers, each from 0 to 1,000,000,000,000. | A bar for each number, as high as the number is of the largest one. An empty list leaves the place without bars. |

A build takes all of them or none. It fails when the page shows a key that your file has no value for, when a value
has no place in the page, and when the folder holds another file, holds a link in place of a file, or lacks a face.
So a page can never show your numbers beside the made-up ones, and a build that fails leaves the site of the build
before as it was. One key is `home.note`, the line below the Home Screens: say there where your numbers come from and
when you read them. A build writes them once, so give each widget a date ("As of May 1") and not "Updated just now".
Use only what you may publish: the page is public.

In the film, three widgets turn from yesterday to today. `film.a`, `film.b` and `film.c` have both sides: the keys with
`was` (`film.a.was.number`) are what the widget said 24 hours before.

### The film of the first page

The film at the top of `site/index.html` follows the scroll of the reader: messages of agents fall on a phone, a coconut
lands on them, and the phone stands up with the widgets. `site/story.js` draws it with WebGL 2 and no library. The
captions and the widgets stand in the page, and the script paints the widgets from there. So the film shows your
examples too.

- `site/pile.bin` holds how each message falls and where it stops, from a simulation in Blender. `readPile` of
  `site/story.js` reads it, and `PAPERS` holds the texts of the messages.
- `site/story` holds a picture of each scene, in light and in dark, and the pictures of the cards further down. A reader
  who asked for less motion, or whose browser has no WebGL 2, gets the scenes with the same words. No picture there
  shows a number, so a build takes them as they are. The numbers of `site/og.jpg`, the picture of a link to the page,
  are made up.

### Live numbers on the first page

Set `site.live` to the address of a JSON file, and the page reads it when it opens and then each minute, while a person
looks at it. You write the file and you keep it new: this repository has no job for it.

```json
{
  "at": "2026-05-01T12:00:00Z",
  "values": {
    "film.a.number": "12",
    "film.a.bars": [3, 0, 12],
    "film.a.age": {"at": "2026-05-01T11:58:00Z", "text": "Updated {ago}"}
  }
}
```

The keys and the values are the ones of `examples.json`, and the file may hold only some of them. A text may also be a
time, as `film.a.age` is here: the page puts "2 min ago" in the place of `{ago}` and counts on by itself. The page writes
each value as text or as bars, never as HTML.

The page shows "Live" above the Home Screens only while `at` is less than 60 minutes old. It does not use an older file.
With no answer, or a broken one, the page keeps what it shows. The values of `examples.json` are what a person without
JavaScript sees, so keep them true by themselves.

The address is a path of the site (`/live.json`, for a Worker on that route), or an `https` address whose answer allows
the site to read it (`Access-Control-Allow-Origin`). A path that starts with `//` is refused.

A Worker gets its values as variables of its `wrangler.toml` (`env.LINKS_HOST`). A workflow gets `COMPANY_PUBLISHER`,
`COMPANY_APPLE_TEAM_ID` and `COMPANY_DEVELOPER_ID` from the step.

## The example company cannot become a deployment

A clone without a company file builds the example company. It cannot be taken for a deployment or touch one:
`updates/install.sh` of the repository stops at its first line of work, and `scripts/company_site.py deploy` and each
release path refuse it.

## What is left in the repository

`ALLOWED` of `scripts/generic_check.py` holds no value of a deployment any more: only this repository, its code
owner and the publisher of the license.

## Hosted connector

Use the HTTPS `app_updates.url` as the issuer. Supply the exact HTTPS callback addresses
for [Claude](https://claude.com/docs/connectors/building) and
[ChatGPT](https://developers.openai.com/plugins/build/auth) in `app_updates.connector`.
The example uses their public callbacks. Check them against the registration screens
before release. Local clients may use a loopback callback with a high port and `/callback`.
A registration label never decides which app the approval names. With `chatgpt` set, the service
also accepts `https://chatgpt.com/connector/oauth/<id>`, the address that ChatGPT gives one connection.

Set `MCP_KEY` as a **secret** on `app_updates.worker`. Generate 32 random bytes as
64 lowercase hex digits and send them privately to the secret store. Keep this value
out of the company file, builds and logs. Replacing it invalidates all existing
registrations, tokens and pairings at the Worker.
The updates Worker needs the relay service binding, its `ConnectorGrant` SQLite Durable
Object migration and the rate limit binding generated by `scripts/app.py`. Without
connector settings or the secret, sign-in and `/mcp` are unavailable. Read
[what the Worker can see](mcp.md#what-the-hosted-connector-can-see) before enabling it.

## Companies on the server

`app_updates.connector.companies` is off until you set it. With it, the app at
`app_updates.url` shows "Start a company", and anyone who opens the app can start one.
The value is a second Cloudflare rate limit namespace: one address can start 5 companies a minute.

Each company is one `Company` SQLite Durable Object of the updates Worker, whose migration
`scripts/app.py` writes. Its names, widgets and values are encrypted with a key derived from
`MCP_KEY`. Whoever holds that key and the Cloudflare account can read them. A device keeps
a token, and the server keeps only the hash of that token. Replacing `MCP_KEY` makes every such
company unreadable, for good: there is no other copy.

The data of a company is erased when a person signs out of its last app device, or [deletes the last account](#delete-an-account). A connection of Claude or Codex
that nobody uses for 30 days ends and leaves the company. Nothing erases a company that nobody opens. Taking `companies` out again
stops new companies. It does not touch the ones that exist.

## Sign in with an account of the company

`app_updates.connector.sign_in` lets people sign in at `app_updates.url` with GitHub, Google or both.
The server has one OAuth app for every company. A company sets up nothing: the company of a person is
their GitHub organization or their Google Workspace domain. [A personal Google account](#a-personal-google-account)
gets a company for one person. It works with or without `companies`.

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
  The app can have "Token expiration" on, as each new OAuth app has: its tokens end after 8 hours, and the server renews them.
- **Google**: one OAuth client of the type "Web application", with the redirect address
  `<url>/signin/google/callback`. A Workspace account comes in only with a verified address, and its company is its domain.
  Publish the app of the client ("In production"): the tokens of an app in testing end after 7 days, and its people sign in again.
- The secrets are secrets of the Worker: `GITHUB_CLIENT_SECRET` and `GOOGLE_CLIENT_SECRET`. A deploy keeps them.
- On the web a sign-in ends at `<url>/#signed/<github, google or demo>`, with no code in the address. The browser that began it
  holds the end in a cookie for 5 minutes, and `POST /signin/<the same>/pair` pairs it, once. After a network failure the
  person can try again. The phone app gets a link in place of the cookie.

### The GitHub App for widgets

`app_updates.connector.github_app` lets people connect GitHub as a source of widgets with no token: they allow it on
a page of GitHub. One public GitHub App serves every company. Without it, a person gives a token
([Sources](mcp.md#sources)).

```json
"github_app": { "client_id": "<of the GitHub App>", "slug": "<its name in github.com/apps/…>" }
```

1. Register a [GitHub App](https://github.com/settings/apps/new) under the organization that runs the server, with these settings:
   - **Callback URL**: `<url>/connect/github/callback`, with no wildcard matching.
   - **Request user authorization (OAuth) during installation**: on. **Expire user authorization tokens**: on.
   - **Webhook**: not active.
   - **Repository permissions**: Issues and Pull requests, each "Read-only". Nothing else.
   - **Where can this GitHub App be installed?**: Any account.
2. Make a client secret and a private key on the page of the app.
3. Set both as secrets of the Worker: `GITHUB_APP_CLIENT_SECRET`, and `GITHUB_APP_PRIVATE_KEY` with the content of the `.pem` file.

This is another app than the OAuth app of the sign-in, and it works without `sign_in`. When the sign-in uses a GitHub
Enterprise Server, this app is off and GitHub takes a token.

No company reaches the repositories of another one:

- The number of an installation in an address proves nothing. The person signs in to GitHub, and the server asks GitHub
  what that person can open. It ends that sign-in at once.
- A company gets only the repositories that the person can open, 500 at most, and none that is added later. When people
  sign in to the company with GitHub, only their own organization can be connected.
- The server keeps the numbers of the installation, the person and the repositories, and no token. For each read it makes a key for these
  repositories, which reads issues and pull requests and ends after an hour.
- Once a day it asks GitHub if the person can still open them, and drops the ones that they cannot.

An owner of the organization ends it on GitHub, under **Settings**, then **GitHub Apps**.

### A client for other services

A person connects any service that has an MCP server on a page of that service, and sees no token
([Sources](mcp.md#sources)). Most services take Coconuts by themselves and need no setup. Google does not. So a server
that connects Google needs an OAuth client there, in `app_updates.connector.sources`:

```json
"sources": { "clients": { "https://accounts.google.com": {
  "client_id": "<of the OAuth client>",
  "scopes": {
    "https://gmailmcp.googleapis.com/mcp/v1": "https://www.googleapis.com/auth/gmail.readonly",
    "https://sheetsmcp.googleapis.com/mcp/v1": "https://www.googleapis.com/auth/spreadsheets.readonly",
    "https://calendarmcp.googleapis.com/mcp/v1": "https://www.googleapis.com/auth/calendar.readonly"
  },
  "ask": { "access_type": "offline", "prompt": "select_account consent" }
} } }
```

This list says what the server offers. `connect_source` refuses an address of Google that is not in `scopes`, and the tools name
Gmail and Google Sheets only when their address is there. An address of another service needs no client.

1. Make a project in the [Google Cloud console](https://console.cloud.google.com), apart from the project of the sign-in.
   Google limits a project that it has not verified, and that limit must not stop the sign-in.
2. In it, enable the API and the MCP API of each service, such as `gmail.googleapis.com` and `gmailmcp.googleapis.com`.
3. On the consent screen, add the scopes of the list and no other one.
4. Make an OAuth client of the type "Web application". Its redirect address is `<url>/connect/source/callback`.
   Select **Use this client for an AI-powered agent**. Without it, Google shows its page and gives a token, but its MCP
   servers refuse that token. A change of this setting can take a few hours.
5. Set the Worker secret `SOURCE_CLIENT_SECRETS` to a JSON object with the secret of each client: `{"<client_id>":"<secret>"}`.

`gmail.readonly` reads emails, and Google calls it "restricted". For an app that is open to every company, Google verifies the
app and asks for a security assessment each year. Before that, people see a warning, and 100 people at most can connect.
A company that runs its own server needs neither: it makes the client "Internal" for its own Google Workspace.

To try it on your computer, add `http://127.0.0.1:8797/connect/source/callback` to the client. Set `SCRATCH_GOOGLE_CLIENT` to
its ID and `SCRATCH_GOOGLE_SECRET` to its secret, and run `scripts/app_scratch.py --web --no-mac`.

### The address of a company

With `addresses`, each company has an address in that zone: `<name>.acme.example`. A sign-in needs no address:
it finds the companies of the person's own organizations or domain. One opens at once. With several, the person chooses.
With none, the person starts one:

1. They type its name. An address that nobody has is theirs to take. The address under **Other Ways to Sign In**
   does the same before the sign-in.
2. The same sign-in goes on with that address. A new address becomes the company of their organization. With more than one
   organization, they say which. Nobody takes the name of a GitHub organization that they are not in, and a
   Google Workspace takes only the name of its domain: `acme` for `acme.example`. An address that nobody
   pairs a device with in six minutes is free again.
3. From then on only the people of that organization or domain sign in at that address. The first one
   who signs in is in the company at once, with no invite.

To find the companies, the server remembers the last 20 addresses at
which people of an organization signed in, and the one with the name of the organization.

`https://<name>.acme.example` opens the app at `app_updates.url` with the company chosen. That address is
a way in. The app, the sign-in and the connection of an agent stay at `app_updates.url`, which must be
an address in the zone, for example `https://app.acme.example`. `scripts/app.py update` gives the Worker
the route `*.<zone>/*`. Add one proxied DNS record for `*` in the zone by hand. A custom domain of
another Worker in the zone keeps its address. Every other proxied name of the zone now reaches this Worker
first: a name that can be a company's opens the app, and a name that cannot (`www`, `docs`, `api`, `status`
and the like, `lib/address.ts`) goes on to what the zone has there. Each path of an address opens the app.

Without `addresses`, the company is the organization or the domain itself, and
a person of several organizations chooses one. `github.organization` and `google.domain` make a server
of one company: nobody else comes in.

### A personal Google account

A Google account that is in no Workspace, such as a Gmail account, opens a company for one person. On your own server,
set `google.domain` to refuse these accounts, and the next check unpairs the devices of those that are there already.
Without it, everybody with a Google account can start a company there.

- The first sign-in shows which account it is and asks before it starts the company. A member of a team who picked the
  wrong account goes back from there, and the server keeps nothing of it. After that the sign-in opens the company at once.
- Nobody else can join it or see its widgets, and each tool of the agent says so. The person adds their own devices and
  agents, and **Invite People** says how to share with a team.
- The company belongs to the ID of the account, never to its email address. An email address at the domain of a
  company opens nothing there, because a person can keep a Google account with that address after they leave.
- It has no address and can take none, so it never holds the name of another company. At an address, the sign-in says so
  and offers the person their own company.
- It needs no seat, so its app shows no [plan](#a-plan-for-the-server).
- [The check of who belongs](#what-the-server-keeps-and-who-stays) asks Google only whether the person still allows the
  sign-in.
- When a Workspace takes over the account, the next sign-in opens the company of that Workspace. The personal company
  stays with the devices of the person, and the Workspace sees nothing of it.

### A demo company for a reviewer

A store or a directory that reviews Coconuts asks for a login and a password, and its reviewer has no organization
here. `<url>/signin/demo` opens one demo company for them, and no other company. It is off until the Worker has the
secret `DEMO_PASSWORD_HASH`, the SHA-256 of a long random password:

```bash
password=$(openssl rand -hex 16) && echo "$password"   # keep it in your password manager
printf %s "$password" | shasum -a 256 | cut -d ' ' -f 1 | npx wrangler secret put DEMO_PASSWORD_HASH --name <worker>
```

- The login is `demo`. Nothing in the app leads to the page: give the reviewer its address. To connect Claude or
  ChatGPT, they sign in there first and then connect in the same browser.
- Everyone who has the password shares the company and can change it, so put only sample data in it.
- Sign in yourself and fill it. The company stays when its last device leaves, so the next reviewer finds the data.
- A new password ends the sign-ins of the old one, and the agents that they connected, within about an hour of use. It
  keeps the data. Without the secret the page is gone and the sign-ins end the same way.
- The demo company does not count as an active company.

The directory of ChatGPT also asks for proof that the server is yours: it gives a token, and reads it from
`<url>/.well-known/openai-apps-challenge`. Set the token as a secret of the Worker (without it the path does not exist):

```bash
printf %s "<token>" | npx wrangler secret put OPENAI_APPS_CHALLENGE --name <worker>
```

### Count the active companies

The operator can read how many companies people use. It is off until the Worker has the secret `COUNT_KEY`:

```bash
curl -H "Authorization: Bearer $COUNT_KEY" https://app.acme.example/company/active   # {"active":12}
```

A company is active when, in the last 7 days, an agent made or changed a widget, or a person opened a widget on a
phone, in the app or in its browser. A refresh on a schedule, a webhook, `set_data`, a browser on a computer and a Home
Screen widget that updates by itself do not count: they go on when nobody uses the company. The answer is only the
total. The server keeps a hash of each company and the time in one encrypted list, and a company is in it at most
7 days after its last use, plus the time until the next change or read of the list.

The same key reads how many companies still use Coconuts in their fourth week, for each week in which companies started:

```bash
curl -H "Authorization: Bearer $COUNT_KEY" https://app.acme.example/company/weeks
# {"weeks":[{"week":"2027-01-18","started":12,"fourth_week":5}]}
```

`week` is the Monday of the starting week, in UTC, and that week is the first of the four. `started` is the number of
companies that began then. `fourth_week` is how many of them opened a widget on a phone or a tablet in their fourth week, in the app
or in its browser, and it is `null` until that week is over. A widget that an agent made or changed does not count here.
A company that began before the server had this count, or while `COUNT_KEY` was not set, is in none of the numbers.

For this the server keeps a second encrypted list: a hash of each company, the week it started and the weeks in which
somebody opened a widget on a phone. A company leaves the list 26 weeks after its starting week. One that is erased
before that stays in the list until then, because it is a company that did not come back. The
record of the company also has the week it started and the last week of an opened widget, so that a message that did not
reach the list is sent again. Both go when the company is erased, or else the next time one of its
devices connects after the 26 weeks.

The secret `UNCOUNTED` leaves out the companies of the operator. It is a list with spaces between: the organization, the
domain or the personal account (`github:<id>`, `google:<domain>`, `google:person:<id>`), the address (`acme`) or the route
of a company. A company that you add there later leaves the count of the weeks the next time one of its devices connects.

### A bot for pictures in a chat

People can get [pictures of their widgets in a Telegram chat](mcp.md#pictures-in-a-chat). It is off until the Worker has
the secret `TELEGRAM_BOT_TOKEN`:

1. Write `/newbot` to [@BotFather](https://t.me/BotFather) in Telegram. It asks for a name and gives you a token.
2. Set the token as a secret of the Worker:

   ```bash
   printf %s "<token>" | npx wrangler secret put TELEGRAM_BOT_TOKEN --name <worker>
   ```

Use a bot that does nothing else: the server takes its webhook when a person first turns the pictures on.
[Browser Run](https://developers.cloudflare.com/browser-run/) of your Cloudflare account draws the pictures, one screen
after the other, in about a second for each. On a free Workers plan it draws one every ten seconds, with
[ten minutes of browser time a day](https://developers.cloudflare.com/browser-run/limits/). A paid plan has a free
amount of browser time and then charges for it.

### A plan for the server

The operator can sell a plan: a company pays `monthly_price_per_user` each month for each of its people. It is off until
the company file has `checkout_url` and the Worker has the secret `CHECKOUT_TOKEN`. A company that does not pay keeps all
that it has. Only with `free_days` does [a new person need a seat](#a-seat-for-a-new-person).

A Gumroad account sells it:

1. Make a monthly Gumroad membership with one tier at the price, and turn on its seats.
2. Set `checkout_url` to `https://gumroad.com/checkout?product=<permalink>&option=<id of the tier>&force_new_subscription=true`.
   The last part gives each company a membership of its own, also when one person pays for two companies.
3. Make an access token of the account with the scopes `view_sales` and `manage_memberships`. The second opens the page of a
   membership for its payer. An application made in the store before December 31, 2026 cannot ask for it, so make a new one.
   The button **Generate access token** does not give this token: **Read only** lacks the second scope, and **Full access**
   can do everything else too. Open `/oauth/authorize` of the store with `response_type=code`, the `client_id` and
   `redirect_uri` of the application and `scope=view_sales+manage_memberships`, and exchange the code for the token at
   `/oauth/token`. Whoever has the token can open the page of each membership of the account, change the membership and
   cancel it, so keep the token only as a secret of the Worker:

   ```bash
   printf %s "<token>" | npx wrangler secret put CHECKOUT_TOKEN --name <worker>
   ```

4. Set `<url>/webhook/sale` as the ping address of the account. It tells the company about a sale at once.

`GET /company/<route>/v1/plan` tells an app of the company the price, how many people need a seat, how many seats are paid,
`until`, the end of the paid time after the payer cancelled, and `next`, the seats of the next month after the payer took
fewer. A person needs a seat while they have the app on a device, and an agent needs none. The first person of the company
also gets a link: `buy` opens the checkout with a seat for each person, and `manage` opens the membership, where the payer
changes the seats, the card or cancels. `payer: true` says that it is the membership of this person, who has the link also
when somebody else is first.

In the web app the first person of the company pays in **Invite People**, and the checkout opens in a sheet of the app.
It takes the colors, sizes and corners of the app, light or dark, and the sheet closes when the payment is done. The
payer changes the seats or the card, cancels and starts again in such a sheet too. Before they sign out or delete their
account, the sheet opens with the question whether to cancel. Before a change that costs more, now or later, the store
asks the payer by email, and nothing changes until they confirm there. Add the address of the app in the settings of the
store, under **Advanced**, **Checkout on your website**, or `https://*.<zone>` when each company has its own address.
Without this, or in a browser that blocks the frame, the sheet offers a new tab after 15 seconds. The first screen of
the web app says the price, and the free days, before a company starts. The phone apps sell the plan only through their
own store (below), at its price. Without that store they say how many people are paid for, and name no price and no way
to pay.

- The company believes only the store. It asks again when an app reads the plan, at most once in ten seconds, and when the
  store does not answer it keeps what it knows. `POST /company/<route>/v1/plan` with `{}` asks at once, for an app in which
  the payer just changed the membership.
- `POST /company/<route>/v1/plan/manage` gives the payer the address of that page for an hour, without the link by email that
  `manage` starts with. The web app shows it in its sheet. The page can charge the card of the payer, so nobody else gets it
  (403), also not the first person of the company. When the store opens
  no page, the answer is 503, and `manage` still works.
- The payer is the person who got the link `buy` and whose app then sent the sale: `POST /company/<route>/v1/plan` with
  `{"sale": "<ID>"}`. A link or a receipt can go to somebody else, so one of the two is not enough. After any other payment
  the page of `manage` first emails a link to the person who paid.
- The link `buy` names the company with a signed ticket. A purchase without this link belongs to no company: refund it,
  and buy with the link.
- A refund alone does not end a membership. Cancel it too.
- Only a company with a sign-in has a plan, because its people can always come back to it.
- A company with a plan is erased like any other, and the store charges until the payer cancels. Then the
  server keeps only the membership, so the people of the same organization find their seats at the same address. It asks
  the store about it once a day, and at the end of the paid time after a cancel, and deletes it when the store says that it
  is over. When the store does not answer, the server keeps it and asks again the next day.
- [A company on your own computer](#a-company-on-your-own-computer) has no plan.

The apps of the App Store and Google Play can sell the same plan with a purchase in the app. Each store is off until the
Worker has its secret:

1. In both stores, make a monthly subscription for each number of seats, with the ID `<bundle_ids.phone>.seats.<number>` and
   the price for that number. Leave numbers out where you like: a company then takes the next one.
2. In App Store Connect, put them all in one subscription group, the most seats at level 1, and turn Group Purchases off.
   The secret `APPLE_STORE_KEY` is an In-App Purchase key: `{"issuer": "<issuer ID>", "id": "<key ID>", "key": "<text of the .p8>"}`.
3. In Google Play, give each subscription one base plan that renews each month, and turn resubscribe and pause off. The
   secret `GOOGLE_STORE_KEY` is the JSON key of a service account that may see financial data and manage subscriptions.
4. Both stores ask for your terms and your privacy text beside the price. The app opens `/terms` and `/privacy` of `site.url`.

The first person then also gets `apple` and `google`: the name of the company for that store, a UUID. The app buys with
it (`appAccountToken`, `obfuscatedAccountId`) and sends the purchase to `POST /company/<route>/v1/plan`, as
`{"apple": "<original transaction ID>"}` or `{"google": "<purchase token>"}`. The server asks the store about it:

- 200: the server has the purchase, and the app finishes it. The server itself acknowledges a purchase of Google Play.
- 404: the store does not know it, or it is of another company. A test purchase (the sandbox of Apple, a test account of
  Google) counts only for [the demo company](#a-demo-company-for-a-reviewer), which takes no other.
- 503: the store does not answer. Send it again later.

A membership of a phone store changes only there. The answer names it in `store`, and only that store gets the name of the
company, so nobody pays twice. `held` says that no seat is paid now while the store still tries to take the money.

### A seat for a new person

With `free_days`, a new person can join a company only when a seat is free. Each company first has that many free days:
everybody can join, and the app sells nothing.

- Nobody who is in the company loses access: not after the free days, not when the membership ends, and not when they
  sign out and come back. Only a person who deleted their account comes back as a new person.
- So a team that joined in the free days pays nothing until its next new person. The company then needs a seat for each
  person who is in, and one for the new person. One person alone needs none.
- The free days start when the first person signs in. A company from before `free_days` starts them at its next sign-in,
  or when an app reads its plan. A company keeps its date, also when the operator changes the number.
- After the free days a new person can sign in while the company has more paid seats than people with the app. The server
  asks the store first, so a seat that somebody just added counts, and one that ended does not.
- Without a free seat, the sign-in says whom to ask: the person who pays, or else the first person of the company. These
  two see who waits in **Invite People**, and the price there has a seat for each person who waits.
- The server keeps the name and the account of a person who waits for 7 days after their last try, for at most 20 people.
  It keeps no seat for them: the next new person who signs in takes a free one.
- An agent needs no seat. [The demo company](#a-demo-company-for-a-reviewer) never asks for one, because the reviewer of a
  phone store looks for the purchase there.

A phone app sells seats only through its own store. Set `free_days` when both stores sell them. Before that, a person who
has only a phone reads that each new person needs a seat, and cannot add one.

While nothing is paid, `GET /company/<route>/v1/plan` tells these two people `free`, the end of the free days, and gives no
way to pay before it. After that `full` says that no seat is free, and `waits` has the names of who waits. `people` counts
them too. With nobody waiting, `want` is how many seats let the next person in. `GET /company/<route>/v1/people` has
`join.ask_for_seat` for everybody while no seat is free: the name of the person who can add one, and nothing in it for that
person.

### What the server keeps, and who stays

The server keeps the account as `github:<id>` or `google:<id>` with the person, and the name of the
account. With GitHub it also keeps the login, which each sign-in updates, so that an agent can tell two people with one
name apart. A person who signs in again is the same person. The same human with a GitHub account and a
Google account is two people, and a company belongs to one organization, one domain or one personal account. The
sign-in ends with a link that pairs the device once, in five minutes.

The phone app has the same buttons. It signs in in the browser of the phone, and the end opens the app.
The app keeps a secret and gives the server its hash, and the link at the end pairs only with that secret.

To keep someone out, remove the account from the organization or the domain. The server keeps the token of the
account, encrypted with the records of the company, and asks GitHub or Google again when a device uses the
company, at most once an hour for each person. The devices of a person who no longer belongs are unpaired, their
agent too. So are those of a person who took back the access of the app, or whose organization no longer
approves it. When GitHub or Google gives no clear answer for 24 hours, the person signs in again. Where the
tokens of GitHub end after 8 hours, they also sign in again when no device used the company for 6 months.
The person and their list stay, and they are the same person when they come back. A person whom GitHub or Google no
longer names in the organization or the domain has no page until they sign in again. A check never erases a company,
also when nobody has a device any more.

### Delete an account

A person deletes their account with **…**, then **Delete Account**, or at `<app_updates.url>/delete-account` in a browser.
Give the stores that link. It asks a signed-out person to sign in first.

- These go at once: the name, the account, the login and the token of the person, the tokens that they gave for sources, the chat that gets their pictures, their list, devices, agents and invites,
  and each widget that they asked for and nobody else has in a list.
- These stay: a widget in the list of another person, which then says "Former member", with its webhook but with no schedule for an agent, and the usage of the
  company, which has only the ID of the person. A person who has such a widget in their list can change it or its webhook,
  and is its author from then on.
- Each company has its own account of a person. A person in two companies does this in each.
- The app shows what goes before the person confirms (`GET /v1/account`). `DELETE /v1/account` takes the `revision` of that
  answer, and refuses when something else would go now.
- The last person deletes the company with their account. The company stays while another person of the
  organization can still sign in.
- The plan goes on: the payer cancels it in the store. The app says so too.
- An agent cannot delete an account. `people` gives it the link for the person, in a company with a sign-in.
- In [the demo company](#a-demo-company-for-a-reviewer) all reviewers share one account. It signs out everywhere, and the sample
  data stays.

The same person can sign in again, as a new person. GitHub and Google still list Coconuts among the apps that the person
allowed, until the person removes it there.

A company with [a plan](#a-plan-for-the-server) also keeps the seats, the ID of its membership and a code that only the
server can match with the person who paid, encrypted with its other records. It keeps nothing of the card or the address of
the payer: the store has them.

A check does not stop a [webhook of a widget](mcp.md#a-webhook-for-one-widget). One person has at most 10 devices
from sign-ins: the oldest leaves when an eleventh comes.

Claude and ChatGPT are not accounts to sign in with here. They connect to a company as its agent
([Hosted connector](#hosted-connector)).

## A company on your own computer

A company can run its server on a computer of its own, under Node.js. This is a preview.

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
routes under `/company/<route>` and `/mcp`, as the hosted server does. People can start a company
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

What it does not have yet:

- **One command to install it.** This runs from a checkout with its packages.
- **A start with the computer.** It runs while its terminal is open.
- **Updates.** It runs the code of the checkout. Pull, then start it again.
- **Phones.** It listens on `127.0.0.1` only, and no relay leads to it. The apps of a store and a browser on another
  computer do not reach it.
- **Pictures in a chat.** The browser of a Cloudflare Worker draws them.
- What every [company on a server](architecture.md#the-server) lacks: a picture of an HTML widget for the Home Screen.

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

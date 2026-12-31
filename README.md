# Coconuts for Work

Make a widget in Claude Code or Codex. Add it to your Home Screen. It updates by itself.

Coconuts is an app that shows widgets about your company on your phone. See your work in GitHub and Google Workspace
as live widgets, such as pull requests to review or support mail in Gmail. Your agent, Claude Code or Codex, reads
both with the access that your company gave it.

## How it fits together

- **The server.** A company lives on a server: the hosted one of the publisher of the app, or one that the company
  deploys itself ([company.md](docs/company.md)). The server keeps the company, its people, its widgets and their cost.
- **The apps.** One Expo app (`app/`) for the web, iPhone and Android. It shows your widgets as tiles, a swipe shows
  the widgets of the next person, and a widget can go on the Home Screen of a phone. Start a company in it, or open an
  invite ([the app](docs/app.md)).
- **The agent.** Claude Code, Codex, Claude or ChatGPT connects over MCP: at the server's `/mcp` connector, or through
  `~/.coconuts/mcp.cjs` on a member's computer. `node ~/.coconuts/mcp.cjs refresh on` lets that computer start the
  agent when a widget is due for a scheduled refresh ([make widgets with your agent](docs/mcp.md)).
- **A Mac is a client.** Use the web app in its browser, and connect its agent as above. Nothing is installed on a Mac
  for the company. The Mac build of the Expo app is for widgets on the desktop of the Mac and in Notification Center.
  There is no download yet, so each person builds it ([the Mac app](docs/app.md#the-mac-app-and-desktop-widgets)).

## Start

1. Open https://app.coconutsforwork.com in a browser and sign in with GitHub or Google. The people of a GitHub
   organization or a Google Workspace share a company, and the first of them gives it an address. A personal
   Google account opens a company for one person, with no address.
2. Connect your agent to the address that the app shows, for example
   `claude mcp add --transport http coconuts https://<host>/mcp`, and allow it in the app.
3. Ask it for a widget. Use [named values](docs/mcp.md#named-values) for free updates from a webhook, a script or MCP.

Invite the rest of the company from the app or through your agent ([install and update](docs/install-and-update.md)).

## A company on your own computer

To run the server of the companies on your own computer, under Node.js:

```sh
cd relay && npm ci --ignore-scripts
cd ../app && npm ci
npm run company
```

Open the address that it prints and choose **Start**. The companies stay in `.runtime/company` of the checkout.
This is a preview ([company.md](docs/company.md#a-company-on-your-own-computer)).

## A Mac service installed before

Coconuts used to run as a service on a company's Mac, with the `coconuts` command. That service is retired and its
code is no longer in this repository. One that is installed keeps running and its phones stay paired, but it gets no
updates ([install and update](docs/install-and-update.md#a-mac-service-installed-before)).

## Report a problem

Email the address in the footer of [the site](https://coconutsforwork.com), or tell your agent.

## Direction

Coconuts is the app to run your business on GitHub and Google Workspace, in a natural way, with an agent built in. Next comes a GitHub alternative for businesses: code, accounting and support. It is not a consumer tool.

Read [VISION.md](VISION.md) and [AGENTS.md](AGENTS.md) before making changes. See the
[architecture](docs/architecture.md) and [how to test](CONTRIBUTING.md#tests).

[MIT license](LICENSE.md)

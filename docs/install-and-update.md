# Install and update Coconuts

A company lives on a server: the hosted one, or one that it deploys ([company.md](company.md)). Nothing is installed
on a Mac for the company. A Mac is a client, like a phone.

## Start a company

[Start it in the app](app.md#start-a-company), on a phone or in a browser. The first person is the lead of the company.

## Devices and agents

With [a sign-in](company.md#sign-in-with-an-account-of-the-company), the people of your organization need no invite:
the menu of the company, **Invite People**, **Invite Someone** shares the address of the company, and they sign in there.

For another device or an agent of your own, use **Add Another Device**, or ask your agent, which calls the MCP tool
`invite`. The private link works once for 24 hours.

1. **Get the app**. Open the link in the [phone app](iphone-install.md), or pair a browser with it.
2. **Connect Claude or ChatGPT**. Add the server's connector in [Claude or ChatGPT](mcp.md#in-claude-or-chatgpt), or
   follow the [computer step](mcp.md#on-your-computer) for Claude Code or Codex with Node.js 22 or later.

Your agent removes one of your devices with `remove_access`.

## Updates

The [app](app.md#build-and-update) takes signed updates, and the web app is the newest one each time it loads. The
hosted server updates with each push to `main` ([company.md](company.md#an-address-of-your-own-deployed-from-main)).
`~/.coconuts/mcp.cjs` on a member's computer is replaced when the member connects again from the app.

## A Mac service installed before

Coconuts used to run as a service on a company's Mac, installed with the `coconuts` command. That service is retired.
An installed one keeps running and its phones keep their pairing, but it gets no updates and this repository no longer
has its code. The command that it installed still works on that Mac: `coconuts status` shows its state, and
`coconuts uninstall` removes its jobs and service data and moves its folder to the Trash. Back up the data first.

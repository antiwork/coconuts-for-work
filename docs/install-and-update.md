# Install and update Coconuts

A company lives on a server: the hosted one, or one that it deploys ([company.md](company.md)). Nothing is installed
on a Mac for the company. A Mac is a client, like a phone.

## Start a company

[Start it in the app](app.md#start-a-company), on a phone or in a browser. The first person is the lead of the company.

## One invite per member

With [a sign-in](company.md#sign-in-with-an-account-of-the-company), the people of your organization need no invite:
the menu of the company, **Invite people**, **Invite someone** shares the address of the company, and they sign in there.
There, only the lead makes an invite for a person outside the organization, through their agent.

Without a sign-in, everyone in the company can invite a new person in the app: the menu of the company, **Invite people**, a name, then
**Invite someone**. The lead can also ask their agent, which calls the MCP tool `invite`. Send the person the private link. It works once for 24 hours.

1. **Get the app**. Open the link in the [phone app](iphone-install.md), or pair a browser with it.
2. **Connect Claude Code or Codex**. Follow the [computer step](mcp.md#on-your-computer) with Node.js 22 or later, or
   add the server's connector in [Claude or ChatGPT](mcp.md#in-claude-or-chatgpt).

Only the lead makes a new invite for a person who is already in the company, because that link opens the company as them.
The lead removes a person under **Invite people**, and their agent removes a person or one device with `remove_access`.
The unused invites of a removed person end too. The people who already joined with one stay.

## Updates

The [app](app.md#build-and-update) takes signed updates, and the web app is the newest one each time it loads. The
hosted server updates with each push to `main` ([company.md](company.md#an-address-of-your-own-deployed-from-main)).
`~/.coconuts/mcp.cjs` on a member's computer is replaced when the member connects again from the app.

## A Mac service installed before

Coconuts used to run as a service on a company's Mac, installed with the `coconuts` command. That service is retired.
An installed one keeps running and its phones keep their pairing, but it gets no updates and this repository no longer
has its code. The command that it installed still works on that Mac: `coconuts status` shows its state, and
`coconuts uninstall` removes its jobs and service data and moves its folder to the Trash. Back up the data first.

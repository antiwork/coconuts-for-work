# Coconuts as an MCP server

Coconuts does not need an agent of its own. Claude Code, Codex or another MCP client answers the questions of a company through `backend/coconut/mcp.py`, with these tools:

| Tool | What it does |
| --- | --- |
| `next_question` | Waits for the next question that a member asked, and takes it. |
| `answer` | Writes the answer of that question, and ends it. |
| `save_widget` | Saves a page of the agent: the display of a session, by its key. |
| `bento` | Reads the bento of a member. |
| `spend` | Reads what the agents spend. |

## Connect a client

On the Mac that runs the service of the company, `<source>` is the folder of Coconuts (`~/Library/Coconuts/Contents/Resources` on an installed Mac) and `<home>` is the agent folder of the company (`coconuts status` names it).

Claude Code:

```
claude mcp add coconuts -- python3 -m coconut.mcp --data-dir <source>/.runtime/host --home <home>
```

with `PYTHONPATH=<source>/backend`, or the same command and arguments in the MCP settings of Codex or another client.

Then tell the client: "Call `next_question` in a loop. For each question, follow its rules, save the widget, and call `answer`."

## Rules

- The server speaks MCP on standard input and output, with the standard library only. It keeps nothing.
- Each tool calls a loopback route of the service with the token of `<data>/gateway/bridge.json`. The server is one more adapter of the gateway bridge (`backend/coconut/gateway_bridge.py`).
- An agent folder for which the server asked for a question once is the folder of an outside adapter from then on: the runner of Coconuts takes no question of it.
- A question that the client does not answer fails after the time that the service waits for a silent turn.

`scripts/tests/test_e2e_mcp.py` runs the server against a real service: a question, its widget, its answer, the bento and the spend.

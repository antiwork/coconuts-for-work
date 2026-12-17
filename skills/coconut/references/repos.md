# The GitHub repositories of a company

Use the repository named in the person’s request or the context of their MCP client.
Manage any checkout in that client. The app has no repository picker.

An earlier scheduled widget may include a `repository` in `next_question`. Use it for that refresh.
The service checks the owner against the repository in the agent folder’s `github.json`.
If the repository is null, follow the request as written. If you lack access, report the failure with `answer`.

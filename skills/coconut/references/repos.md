# The GitHub repositories of a company

Run `coconuts github use <owner>/<name>` to set `repository` in the agent folder’s `github.json`.
The owner determines which repositories a member can choose. Without that setting the field has no select.

`GET /v1/team/rooms/<company>/repos` lists that owner’s repositories visible to the Mac, most recently
pushed first. The Mac skips archived repositories, keeps the list for five minutes and returns the last
list with an error if GitHub fails. Each entry gives `repo` and `private`.

When `next_question` gives a `repository`, use that GitHub repository for the request and all later
changes and refreshes. Manage any checkout in the MCP client. If the company changes GitHub owners,
the session keeps its original choice and the service stops sending the old owner’s repository to the client.
If the repository is null, follow the request as written. If you lack access, report the failure with `answer`.

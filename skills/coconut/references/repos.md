# The GitHub repositories of a company

The repositories are those that the GitHub sign-in of this Mac reaches (`gh auth login`, or `GH_TOKEN`): its own, those
it works on with others and those of its organizations. A Mac with no sign-in lists the public repositories of the owner
set with `coconuts github use <owner>/<name>` (`repository` in the agent folder's `github.json`), and none without it.

`GET /v1/team/rooms/<company>/repos` lists them, most recently pushed first. The Mac skips archived repositories, keeps
the list for five minutes and returns the last list with an error if GitHub fails. Each entry gives `repo` and `private`.

When `next_question` gives a `repository`, use that GitHub repository for the request and all later
changes and refreshes. Manage any checkout in the MCP client. If the company changes GitHub owners,
the session keeps its original choice and the service stops sending the old owner’s repository to the client.
If the repository is null, follow the request as written. If you lack access, report the failure with `answer`.

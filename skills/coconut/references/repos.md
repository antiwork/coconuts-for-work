# The GitHub repositories of a company

Nobody sets the repositories of a company: a member can choose each repository that the GitHub sign-in of the
Mac reaches (`gh auth login`): its own, those that it works on with others, and those of its organizations.
Each member sees the whole list, the private repositories too. A Mac with no sign-in lists the public
repositories of the owner of `repository` in the agent folder’s `github.json`
(`coconuts github use <owner>/<name>`), and without that setting the field has no select.

`GET /v1/team/rooms/<company>/repos` lists those repositories, most recently
pushed first. The Mac skips archived repositories, keeps the list for five minutes and returns the last
list with an error if GitHub fails. Each entry gives `repo` and `private`.

When `next_question` gives a `repository`, use that GitHub repository for the request and all later
changes and refreshes. Manage any checkout in the MCP client. If the Mac no longer reaches the repository,
the session keeps its original choice and the service stops sending that repository to the client.
If the repository is null, follow the request as written. If you lack access, report the failure with `answer`.

# The GitHub repositories of a company

A company has no projects, and nobody sets its repositories: they are those that the GitHub sign-in of this Mac
reaches (`gh auth login`).

- The select of a new chat lists each repository that the sign-in of this Mac reaches on GitHub (its own, those that
  it works on with others, those of its organizations), the most recently pushed first, without the archived ones:
  `GET /v1/team/rooms/<company>/repos`. The Mac reads them with its own GitHub sign-in (`gh auth token`, or `GH_TOKEN`)
  and keeps the list 5 minutes. Each member of the company sees the whole list, the private repositories too.
- A Mac with no sign-in lists the public repositories of the owner of the repository of the work of the company
  (`repository` of `github.json` in the folder of its agent, `coconuts github use <owner>/<name>`), and none without it.
- A member may start a new chat or a question in one repository, or in none. A chat keeps its repository.
- In each turn of such a chat, the rules name the repository and its folder, `repos/<owner>/<name>` in the folder of the
  company. The Mac clones the repository there and fetches it before each turn; do the work on a branch there. A
  folder that held files of its own is left as it is. A chat with no repository works as before.
- The `projects` of a company of before 2026-12-16 do nothing now. Their folders (`projects/<id>`) and their chats
  stay; those chats are in no repository.

# The GitHub repositories of a company

A company has no projects. Its owner on GitHub is the owner of the repository of its work: `repository` of
`github.json` in the folder of its agent, set with `coconuts github use <owner>/<name>`. A company without that file
has no repository to choose.

- The select of a new chat lists the repositories of that owner that this Mac can read on GitHub, the most recently
  pushed first, without the archived ones: `GET /v1/team/rooms/<company>/repos`. The Mac reads them with its own
  GitHub sign-in (`gh auth token`, or `GH_TOKEN`) and keeps the list 5 minutes.
- A member may start a new chat or a question in one repository, or in none. A chat keeps its repository.
- In each turn of such a chat, the rules name the repository and its folder, `repos/<owner>/<name>` in the folder of the
  company. The Mac clones the repository there and fetches it before each turn; do the work on a branch there. A
  folder that held files of its own is left as it is. A chat with no repository works as before.
- The `projects` of a company of before 2026-12-16 do nothing now. Their folders (`projects/<id>`) and their chats
  stay; those chats are in no repository.

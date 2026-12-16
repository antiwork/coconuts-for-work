// The `coconuts` command, in Contents/Helpers of its folder in ~/Library (scripts/mac_command.py). `coconut` is a second
// name of the same tool. Its LaunchAgents run `service` and `update --automatic`. A person or an agent runs the other
// commands: one noun, then a verb (`coconuts company join`), and the noun alone lists. The nouns are the words that the
// web app and the iPhone app show: company, member, agent, chat, page, spend. A word that is
// not a command, an unknown flag or a wrong number of arguments prints one line and exits with 64.
import CoconutKit
import Foundation

/// One command of the tool: its forms and what it does, one example, and the words that it takes. `flags` nil means
/// that the command reads its own words (company, member, chat, usage, page, confine).
struct Command {
    let name: String
    let text: String
    let example: String
    var flags: Set<String>? = []
    var arguments: ClosedRange<Int> = 0...0
    /// Only the LaunchAgents and the service run it. The help lists it under "For the LaunchAgents only".
    var appOnly = false
    /// An earlier name. It works as before, and the list of the help does not show it.
    var earlier = false
}

let commands = [
    Command(name: "status", text: """
          status [--json]
                    Print the version, the update settings, the last update check and error, and the state of the
                    service, the relay, the agents and each company. --json prints the service state as JSON.
        """, example: "coconuts status --json", flags: ["--json"]),
    Command(name: "update", text: """
          update [--wait] [--json]
                    Check for a newer coconuts command now, and put it in place. Prints the result and returns: the
                    service updates after its running agent work finishes, also the turn that ran this command. Run
                    coconuts status later to see the end. --wait waits for the end (not inside an agent turn). --json
                    prints only the result as JSON: outcome, version, before and message.
        """, example: "coconuts update", flags: ["--wait", "--json", "--automatic", "--source"]),
    Command(name: "install", text: """
          install   Load the LaunchAgents of the service and of the hourly update check, and install the Coconuts
                    source that this command carries in ~/Coconut. The install script runs it. A second run is safe.
        """, example: "coconuts install", flags: []),
    Command(name: "uninstall", text: """
          uninstall Remove the LaunchAgents, the data and the install folder of Coconuts. It refuses, and changes
                    nothing, while an agent of this Mac has the chat of Coconuts (coconuts agent disconnect-chat).
        """, example: "coconuts uninstall", flags: []),
    Command(name: "settings", text: """
          settings [--json]
                    Print the update settings.
          settings automatic-updates on|off [--json]
                    Turn automatic updates on or off. When on, Coconuts checks every hour and installs.
          settings phones on|off [--json]
                    Let the phones of the members of the companies of this Mac pair (coconuts member pair and
                    coconuts member invite), or stop them. The service starts again, and with the phones on it runs
                    the relay sidecar. The command waits for that, and exits with 1 when it fails. --json prints
                    phones, service (already, not_running or restarted) and messages as JSON.
        """, example: "coconuts settings automatic-updates on", flags: ["--json"], arguments: 0...2),
    Command(name: "company", text: """
          company [--json]
                    Print the companies of this Mac: the name, the state, the admin, the members, the agents and the
                    sync error. --json prints the answer of the service as JSON.
          company create <name> [--member-name <text>] [--json]
                    Make a company. This Mac is its admin. --member-name is your name in the member list. --json
                    prints the answer of the service as JSON: the new company in room.
          company join [--name <text>] [--json]
                    Join a company with the invite link on standard input. The link is a secret: pipe it to the
                    command. --name is the name of this Mac in the member list. --json prints joined, already_member
                    and space (the id and the name of the company) as JSON.
          company leave [--confirm <name of the company>] [--company <name or ID>] [--json]
                    Leave the company, and delete its copy and its keys on this Mac. Without --confirm, print what a
                    leave does and the command for each company, and change nothing. The name after --confirm chooses
                    the company. --company <ID> is necessary only when two companies of this Mac have the same name.
                    --json prints left as JSON, with space (the company) after a leave, and with effects and commands
                    without --confirm.
          company settings [--company <name or ID>] [--json]
                    Print what the company shows its people: each layout that a member can choose, with its tabs in
                    their order or the one bar, the default layout, and each feature, on or off. --json prints the
                    answer of the service as JSON: room, settings (layouts, default, features) and defaults.
          company settings set <setting> <value> [<setting> <value>]... [--company <name or ID>] [--json]
                    Change settings of the company. The phones of its members follow. A setting is:
                    layout.<ID> <JSON object>   a new layout, or the layout with this ID as the object says:
                                                {"name", "oneBar", "tabs"}. A tab is {"kind": "page", "name",
                                                "symbol", "key"} with the key of a page, or {"kind": "chat",
                                                "name", "symbol"} for the chats. At most 12 tabs, in any order.
                    layout.<ID> remove          the layout goes. Its members are on the default.
                    layouts <ID>,<ID>...        the order of the layouts.
                    default <ID>                the layout of a member who chose none.
                    project.<ID> '<name>'       a project of the company (such as a business or a product of it),
                                                or its new name. A new chat may start in it, with its own folder
                                                in the folder of the company. At most 20, an ID of a-z, 0-9 and -.
                    project.<ID> remove         the project leaves the list. Its folder and its chats stay.
                    project.<ID>.repo <owner/name>
                                                the GitHub repository of the project, such as acme/shop: the agent
                                                gets it in each turn of a chat or a session in the project.
                                                remove clears it. Its empty folder becomes a
                                                checkout of it, fetched before each turn.
                    feature.<ai_spend|group_chats|chat_costs> on|off
                                                the AI spend on Finance, the group chats, and what a reply and
                                                a chat cost, for the whole company.
                    The service checks each value, and a refusal changes nothing.
          company settings reset [--company <name or ID>] [--json]
                    Put the settings back: each feature on, no project (their folders stay), and the two layouts of
                    a company that set none: One bar, and Default with the tabs that the company had before its
                    first layouts. (Layouts that were set before Coconuts kept those tabs leave Default with the page
                    tabs of the last default layout, and Chat last.) The reset deletes no page, no chat and no
                    file of a member: a member whose layout is gone is on Default.
        """, example: "printf '%s\\n' '<the invite link>' | coconuts company join", flags: nil),
    Command(name: "member", text: """
          member [--json]
                    Print each phone member of the companies of this Mac, with the member ID and the ID of each phone.
          member prefs [<member>] [--company <name or ID>] [--json]
                    Print what each phone member of the company chose, so that you know what each person sees: the
                    layout, and whether the member chose it or follows the default of the company, the text size, the
                    notifications, the pins and how many chats have a color. No message and no title of a chat.
                    <member> is a member ID or a name that one member has. --json prints the answer of the service
                    as JSON: room, default, layouts and members.
          member layout <member> [<layout ID>|default] [--company <name or ID>] [--json]
                    Print the layout of one phone member. With a layout ID of coconuts company settings, place the
                    member on that layout: the company sets what its people see. The member can still choose
                    another layout of the company in Settings, and member prefs says who set it. default takes the
                    placement and the own choice of the member away, so the member follows the default of the
                    company. Nothing else of the member changes. --json prints the answer of the service as JSON,
                    as member prefs <member>.
          member views [--company <name or ID>] [--json]
                    Print who looked at the app as which member of the company, and when, the newest first. Each
                    member of a company can see what another member sees, and the log has one line for each hour
                    of it. --json prints the answer of the service as JSON: room and views.
          member widgets <member> [--company <name or ID>] [--json]
                    Print what the Home Screen widgets of a phone member show now: the sessions of the agents that
                    wait or run, each with the title of its chat, the top priority that
                    the Mac last read from GitHub as the member, and each page of the company as a display, with its
                    tiles when it is a board. Each part says how old it is. The order is the layout of the member:
                    the two of each member, the pages of the layout, then each other page. Inside a company
                    each session and its chat is open to each member. --json prints the answer of the service.
          member widgets add <member> <session ID> [--company <name or ID>] [--json]
          member widgets order <member> <session ID>,<session ID>... [--company <name or ID>] [--json]
          member widgets remove <member> <session ID> [--company <name or ID>] [--json]
                    Arrange the bento of a member: the sessions on the screen of the member, which start as the
                    sessions of the layout. add puts a session there: one of the company (page:<key>), or one that
                    a question started (ask:<ID>) and that the bento of a member has. The session is then on both
                    bentos: each member of the company reads its chat, and the member who asked writes in it. order moves the named sessions to the
                    front, in this order. remove is for a session that the member added, and leaves the session as
                    it is, on each other bento too. The sessions of the layout are pinned: order moves them, and
                    remove refuses them, for the member and for this command. The company changes them with
                    company settings. A member starts a session in the app with a question: no command asks,
                    because the ask is a message of the member.
          member widgets picture <member> <page key> --out <file.png> [--size small|medium|large]
                                 [--appearance light|dark] [--company <name or ID>]
                    Save a page of the company as the picture that a widget of that size shows: the top of the page,
                    as wide as the widget, in light or dark. The size is medium and the appearance light when not
                    given. The coconuts command draws it, so a service that it does not run refuses.
          member invite <name> [<company>] [--of <member ID>] [--json]
                    With the phones on: make a one-time pairing link for a phone of this member, and show it as a QR
                    code. The camera of the phone reads the code and opens Coconuts, which pairs. Prints the link,
                    the code, the path of a PNG of the code and the expiry, then waits until the phone pairs. The
                    link works once, for ten minutes: give it only to that member. A new name makes a new member.
                    For one more phone of a member, give its member ID as <name>. <company> names the company when
                    the Mac has more than one. --of with the member ID of a member of the company with a Mac links a
                    new member to that person: the phone is that person in the member list, in place of a second
                    member. --json prints the link, the PNG path and the expiry as JSON and does not wait.
          member pair <code> <name> [<company>] [--of <member ID>] [--json]
                    With the phones on: pair the phone that shows this code for this member. The member then writes
                    to the agents of this Mac in a private chat. <name>, <company> and --of are as in member invite.
                    --json prints no progress: it waits, then prints paired and member as JSON.
          member remove <phone ID or member ID> [--json]
                    Remove one phone, or a member with all of its phones. The phone says at once that it is no
                    longer paired, also after the phones go off and on. The chat of a removed member stays.
        """, example: "coconuts member invite <name>", flags: nil),
    Command(name: "agent", text: """
          agent status [--json]
                    Print the harness that runs the agents of this Mac, and for each harness whether it is on this
                    Mac and signed in.
          agent new <name> [--home <path>] [--json]
                    Declare an agent for the agent folder that it stands for. Without --home, the service takes its
                    own agent folder. --json prints the answer of the service as JSON: the new agent in bot.
          agent add <agent> [--company <name or ID>] [--json]
                    Add an agent of this Mac to the company. <agent> is the ID or the name of the agent. --company is
                    necessary when this Mac is in more than one company. --json prints agent and space (the company),
                    each with id and name, in_space and changed as JSON.
          agent remove <agent> [--company <name or ID>] [--json]
                    Remove an agent of this Mac from the company. --json is as for agent add.
          agent connect-chat <agent> [--confirm] [--json]
                    Let the agent answer each member of its companies who writes to it. Without --confirm, print each
                    change in the agent folder of the agent and change nothing. With --confirm, make the changes.
                    Then restart the agent runner of the agent yourself. --json prints agent (id and name),
                    connected and changed as JSON, and without --confirm the command that makes the change.
          agent disconnect-chat <agent> [--json]
                    Take away what connect-chat added. Then restart the agent runner of the agent yourself.
          agent folder [--json]
                    Write the starter file that says who the agent is into the folder of the agent of this Mac,
                    when that file is not there. It never changes a file that is there. --json prints file and
                    made as JSON.
          agent key [--stdin] [--json]
                    Keep the key of a model for the harness, in a file that only you can read. In a terminal, the
                    command asks for the key and does not show it. --stdin reads it from standard input: pipe it,
                    and never give a key as an argument. No output has the key: --json prints harness, key (true
                    or false) and changed as JSON.
          agent key --remove [--json]
                    Remove that key.
          agent use <harness>|off [--json]
                    Choose the harness that runs the agents of this Mac, or turn the runner off. When the login
                    item runs the service, the command waits for the running turns and starts the service again.
                    --json prints harness (null for off) and messages as JSON.
          agent use <harness> --take-over, agent key --stdin --take-over
                    On a Mac where a program of your own answers for an agent, use and key change nothing and
                    say so. --take-over hands that agent to the runner of Coconuts: stop your program first.
        """, example: "pbpaste | coconuts agent key --stdin", flags: nil),
    Command(name: "chat", text: """
          chat send --to <member> --agent <agent> --text <text> | --file <path or -> [--company <name or ID>] [--json]
                    Write a message of an agent of this Mac to a phone member, outside a turn. <member> is a
                    member ID (coconuts member), or a name that only one phone member of the company has. --file -
                    reads the message from standard input. The message starts no turn. No form writes a message
                    in the name of a member: the words of a person are only theirs.
        """, example: "coconuts chat send --to Ben --agent Juno --text 'The numbers are ready.'", flags: nil),
    Command(name: "page", text: """
          page save --home <agent folder> --key <key> --title <title> [--format markdown|html] [--summary <text>]
                    --audience people --file <path or -> [--json]
                    For an agent that Coconuts does not run: save a page of the Library for the agent of this agent
                    folder. --file - reads the content from standard input. The same key replaces the page. A save
                    that changes nothing writes nothing. The service needs --audience people: the page is for the
                    people of the company.
          page read --home <agent folder> [--key <key>] [--json]
                    Print the page of the key, with its content and its audience, as JSON. Without --key, print the
                    list of the pages. The service of today refuses it outside a turn. The answer is JSON with and
                    without --json.
          page delete --home <agent folder> --key <key> [--json]
                    Delete the page of the key with all its versions. A key with no page changes nothing.
        """, example: "coconuts page save --home \"$HOME/agents/care\" --key spend --title Spend --audience people --file spend.md",
            flags: nil),
    Command(name: "spend", text: """
          spend [--days <N>] [--json]
                    Print the spend of the agents of this Mac for the last N days (1 to 42, 7 when not given) as
                    JSON: the total, each agent, model, harness and starter. An agent that Coconuts does not run
                    reads it outside a turn for a Spend page. The answer is JSON with and without --json.
          spend --by hour|day|agent|chat|model|kind|turn [--range day|week|month] [--tz <minutes>] [--json]
                    Print the spend over time as a table: the total with its change, its estimate and its pace, then
                    the hours of today (--by hour), the days of the last 7 or 30 days (--by day), or the same turns
                    by agent, by chat, by model, by kind of token, or the dearest turns. The range is day, or week
                    for --by day. --range alone prints the hours or the days. A day follows the clock of this Mac, or
                    the clock --tz minutes east of UTC. A turn without a price is counted as "no price", never as $0.
                    With --json, the one object of the service.
        """, example: "coconuts spend --by chat --range week", flags: nil),
    Command(name: "usage", text: """
          usage record --agent <name or ID> --harness <name> --model <ID> [--provider <name>] --input <N>
                    --output <N> --cache-read <N> --cache-write <N> [--reasoning <N>] --started <Unix seconds>
                    --ended <Unix seconds> --run <ID of the run> [--session <text>] [--json]
                    For a script: record the usage of one run that Coconuts did not start, for example a helper mote
                    that a script of the agent starts, so the Spend page counts it under the agent. The same --run a
                    second time changes nothing.
          usage record --agent <name or ID> --from-mote-session <session .jsonl> [--json]
                    Read the model, the tokens and the times from a mote session and its .usage file. The run is the
                    name of the session file and its number of calls, so after a resume only the new calls count. An
                    option given beside it replaces what the file says.
        """, example: "coconuts usage record --agent Care --from-mote-session \"$MOTE_HOME/sessions/<session>.jsonl\"",
            flags: nil),
    Command(name: "setup", text: """
          setup [--json] [--github]
                    Print where the set-up of this Mac stands, one fact on each line: Python, the install, the
                    service, the company, the agent, its chat, the phones, the paired phones and Claude Code. On a
                    Mac with an agent, then the end of the set-up: the agent folder, the skills, the model, GitHub
                    and the guide that does them. A line that needs an action says what to run. The last line
                    names the next step: install, company, joining, phone or none. --json prints the same facts as
                    JSON, with the names of before: the company is in space, and next_step says space for company.
                    "key" says only whether the key of the model is there. --github also asks gh who is signed in.
                    When the service does not answer, the company and the agent are "unknown", the next step is
                    unknown, and the command exits with 1.
          setup company [--you <your name>] [--company <name>] [--agent <name>] [--folder <path>] [--json]
                    Make a company of your own, declare its agent for its folder, add the agent to the company and
                    connect its chat. Without an option, the names are the
                    name of your account, "<first name>'s company" and "Coconut", and the folder is
                    ~/coconuts/<company>, in lower case. A second run is safe: it uses again only an active
                    company with this name that this Mac made, and only the agent of this folder. It never changes another person's
                    company, and it leaves the chat of an agent that was there as it is. --json prints space (the
                    id and the name of the company), agent, folder, chat and made (the steps that this run did) as
                    JSON.
        """, example: "coconuts setup company --you \"Ada Lovelace\"", flags: nil),
    Command(name: "skills", text: """
          skills list [--folder <agent folder>] [--json]
                    Print each skill that this Coconuts ships, and whether the agent folder has it.
          skills install [--folder <agent folder>] [--json]
                    Copy the skills that this Coconuts ships into <agent folder>/skills. A skill that is not there
                    is copied. A copy that nobody changed is updated. A copy that a person changed is kept. A
                    second run changes nothing. Without --folder, the folder is that of the agent of this Mac.
        """, example: "coconuts skills install", flags: nil),
    Command(name: "github", text: """
          github status [--folder <agent folder>] [--json]
                    Print whether gh is on this Mac, the account that it is signed in as, and the repository of
                    the work of the company. Coconuts signs nobody in: run gh auth login yourself.
          github use <owner>/<name> [--folder <agent folder>] [--json]
                    Write the repository of the work of the company into github.json of the agent folder, where
                    the agent reads it. --folder can name only the folder of the agent of this Mac. --json prints
                    repository and file as JSON.
        """, example: "coconuts github use ada/engine", flags: nil),
    Command(name: "confine", text: """
          confine [--member <member ID>] [--store <folder>]... [--own <path>]... [--read-only <path>]...
                  -- <command> [<argument>]...
                    Run the command of one agent run in a macOS sandbox. The run cannot directly read Coconuts' data
                    folder or a --store folder, and cannot change a --read-only path, Coconuts or its Python. With
                    --member, it reads and writes the private folder of that member. --own allows a path in a store
                    again: a folder when it ends with /, else a prefix of file names. The run has no bridge. It is not
                    a guard against code that a run leaves for later (docs/install-and-update.md). Nothing runs when
                    the sandbox does not start.
        """, example: "coconuts confine --member <member ID> --store <home>/sessions --store <home>/spill "
            + "--own <home>/sessions/<session>. --own <home>/spill/<session>/ -- <command>", flags: nil),
    Command(name: "version", text: """
          version [--json]
                    Print the version of the coconuts command. --json prints the version and the build.
        """, example: "coconuts version", flags: ["--json"]),
    Command(name: "help", text: """
          help [<command>]
                    Print this list, or the forms of one command. coconuts <command> --help does the same.
        """, example: "coconuts help company", arguments: 0...1),
    Command(name: "install-source", text: """
          install-source [--if-needed]
                    Install the Coconuts source that this command carries. --if-needed skips an install that is
                    current. The update agent runs this after each update.
        """, example: "coconuts install-source --if-needed", flags: ["--if-needed"], appOnly: true),
    Command(name: "service", text: """
          service   Run the Coconuts service. Its LaunchAgent uses this command.
        """, example: "coconuts service", appOnly: true),
    Command(name: "widget", text: """
          widget draw --file <page.html> --out <file.png> --width <points> --height <points> --scale <1 to 3>
                      --appearance light|dark
                    Draw the file of a page as the picture that a Home Screen widget shows. The service runs this
                    for member widgets picture and for a phone.
        """, example: "coconuts member widgets picture Ann spend --out spend.png", flags: nil, appOnly: true),
    // The earlier names. Each does what it did. The words after them are the words of before.
    Command(name: "space", text: """
          space     The earlier name of company, with the same words: space [--json], space create, space join,
                    space leave and space settings are company, company create, company join, company leave and
                    company settings. --space <name or ID> is --company <name or ID> in each command that takes
                    it, and setup space [--space <name>] is setup company [--company <name>].
        """, example: "coconuts company", flags: nil, earlier: true),
    Command(name: "team", text: """
          team      The earlier name of company, and of five forms of agent. Each form works as before:
                    team [--json], team create, team join and team leave are company, company create, company join
                    and company leave. team new-agent, team add-agent and team remove-agent are agent new, agent add
                    and agent remove. team connect-chat and team disconnect-chat are agent connect-chat and agent
                    disconnect-chat. --team <name or ID> is --company <name or ID> in each command that takes
                    it. Each form takes --json.
        """, example: "coconuts company", flags: nil, earlier: true),
    Command(name: "phones", text: """
          phones    The earlier name of member. phones [--json] is member [--json], and phones remove <ID> is
                    member remove <ID>.
        """, example: "coconuts member", flags: ["--json"], arguments: 0...2, earlier: true),
    Command(name: "pair", text: """
          pair      The earlier name of member pair, with the same words:
                    pair <code> <name> [<company>] [--of <member ID>] [--json]
        """, example: "coconuts member pair <the code on the phone> <name>", flags: ["--json"], arguments: 2...3,
            earlier: true),
    Command(name: "pair-link", text: """
          pair-link The earlier name of member invite, with the same words:
                    pair-link <name> [<company>] [--of <member ID>] [--json]
        """, example: "coconuts member invite <name>", flags: ["--json"], arguments: 1...2, earlier: true),
]

let usage = """
    Usage: coconuts <command>. Run coconuts help <command> to see one command.

    \(commands.filter { !$0.appOnly && !$0.earlier }.map(\.text).joined(separator: "\n"))

    For the LaunchAgents only:
    \(commands.filter(\.appOnly).map(\.text).joined(separator: "\n"))

    The install script puts this command in ~/Library and runs coconuts install. Coconuts keeps the companies of this
    Mac and the pages of its agents, and touches nothing of the harness until coconuts agent connect-chat --confirm or
    coconuts setup company. A member works in the web app or the iPhone app: coconuts member invite prints the link.
    coconuts uninstall removes the install. See docs/install-and-update.md.

    The earlier names still work: coconut for coconuts, and space, --space, setup space, team, --team, phones, pair,
    pair-link, usage read, settings team-phones and --audience team. coconuts help <earlier name> says which command
    it is now.
    """

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(code)
}

/// The number of one-letter changes from one word to the other (Levenshtein), for the nearest command.
func distance(_ one: String, _ other: String) -> Int {
    let other = Array(other)
    var row = Array(0...other.count)
    for (index, letter) in one.enumerated() {
        var next = [index + 1]
        for (column, match) in other.enumerated() {
            next.append(min(row[column + 1] + 1, next[column] + 1, row[column] + (letter == match ? 0 : 1)))
        }
        row = next
    }
    return row[other.count]
}

/// One line for a word that is not a command, with the nearest command when one is near.
func unknownCommand(_ word: String) -> Never {
    let near = commands.filter { !$0.earlier }.map(\.name).min { distance(word, $0) < distance(word, $1) }
    let hint = near.flatMap { distance(word, $0) <= max(2, $0.count / 3) ? " Did you mean \($0)?" : nil } ?? ""
    fail("coconuts: \(TeamTool.shellWord(word)) is not a command.\(hint) Run coconuts help.", code: 64)
}

/// The flags and the arguments of a command. An unknown flag or a wrong number of arguments prints one line and exits
/// with 64, so a typo such as --wiat never runs the command without its flag. The line names the words that the person
/// typed (`shown`), not the earlier name that does the work.
func check(_ command: Command, _ words: [String]) -> (flags: Set<String>, arguments: [String]) {
    guard let allowed = command.flags else { return ([], words) }
    var flags = Set<String>(), arguments: [String] = []
    for word in words {
        if word.hasPrefix("-") {
            guard allowed.contains(word), flags.insert(word).inserted else {
                fail("coconuts \(shown): \(TeamTool.shellWord(word)) is not an option here. Run coconuts help "
                     + "\(typed).", code: 64)
            }
        } else {
            arguments.append(word)
        }
    }
    guard command.arguments.contains(arguments.count) else {
        fail("coconuts \(shown): too \(arguments.count > command.arguments.upperBound ? "many" : "few") arguments. "
             + "Run coconuts help \(typed).", code: 64)
    }
    return (flags, arguments)
}

/// Print a value as JSON. A value that cannot be written prints one line, not a crash.
func printJSON<Value: Encodable>(_ value: Value) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    do {
        print(String(decoding: try encoder.encode(value), as: UTF8.self))
    } catch {
        fail("Coconuts could not write the answer as JSON: \(error.localizedDescription)")
    }
}

/// The full path of this tool, for a command that it prints, and its folder: Contents/Helpers in the bundle.
let executable = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0]).resolvingSymlinksInPath().path
let helpers = URL(fileURLWithPath: executable).deletingLastPathComponent()
let install = Install.standard()

/// Wait, then exit. launchd starts the service agent again after each exit, also after a clean one: the service exits
/// with 0 when a bot asks for a restart. The wait keeps an agent that cannot start from a restart every few seconds.
func waitAndExit(_ message: String) -> Never {
    print(message)
    fflush(stdout)
    sleep(300)
    exit(0)
}

/// Replace this process with the program. The output goes to the log files of the service, as with the old LaunchAgents.
func run(_ launch: Launch) -> Never {
    for (log, descriptor) in [(launch.standardOutput, STDOUT_FILENO), (launch.standardError, STDERR_FILENO)] {
        guard let log else { continue }
        let path = log.path
        do {
            try FileManager.default.createDirectory(at: log.deletingLastPathComponent(), withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
        } catch {
            fail("Coconuts could not create its log folder: \(error.localizedDescription)")
        }
        let file = open(path, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard file >= 0, dup2(file, descriptor) >= 0 else { fail("Coconuts could not open \(path).") }
        close(file)
    }
    guard chdir(launch.directory.path) == 0 else { fail("Coconuts could not open \(launch.directory.path).") }
    let arguments = launch.arguments.map { strdup($0) } + [nil]
    let environment = launch.environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
    execve(launch.executable.path, arguments, environment)
    fail("Coconuts could not start \(launch.executable.path): \(String(cString: strerror(errno)))")
}

/// The version and the build of the command, read again each time: `coconuts update` can replace the folder of the
/// command while the tool runs.
func appInfo() -> (version: String, build: String) {
    // The tool lives in Contents/Helpers. The Info.plist of the command is in Contents.
    let info = NSDictionary(contentsOf: helpers.deletingLastPathComponent().appendingPathComponent("Info.plist"))
    return (info?["CFBundleShortVersionString"] as? String ?? "unknown", info?["CFBundleVersion"] as? String ?? "unknown")
}

func appVersion() -> String {
    let info = appInfo()
    return "\(info.version) (\(info.build))"
}

/// The folder of the command: `~/Library/<name>` with Contents/{Info.plist,Helpers,Resources} (scripts/mac_command.py).
let commandRoot = helpers.deletingLastPathComponent().deletingLastPathComponent()

/// The LaunchAgents of this command. Each runs the tool by the path of its folder, which an update keeps.
let launchAgents = LaunchAgents(tool: helpers.appendingPathComponent("coconut"),
                                logs: install.data.appendingPathComponent("logs", isDirectory: true))

/// What `coconuts update --json` prints: the outcome (up_to_date, installing, installed, failed or timeout), the
/// version, the version before the check, and the message of a failure.
struct UpdateReport: Encodable {
    var outcome: String
    var version: String?
    var before: String
    var message: String?
}

/// Install the Coconuts source that this command carries with scripts/deploy.py. The output goes to the terminal (or
/// update.log for the update agent). Return the exit status and the line of a failure.
func installSource(ifNeeded: Bool, install: Install = install) -> (status: Int32, failure: String?) {
    let resources = helpers.deletingLastPathComponent().appendingPathComponent("Resources")
    guard let source = BundledSource(resources: resources) else { return (1, "This command has no Coconuts source.") }
    guard let directory = install.relativePath() else {
        return (1, "The install folder \(install.root.path) must be inside your home folder.")
    }
    if install.isCheckout() {
        print("\(install.root.path) is a Git checkout. Update its source with git pull.")
        return (ifNeeded ? 0 : 1, nil)
    }
    if ifNeeded && !source.isNewer(than: install) {
        print("Coconuts is up to date.")
        return (0, nil)
    }
    let environment = commandEnvironment(loginPath: LoginEnvironment.loginPath())
    guard let python = PythonLocator(environment: environment).locate() else { return (1, noPython) }
    let launch = Launch.update(install: install, source: source, directory: directory, python: python,
                               sidecar: helpers.appendingPathComponent("tunnel-sidecar"),
                               teamHelper: helpers.appendingPathComponent("team-helper"), environment: environment)
    let process = Process()
    process.executableURL = launch.executable
    process.arguments = Array(launch.arguments.dropFirst())
    process.environment = launch.environment
    process.currentDirectoryURL = launch.directory
    let output = Pipe()
    process.standardOutput = output
    process.standardError = output
    do {
        process.standardInput = try FileHandle(forReadingFrom: source.package)
        try process.run()
    } catch {
        return (1, "Coconuts could not start its update: \(error.localizedDescription)")
    }
    // Each chunk goes on to the terminal at once: an install can take minutes.
    var text = Data()
    while case let chunk = output.fileHandleForReading.availableData, !chunk.isEmpty {
        text.append(chunk)
        FileHandle.standardOutput.write(chunk)
    }
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        return (process.terminationStatus, DeployResult.failureLine(output: String(decoding: text, as: UTF8.self)))
    }
    return (0, nil)
}

/// `coconuts update --source`: install the source of this command when it is newer than the install, and record the
/// end of a pending update or its failure. The update runs it with the new command after a swap.
func installSourceAfterUpdate() -> Int32 {
    let preferences = UpdatePreferences()
    if install.isInstalled() {
        let result = installSource(ifNeeded: true)
        guard result.status == 0 else {
            preferences.record(UpdateResult(time: Date(), outcome: .failed,
                                            message: "The service update failed: \(result.failure ?? "unknown error")"))
            return result.status == 0 ? 1 : result.status
        }
    }
    if preferences.pendingInstall != nil {
        preferences.record(UpdateResult(time: Date(), outcome: .installed, version: appVersion()))
    }
    return 0
}

/// The check of the feed: a newer release that runs on this Mac and has the signature of this company, put in the place
/// of this command. Return the new version, nil when the command is up to date, or a failure.
func swapCommand() -> Result<String?, CommandUpdate.Failure> {
    let info = NSDictionary(contentsOf: helpers.deletingLastPathComponent().appendingPathComponent("Info.plist"))
    guard let feed = (info?["CoconutFeedURL"] as? String).flatMap(URL.init(string:)),
          let key = info?["CoconutPublicEDKey"] as? String, !key.isEmpty else {
        return .failure(.feed("this command has no feed address or key in its Info.plist"))
    }
    let build = Int(appInfo().build) ?? 0
    let releases: [CommandRelease]
    switch CommandUpdate.fetch(feed, timeout: 60) {
    case .failure(let failure): return .failure(failure)
    case .success(let data):
        do {
            releases = try CommandUpdate.releases(feed: data)
        } catch let failure as CommandUpdate.Failure {
            return .failure(failure)
        } catch {
            return .failure(.feed(error.localizedDescription))
        }
    }
    guard let release = CommandUpdate.newest(releases, after: build, feedHost: feed.host) else { return .success(nil) }
    let archive: Data
    switch CommandUpdate.fetch(release.url, timeout: 600) {
    case .failure(let failure): return .failure(failure)
    case .success(let data): archive = data
    }
    guard release.length == 0 || archive.count == release.length,
          CommandUpdate.verify(archive, signature: release.signature, publicKey: key) else { return .failure(.signature) }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("coconuts-\(UUID().uuidString).zip")
    defer { try? FileManager.default.removeItem(at: file) }
    do {
        try archive.write(to: file)
        let folder = try CommandUpdate.unpack(file, beside: commandRoot, bundleID: Company.current.bundleID)
        try CommandUpdate.replace(commandRoot, with: folder)
    } catch let failure as CommandUpdate.Failure {
        return .failure(failure)
    } catch {
        return .failure(.archive(error.localizedDescription))
    }
    return .success(release.version)
}

/// `coconuts update`: check the feed now, put a newer command in place, and let the service update its source.
/// `--automatic` is the hourly run of the update agent: it checks only while automatic updates are on, and then installs
/// the source of the command when it is newer than the install. A person's run without `--wait` leaves the source to
/// the update agent, which waits for the running agent work: a bot turn that waited here would wait for itself.
func checkForUpdates(wait: Bool, json: Bool, automatic: Bool) -> Int32 {
    let preferences = UpdatePreferences()
    let before = appVersion()
    func finish(_ outcome: String, _ code: Int32, version: String? = nil, message: String? = nil, line: String) -> Int32 {
        if json {
            printJSON(UpdateReport(outcome: outcome, version: version, before: before, message: message))
        } else if code == 0 {
            print(line)
        } else {
            FileHandle.standardError.write(Data((line + "\n").utf8))
        }
        return code
    }
    func record(_ outcome: UpdateResult.Outcome, version: String? = nil, message: String? = nil) {
        preferences.record(UpdateResult(time: Date(), outcome: outcome, version: version, message: message))
    }
    /// Install the source of the command in place now, and record the end of a pending update.
    func source() -> Int32 {
        let status = installSourceAfterUpdate()
        guard status == 0 else {
            let message = preferences.lastResult?.message ?? "The service update failed."
            return finish("failed", status, message: message, line: message)
        }
        return finish("installed", 0, version: appVersion(),
                      line: "Coconuts \(appVersion()) runs, and the service has its source.")
    }
    if automatic && !preferences.automaticUpdates { return source() }
    if !json && !automatic {
        print("Checking for updates.")
        fflush(stdout)
    }
    preferences.recordCheck()
    switch swapCommand() {
    case .failure(let failure):
        record(.failed, message: failure.description)
        return finish("failed", 1, message: failure.description, line: "The update check failed: \(failure.description)")
    case .success(nil):
        if automatic || preferences.pendingInstall != nil { return source() }
        record(.upToDate)
        return finish("up_to_date", 0, version: before, line: "Coconuts \(before) is up to date.")
    case .success(let version?):
        record(.installing, version: version)
        if automatic || wait {
            if !json { print("Coconuts \(version) is in place. Installing its source now.") }
            // The new command installs its own source: this process still runs the code of the old one.
            let status = ProcessFiles.wait(helpers.appendingPathComponent("coconut"), ["update", "--source"], quiet: json)
            guard let latest = preferences.lastResult else { return status }
            return latest.outcome == .installed
                ? finish("installed", 0, version: latest.version ?? version,
                         line: "Coconuts \(latest.version ?? version) runs, and the service has its source.")
                : finish("failed", 1, message: latest.message, line: latest.message ?? "The update failed.")
        }
        // The update agent installs the source now, after the running agent work finishes.
        _ = LaunchAgents.runLaunchctl(["kickstart", "gui/\(getuid())/\(Agent.update.rawValue)"])
        return finish("installing", 0, version: version, line: "Coconuts \(version) is in place. The service updates "
                      + "after its running agent work finishes.\nRun coconuts status later. \"Last update result\" "
                      + "says \"installed\" when the service runs the new version.")
    }
}

/// The install of the LaunchAgents: launchd gives them no COCONUT_INSTALL_DIR, so they serve the folder of the preference
/// or ~/Coconut. `install` and `uninstall` refuse a COCONUT_INSTALL_DIR that names another folder, so they never set up
/// or remove a folder that the service does not use.
func agentInstall(_ command: String) -> Install {
    let agents = Install.standard(environment: [:])
    guard agents == install else {
        fail("coconuts \(command) works on \(agents.root.path), the folder of the service, and COCONUT_INSTALL_DIR names "
             + "\(install.root.path). Run it without COCONUT_INSTALL_DIR.")
    }
    return agents
}

/// `coconuts install`: load the LaunchAgents of the service and the update check, then install the source that this
/// command carries. A second run is safe: a current agent keeps running, and a current source is not installed again.
func installCommand() -> Never {
    if Company.current.isExample { fail(Company.exampleRefusal) }
    let install = agentInstall("install")
    let legacy = LegacyAgents.present()
    guard legacy.isEmpty else {
        fail("An earlier LaunchAgent runs Coconuts (\(legacy.joined(separator: ", "))). Run python3 "
             + "\(install.root.path)/scripts/host.py migrate-to-app, then coconuts install again.")
    }
    // The service waits until the source is there (`service`), so the agents can load before the first install.
    if let failure = launchAgents.install() { fail(failure) }
    let result = installSource(ifNeeded: install.isInstalled(), install: install)
    guard result.status == 0 else {
        let message = "The service update failed: \(result.failure ?? "unknown error")"
        UpdatePreferences().record(UpdateResult(time: Date(), outcome: .failed, message: message))
        fail(message)
    }
    UpdatePreferences().record(UpdateResult(time: Date(), outcome: .installed, version: appVersion()))
    print("Coconuts \(appVersion()) is installed in \(install.root.path), and launchd runs its service.")
    print("Next: coconuts setup company, then coconuts member invite <name> to pair a phone or open the web app.")
    exit(0)
}

/// `coconuts uninstall`: remove the LaunchAgents, run the uninstaller of the install folder, move that folder to the
/// Trash and remove the preferences, in the order of UninstallRequest.run: a refusal changes nothing.
func uninstallCommand() -> Never {
    let install = agentInstall("uninstall")
    let failure = UninstallRequest.run(install: install, unregister: { launchAgents.uninstall() },
                                       unloaded: UninstallRequest.serviceUnloaded,
                                       uninstall: { removeInstallFolder(install) },
                                       register: { launchAgents.install() })
    if let failure { fail(failure) }
    let preferences = AppPreferences()
    UninstallRequest.preferenceKeys.forEach { preferences.set(nil, forKey: $0) }
    print("Coconuts removed its service, its data and \(install.root.path). To remove the command too, run: "
          + "rm -rf \(TeamTool.shellWord(commandRoot.path)) and delete the coconuts link on your PATH.")
    exit(0)
}

/// Run `desktop.py uninstall --yes` of the install, which stops the service and removes the data and edits nothing in
/// the harness, then move the install folder to the Trash. Return the line of a failure, or nil. The install is the one
/// that the LaunchAgents serve (`agentInstall`), never a checkout.
func removeInstallFolder(_ install: Install) -> String? {
    guard install.isInstalled(), !install.isCheckout() else {
        return "coconuts uninstall removes only a folder that it installed: \(install.root.path)."
    }
    let environment = LoginEnvironment.make(base: ProcessInfo.processInfo.environment, loginPath: nil)
    guard let python = PythonLocator(environment: environment).locate() else { return PythonLocator.missingLine }
    let process = Process(), output = Pipe()
    process.executableURL = python
    process.arguments = [install.root.appendingPathComponent("scripts/desktop.py").path, "uninstall", "--yes"]
    process.currentDirectoryURL = install.root
    process.environment = environment
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = output
    process.standardError = output
    do {
        try process.run()
    } catch {
        return "Coconuts could not start Python: \(error.localizedDescription)"
    }
    let text = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        return text.split(whereSeparator: \.isNewline).last.map(String.init) ?? "The uninstaller failed."
    }
    do {
        try FileManager.default.trashItem(at: install.root, resultingItemURL: nil)
    } catch {
        return "Coconuts removed its data, but it could not move \(install.root.path) to the Trash: "
            + error.localizedDescription
    }
    return nil
}

func readStatus() -> Status {
    let semaphore = DispatchSemaphore(value: 0)
    var healthy = false
    // Detached: this top-level code runs on the main thread, which waits below.
    Task.detached {
        healthy = await StatusReader.checkHealth(url: StatusReader.healthURL(install: install))
        semaphore.signal()
    }
    semaphore.wait()
    return StatusReader(install: install).read(healthy: healthy)
}

/// The teams of the service (`GET /v1/team/status`).
func readTeamStatus() -> Result<TeamServiceStatus, TeamFailure> {
    let semaphore = DispatchSemaphore(value: 0)
    var result = Result<TeamServiceStatus, TeamFailure>.failure(.noAnswer)
    // Detached: this top-level code runs on the main thread, which waits below.
    Task.detached {
        result = await TeamServiceStatus.read(install: install)
        semaphore.signal()
    }
    semaphore.wait()
    return result
}

/// What `coconuts member invite --json` prints.
struct PairLinkReport: Encodable {
    let link: String
    let png: String?
    let expires: Int
}

/// Make a pairing link, show it as a QR code, and wait until a phone pairs with it. The camera of the phone opens
/// Coconuts with the link. The lines are plain progress for an agent that runs the command.
func pairLink(launch: Launch, json: Bool) -> Never {
    let made: PairLink
    do {
        made = try PairLink.make(launch: launch)
    } catch PairLink.Failure.start(let message) {
        fail("Coconuts could not start Python: \(message)")
    } catch {
        // Python printed the reason.
        exit(1)
    }
    let link = made.link, expires = made.expires
    let code = made.code
    // The PNG is for a chat or a page that shows pictures. Only this user reads it: the link in it pairs a phone.
    let png = made.savePNG(code)
    if json {
        printJSON(PairLinkReport(link: link, png: png, expires: Int(expires)))
        exit(0)
    }
    if let code {
        print(code.terminal())
        print("Point the camera of the phone at the code. It opens Coconuts, which pairs.")
    }
    print("Link: \(link)")
    if let png { print("PNG of the code: \(png)") }
    let minutes = max(1, Int((expires - Date().timeIntervalSince1970) / 60))
    print("The link works once, for \(minutes) minutes. Waiting for the phone to pair.")
    fflush(stdout)
    while !made.isOver() {
        if made.isUsed(install: install) {
            print("The phone is paired with this Mac.")
            exit(0)
        }
        sleep(1)
    }
    fail("No phone paired before the link expired. Run coconuts member invite again.")
}

/// Send a new setup to the rendezvous box of the iPhone's code, then wait until that iPhone pairs. The lines are plain
/// progress for an agent that runs the command.
/// What `coconuts member pair --json` prints.
struct PairReport: Encodable {
    let paired: Bool
    let member: String
}

/// What `coconuts agent use --json` prints: the harness (null for off), and the lines of the runner and of the restart.
struct UseReport: Encodable {
    let harness: String?
    let messages: [String]

    enum CodingKeys: String, CodingKey { case harness, messages }

    /// `harness` is always there: null says that the runner is off.
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(harness, forKey: .harness)
        try container.encode(messages, forKey: .messages)
    }
}

/// What `coconuts agent folder --json` prints.
struct FolderReport: Encodable {
    let file: String
    let made: Bool
}

/// What `coconuts github use --json` prints.
struct RepositoryReport: Encodable {
    let repository: String
    let file: String
}

func pairPhone(code: PairingCode, member: String, launch: Launch, json: Bool) -> Never {
    let process = Process()
    process.executableURL = launch.executable
    process.arguments = Array(launch.arguments.dropFirst())
    process.environment = launch.environment
    process.currentDirectoryURL = launch.directory
    let output = Pipe()
    process.standardOutput = output
    do {
        try process.run()
    } catch {
        fail("Coconuts could not start Python: \(error.localizedDescription)")
    }
    let setup = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0,
          let fields = try? JSONSerialization.jsonObject(with: setup) as? [String: Any],
          let relay = (fields["relay"] as? String).flatMap(URL.init(string:)),
          let expires = fields["expires"] as? Double,
          let secret = fields["secret"] as? String else { exit(1) }
    // With --json, the only output is the result.
    func say(_ line: String) {
        guard !json else { return }
        print(line)
        fflush(stdout)
    }
    say("Sending the setup to the iPhone.")
    let semaphore = DispatchSemaphore(value: 0)
    var failure: Error?
    // Detached: this top-level code runs on the main thread, which waits below.
    Task.detached {
        do { try await Rendezvous.send(relay: relay, code: code, setup: setup) } catch { failure = error }
        semaphore.signal()
    }
    semaphore.wait()
    if let failure { fail("\(failure)") }
    say("Waiting for the iPhone to pair.")
    // The service marks this setup's secret when its iPhone pairs. The service refuses the secret after the expiry, so a
    // few seconds more cover a pairing request that started just before it.
    while Date().timeIntervalSince1970 < expires + 5 {
        if pairingSecretUsed(install: install, secret: secret) == true {
            if json { printJSON(PairReport(paired: true, member: member)) }
            say("The iPhone is paired with this Mac.")
            exit(0)
        }
        sleep(1)
    }
    fail("The iPhone did not pair before the code expired. Make a new code on the iPhone, then try again.")
}

/// `coconuts settings phones on|off`: see TeamPhones.set in CoconutKit. A failure exits with 1.
func setTeamPhones(_ on: Bool, json: Bool) -> Never {
    var messages: [String] = []
    do {
        let outcome = try TeamPhones.set(on, install: install, helpers: helpers) { line in
            // With --json, the lines of the progress are in the result.
            if json { messages.append(line) } else { print(line) }
        }
        if json { printJSON(PhonesReport(phones: on, outcome: outcome, messages: messages)) }
    } catch {
        fail((messages + ["\(error)"]).joined(separator: "\n"))
    }
    exit(0)
}

/// The invite link from standard input. A terminal does not show it.
@Sendable func readInviteLink() -> String? {
    guard isatty(STDIN_FILENO) == 1 else {
        return String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    }
    var buffer = [CChar](repeating: 0, count: 8192)
    guard readpassphrase("Invite link: ", &buffer, buffer.count, RPP_REQUIRE_TTY) != nil else { return nil }
    defer { memset_s(&buffer, buffer.count, 0, buffer.count) }
    return String(cString: buffer)
}

/// Run a command of the service and print its output: status 0 to standard output, any other to standard error.
func serve(_ work: @escaping @Sendable () async -> TeamOutput) -> Never {
    let semaphore = DispatchSemaphore(value: 0)
    var output = TeamOutput(lines: [])
    // Detached: this top-level code runs on the main thread, which waits below.
    Task.detached {
        output = await work()
        semaphore.signal()
    }
    semaphore.wait()
    guard output.status == 0 else { fail(output.lines.joined(separator: "\n"), code: output.status) }
    output.lines.forEach { print($0) }
    exit(0)
}

/// `coconuts company` and the agent commands of a company: see TeamTool in CoconutKit. The words are those of
/// `coconut team`, the earliest name. A refusal names the command that the person typed.
func team(_ arguments: [String]) -> Never {
    let request: TeamCommand.Request
    do {
        request = try TeamCommand.request(arguments, noun: ["team", "space"].contains(typed) ? typed : "company")
    } catch let failure as TeamFailure where failure != .usage {
        fail(failure.lines.joined(separator: "\n"), code: failure.status)
    } catch {
        fail("This is not a form of coconuts \(typed). Run coconuts help \(typed).", code: 64)
    }
    let command = request.command
    if let arguments = command.chatArguments(json: request.json) {
        // The change of an agent folder runs in Python (scripts/team_chat.py).
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        let environment = commandEnvironment(loginPath: LoginEnvironment.loginPath())
        guard let python = PythonLocator(environment: environment).locate() else { fail(noPython) }
        run(.teamChat(install: install, python: python, environment: environment, arguments: arguments))
    }
    let tool = TeamTool(transport: BridgeTransport(install: install, timeout: command.timeout), readLink: readInviteLink)
    serve { await tool.run(request) }
}

/// The environment of a command that starts Python, without the variables of the ports (ServiceEnvironment).
func commandEnvironment(loginPath: String?) -> [String: String] {
    LoginEnvironment.make(base: ProcessInfo.processInfo.environment, loginPath: loginPath)
}

/// What the tool says when it finds no Python.
let noPython = PythonLocator.missingLine

/// Read the set-up of this Mac. `account` asks gh who is signed in, which asks GitHub.
func readSetup(account: Bool) -> SetupStatus {
    let python = PythonLocator(environment: commandEnvironment(loginPath: nil)).locate()
    let loginPath = LoginEnvironment.loginPath()
    let claude = ClaudeCode.locate(loginPath: loginPath)
    let environment = commandEnvironment(loginPath: loginPath)
    let github = account ? GitHubFacts.account(loginPath: loginPath, environment: environment) : GitHubFacts()
    let semaphore = DispatchSemaphore(value: 0)
    var status: SetupStatus?
    // Detached: this top-level code runs on the main thread, which waits below.
    Task.detached {
        status = await SetupStatus.read(install: install, python: python, claudeCode: claude, github: github,
                                        environment: environment)
        semaphore.signal()
    }
    semaphore.wait()
    guard let status else { fail("Coconuts could not read the set-up.") }
    return status
}

/// The words of `skills`, `agent` and `github`. A wrong word prints the forms of the command and exits with 64.
func finishWords(_ command: Command, _ words: [String], options: Set<String> = [], flags: Set<String> = []) -> FinishWords {
    do {
        return try FinishWords.parse(words, options: options, flags: flags,
                                     usage: "This is not a form of coconuts \(command.name). Run coconuts help \(command.name).")
    } catch let failure as TeamFailure {
        fail(failure.lines.joined(separator: "\n"), code: failure.status)
    } catch {
        fail("Run coconuts help \(command.name).", code: 64)
    }
}

/// The agent folder of a command: `--folder`, else the folder of the agent of this Mac, which the service names.
func agentFolder(_ option: String?, canGive: Bool = true) -> URL {
    if let option {
        return URL(fileURLWithPath: NSString(string: option).expandingTildeInPath).standardizedFileURL
    }
    let status = readSetup(account: false)
    if let unread = status.unread {
        fail("Coconuts could not read the agent of this Mac: \(unread)" + (canGive ? " Give --folder." : ""))
    }
    guard let folder = status.agentFolder else {
        fail("This Mac has no agent yet. Run coconuts setup company first"
             + (canGive ? ", or give --folder <agent folder>." : "."))
    }
    return URL(fileURLWithPath: folder, isDirectory: true)
}

/// Run a program and wait for it. Return its exit status and what it wrote to standard output. Its standard error
/// goes to the terminal, so a refusal still prints its line.
func captured(_ launch: Launch) -> (status: Int32, text: String) {
    let process = Process(), output = Pipe()
    process.executableURL = launch.executable
    process.arguments = Array(launch.arguments.dropFirst())
    process.environment = launch.environment
    process.currentDirectoryURL = launch.directory
    process.standardOutput = output
    do {
        try process.run()
    } catch {
        fail("Coconuts could not start Python: \(error.localizedDescription)")
    }
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, String(decoding: data, as: UTF8.self))
}

/// Run a command of the runner in Python, in place of this tool.
func runner(_ arguments: [String]) -> Never {
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    let environment = commandEnvironment(loginPath: LoginEnvironment.loginPath())
    guard let python = PythonLocator(environment: environment).locate() else { fail(noPython) }
    run(.runner(install: install, python: python, environment: environment, arguments: arguments))
}

let words = Array(CommandLine.arguments.dropFirst())
/// The command that the person typed, and the command that does the work: an earlier name does the work of `company`, of
/// `member` and of five forms of `agent`, with the words of before.
let typed = words.first ?? ""
var name = typed
var rest = Array(words.dropFirst())
/// The words that a refusal names: the command, with its verb for `member pair` and `member invite`.
var shown = typed
if ["", "-h", "--help"].contains(typed) {
    print(usage)
    exit(0)
}
guard let asked = commands.first(where: { $0.name == typed }) else { unknownCommand(typed) }
// The words after -- belong to the command that `confine` runs.
if rest.prefix(while: { $0 != "--" }).contains(where: { $0 == "--help" || $0 == "-h" }) {
    print("Usage:\n\(asked.text)\n\nExample: \(asked.example)")
    exit(0)
}
/// The verbs of `agent` that are forms of the earlier `team`.
let spaceAgentVerbs = ["new": "new-agent", "add": "add-agent", "remove": "remove-agent", "connect-chat": "connect-chat",
                       "disconnect-chat": "disconnect-chat"]
switch typed {
case "company", "space":
    // `company` has only the forms of a company. The forms of an agent are under `agent`. `space` is its earlier name.
    if let verb = rest.first, !verb.hasPrefix("-"), !["create", "join", "leave", "settings"].contains(verb) {
        fail("This is not a form of coconuts \(typed). Run coconuts help \(typed).", code: 64)
    }
    if rest.first == "settings" {
        let command: SpaceSettingsCommand
        do {
            command = try SpaceSettingsCommand.parse(Array(rest.dropFirst()))
        } catch {
            fail("This is not a form of coconuts \(typed) settings. Run coconuts help \(typed).", code: 64)
        }
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        let tool = TeamTool(transport: BridgeTransport(install: install, timeout: 60))
        serve { await tool.spaceSettings(command) }
    }
    name = "team"
case "agent":
    if let verb = rest.first, let earlier = spaceAgentVerbs[verb] {
        name = "team"
        rest[0] = earlier
    }
case "member":
    switch rest.first {
    case "widgets"?:
        let command: WidgetCommand
        do {
            command = try WidgetCommand.parse(Array(rest.dropFirst()))
        } catch {
            fail(WidgetCommand.usage.lines.joined(separator: "\n"), code: 64)
        }
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        guard TeamPhones.isOn(install: install) else {
            fail("The phones of the members are off on this Mac. Run coconuts settings phones on.")
        }
        let tool = TeamTool(transport: BridgeTransport(install: install, timeout: 60))
        serve { await tool.widget(command) }
    case "views"?:
        let command: MemberViewsCommand
        do {
            command = try MemberViewsCommand.parse(Array(rest.dropFirst()))
        } catch {
            fail(MemberViewsCommand.usage.lines.joined(separator: "\n"), code: 64)
        }
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        let tool = TeamTool(transport: BridgeTransport(install: install, timeout: 60))
        serve { await tool.memberViews(command) }
    case "layout"?:
        let command: MemberLayoutCommand
        do {
            command = try MemberLayoutCommand.parse(Array(rest.dropFirst()))
        } catch {
            fail(MemberLayoutCommand.usage.lines.joined(separator: "\n"), code: 64)
        }
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        let tool = TeamTool(transport: BridgeTransport(install: install, timeout: 60))
        serve { await tool.memberLayout(command) }
    case "prefs"?:
        let command: MemberPrefsCommand
        do {
            command = try MemberPrefsCommand.parse(Array(rest.dropFirst()))
        } catch {
            fail(MemberPrefsCommand.usage.lines.joined(separator: "\n"), code: 64)
        }
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        let tool = TeamTool(transport: BridgeTransport(install: install, timeout: 60))
        serve { await tool.memberPrefs(command) }
    case "pair"?, "invite"?:
        name = rest[0] == "pair" ? "pair" : "pair-link"
        shown = "member \(rest[0])"
        rest.removeFirst()
    default:
        name = "phones"
    }
default:
    break
}
// `--of <member ID>` of `member pair` and `member invite` is the one option with a value: the member with a Mac that a
// new phone is linked to.
var linkedTo: [String] = []
if ["pair", "pair-link"].contains(name), let index = rest.firstIndex(of: "--of") {
    guard index + 1 < rest.count else { fail("coconuts \(shown): give a member ID after --of.", code: 64) }
    linkedTo = ["--of", rest[index + 1]]
    rest.removeSubrange(index...index + 1)
}
guard let command = commands.first(where: { $0.name == name }) else { unknownCommand(typed) }
let (flags, arguments) = check(command, rest)
switch name {
case "help":
    guard let wanted = arguments.first else {
        print(usage)
        exit(0)
    }
    guard let command = commands.first(where: { $0.name == wanted }) else { unknownCommand(wanted) }
    print("Usage:\n\(command.text)\n\nExample: \(command.example)")
case "service":
    // An update replaces the source now. launchd started this tool again after the update stopped the service.
    while install.isHeld() {
        sleep(2)
    }
    guard install.isInstalled() else { waitAndExit("Coconuts is not installed in \(install.root.path).") }
    let environment = commandEnvironment(loginPath: LoginEnvironment.loginPath())
    guard let python = PythonLocator(environment: environment).locate() else { waitAndExit(noPython) }
    run(.service(install: install, python: python, environment: environment,
                 teamHelper: helpers.appendingPathComponent("team-helper"),
                 sidecar: helpers.appendingPathComponent("tunnel-sidecar")))
case "pair":
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    guard TeamPhones.isOn(install: install) else {
        fail("The phones of the members are off on this Mac. Run coconuts settings phones on.")
    }
    let environment = commandEnvironment(loginPath: nil)
    guard let python = PythonLocator(environment: environment).locate() else { fail(noPython) }
    guard let code = PairingCode(arguments[0]) else {
        fail("This is not a Coconuts pairing code. Copy the message from the phone again.")
    }
    pairPhone(code: code, member: arguments[1],
              launch: .pairingSetup(install: install, python: python, environment: environment,
                                    member: linkedTo + Array(arguments.dropFirst())),
              json: flags.contains("--json"))
case "pair-link":
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    guard TeamPhones.isOn(install: install) else {
        fail("The phones of the members are off on this Mac. Run coconuts settings phones on.")
    }
    let environment = commandEnvironment(loginPath: nil)
    guard let python = PythonLocator(environment: environment).locate() else { fail(noPython) }
    pairLink(launch: .pairingSetup(install: install, python: python, environment: environment,
                                   member: linkedTo + arguments, link: true),
             json: flags.contains("--json"))
case "install-source":
    let result = installSource(ifNeeded: flags.contains("--if-needed"))
    if let failure = result.failure { FileHandle.standardError.write(Data((failure + "\n").utf8)) }
    exit(result.status)
case "install":
    installCommand()
case "uninstall":
    uninstallCommand()
case "status":
    let status = readStatus()
    // A stopped service has no listener to ask.
    let team = status.service == .stopped || status.service == .notInstalled ? .failure(.noAnswer) : readTeamStatus()
    if flags.contains("--json") {
        do {
            print(try StatusReport(status: status, team: team).json())
        } catch {
            fail("Coconuts could not write the answer as JSON: \(error.localizedDescription)")
        }
    } else {
        StatusText.lines(version: appVersion(), preferences: UpdatePreferences(), status: status, team: team)
            .forEach { print($0) }
    }
case "setup":
    let command: SetupCommand
    do {
        command = try SetupCommand.parse(rest)
    } catch let failure as TeamFailure {
        fail(failure.lines.joined(separator: "\n"), code: failure.status)
    } catch {
        fail(SetupCommand.usage, code: 64)
    }
    switch command {
    case .show(let json, let github):
        let status = readSetup(account: github)
        if json {
            printJSON(status)
        } else {
            status.lines().forEach { print($0) }
        }
        if let unread = status.unread {
            // Not "no company": the service did not say. An agent must not start a set-up on this answer.
            fail("Coconuts could not read the company and the agent: \(unread)")
        }
    case .space(let you, let space, let agent, let folder, let relay, let json):
        var names = SpaceSetup.Names.suggested(fullName: NSFullUserName())
        if let you { names.you = you }
        if let space {
            names.space = space
            names.folder = SpaceSetup.Names.folder(space: space)
        }
        if let agent { names.agent = agent }
        if let folder {
            names.folder = URL(fileURLWithPath: NSString(string: folder).expandingTildeInPath).standardizedFileURL.path
        }
        let transport = BridgeTransport(install: install, timeout: 180)
        let chosen = names
        serve {
            do {
                let result = try await SpaceSetup.run(chosen, transport: transport, relay: relay)
                return json ? try result.json() : TeamOutput(lines: result.lines)
            } catch let failure as TeamFailure {
                return TeamOutput(lines: failure.lines, status: failure.status)
            } catch {
                return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts "
                                          + "update, then try again."], status: 1)
            }
        }
    }
case "skills":
    let words = finishWords(command, rest, options: ["--folder"], flags: ["--json"])
    guard words.positional == ["list"] || words.positional == ["install"] else {
        fail("coconuts skills: the forms are coconuts skills list and coconuts skills install.", code: 64)
    }
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    let folder = agentFolder(words.options["--folder"])
    let items: [Skills.Item]
    if words.positional == ["list"] {
        items = Skills.list(install: install, folder: folder)
    } else {
        do {
            items = try Skills.install(install: install, folder: folder)
        } catch let failure as TeamFailure {
            fail(failure.lines.joined(separator: "\n"), code: failure.status)
        } catch {
            fail("Coconuts could not copy the skills.")
        }
    }
    if words.flags.contains("--json") {
        printJSON(items)
    } else {
        items.forEach { print(Skills.line($0, folder: folder)) }
        if items.isEmpty { print("This Coconuts ships no skill.") }
    }
case "agent":
    let words = finishWords(command, rest, flags: ["--json", "--stdin", "--remove", "--take-over"])
    let takeOver = words.flags.contains("--take-over") ? ["--take-over"] : []
    let json = words.flags.contains("--json")
    switch (words.positional.first, words.positional.count) {
    case ("folder"?, 1) where words.flags.isSubset(of: ["--json"]):
        do {
            let made = try AgentFolder.prepare(status: readSetup(account: false), install: install)
            if json {
                printJSON(FolderReport(file: made.file.path, made: made.made))
                break
            }
            print(made.made ? "Coconuts wrote \(made.file.path). It says who the agent is, and it is yours to change."
                  : "\(made.file.path) is there already. Coconuts left it as it is.")
        } catch let failure as TeamFailure {
            fail(failure.lines.joined(separator: "\n"), code: failure.status)
        } catch {
            fail("Coconuts could not write the file.")
        }
    case ("status"?, 1) where words.flags.isSubset(of: ["--json"]):
        runner(["status"] + words.flags.sorted())
    case ("key"?, 1) where words.flags.subtracting(["--json"]) == ["--remove"]:
        runner(["key", "--remove"] + (json ? ["--json"] : []))
    case ("key"?, 1) where words.flags.isSubset(of: ["--stdin", "--take-over", "--json"]):
        // A key never comes as an argument. Without --stdin, only a terminal gives it, and it does not show.
        guard words.flags.contains("--stdin") || isatty(STDIN_FILENO) == 1 else {
            fail("coconuts agent key: pipe the key with --stdin, or run the command in a terminal.", code: 64)
        }
        runner(["key"] + takeOver + (json ? ["--json"] : []))
    case ("use"?, 2) where words.flags.isSubset(of: ["--take-over", "--json"]):
        guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
        let environment = commandEnvironment(loginPath: LoginEnvironment.loginPath())
        guard let python = PythonLocator(environment: environment).locate() else { fail(noPython) }
        let launch = Launch.runner(install: install, python: python, environment: environment,
                                   arguments: ["use", words.positional[1]] + takeOver)
        let harness = words.positional[1] == "off" ? nil : words.positional[1]
        guard json else {
            let status = ProcessFiles.wait(launch.executable, Array(launch.arguments.dropFirst()),
                                           environment: launch.environment, directory: launch.directory)
            guard status == 0 else { exit(status == 2 ? 64 : 1) }
            exit(RunnerFacts.restart(install: install, harness: harness) { print($0) } ? 0 : 1)
        }
        // With --json, the lines of the runner and of the restart are in the result. A refusal of the runner still
        // goes to standard error.
        let (status, text) = captured(launch)
        guard status == 0 else { exit(status == 2 ? 64 : 1) }
        var messages = text.split(separator: "\n").map(String.init)
        guard RunnerFacts.restart(install: install, harness: harness, say: { messages.append($0) }) else {
            fail(messages.joined(separator: "\n"))
        }
        printJSON(UseReport(harness: harness, messages: messages))
    default:
        fail("This is not a form of coconuts agent. Run coconuts help agent.", code: 64)
    }
case "github":
    let words = finishWords(command, rest, options: ["--folder"], flags: ["--json"])
    switch (words.positional.first, words.positional.count) {
    case ("status"?, 1):
        let loginPath = LoginEnvironment.loginPath()
        var facts = GitHubFacts.account(loginPath: loginPath, environment: commandEnvironment(loginPath: loginPath))
        // Without --folder and without an agent, the other two lines still print.
        let folder = words.options["--folder"].map { agentFolder($0) }
            ?? readSetup(account: false).agentFolder.map { URL(fileURLWithPath: $0, isDirectory: true) }
        facts.repository = folder.flatMap { GitHubFacts.repository(folder: $0) }
        if words.flags.contains("--json") {
            printJSON(facts)
        } else {
            facts.lines().forEach { print($0) }
        }
    case ("use"?, 2):
        // The file goes only into the folder of the agent of this Mac: --folder can name that folder, and no other.
        let folder = agentFolder(nil, canGive: false)
        if let given = words.options["--folder"],
           agentFolder(given).resolvingSymlinksInPath().path != folder.resolvingSymlinksInPath().path {
            fail("\(agentFolder(given).path) is not the folder of the agent of this Mac (\(folder.path)). Nothing changed.")
        }
        do {
            try GitHubFacts.use(words.positional[1], folder: folder)
        } catch let failure as TeamFailure {
            fail(failure.lines.joined(separator: "\n"), code: failure.status)
        } catch {
            fail("Coconuts could not write the repository.")
        }
        if words.flags.contains("--json") {
            printJSON(RepositoryReport(repository: words.positional[1], file: GitHubFacts.file(folder: folder).path))
        } else {
            print("The repository of the work of the company is \(words.positional[1]). It is in "
                  + "\(GitHubFacts.file(folder: folder).path), where the agent reads it.")
        }
    default:
        fail("This is not a form of coconuts github. Run coconuts help github.", code: 64)
    }
case "update":
    if flags.contains("--source") { exit(installSourceAfterUpdate()) }
    exit(checkForUpdates(wait: flags.contains("--wait"), json: flags.contains("--json"),
                         automatic: flags.contains("--automatic")))
case "team":
    team(rest)
case "chat":
    let command: ChatCommand
    do {
        command = try ChatCommand.parse(rest)
    } catch {
        fail(ChatCommand.usage.lines.joined(separator: "\n"), code: 64)
    }
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    // The service has the routes of the group chats only with the phones on.
    guard TeamPhones.isOn(install: install) else {
        fail("The phones of the members are off on this Mac. Run coconuts settings phones on.")
    }
    let tool = TeamTool(transport: BridgeTransport(install: install, timeout: 60))
    serve { await tool.chat(command) }
case "widget":
    if rest.first == "draw" {
        // For the service only: draw the file of a page as a picture (WidgetDrawing). WebKit needs the main thread.
        guard let asked = WidgetDrawing.arguments(Array(rest.dropFirst())) else {
            fail(WidgetCommand.usage.lines.joined(separator: "\n"), code: 64)
        }
        let drawing = MainActor.assumeIsolated {
            WidgetDrawing(file: asked.file, out: asked.out, width: asked.width, height: asked.height, scale: asked.scale,
                          dark: asked.dark) { drawn in exit(drawn ? 0 : 1) }
        }
        MainActor.assumeIsolated { drawing.start() }
        RunLoop.main.run()
        exit(1)
    }
    fail(WidgetCommand.usage.lines.joined(separator: "\n"), code: 64)
case "usage", "spend":
    // `spend` is `usage read`, the earlier name, which still works.
    if typed == "spend" && SpendCommand.isAsked(rest) {
        let command: SpendCommand
        do {
            command = try SpendCommand.parse(rest)
        } catch let failure as TeamFailure {
            fail(failure.lines.joined(separator: "\n"), code: failure.status)
        } catch {
            fail(SpendCommand.usage, code: 64)
        }
        let tool = AgentTool(transport: BridgeTransport(install: install, timeout: 60))
        serve { await tool.spend(command) }
    }
    let run: UsageRun
    do {
        run = try UsageRun.parse(typed == "spend" ? ["read"] + rest : rest)
    } catch let failure as TeamFailure where typed == "usage" {
        fail(failure.lines.joined(separator: "\n"), code: failure.status)
    } catch {
        fail(typed == "spend" ? "This is not a form of coconuts spend. Run coconuts help spend." : UsageRun.usage, code: 64)
    }
    let tool = AgentTool(transport: BridgeTransport(install: install, timeout: 60))
    serve { await tool.record(run) }
case "page":
    let run: PageRun
    do {
        run = try PageRun.parse(rest)
    } catch {
        fail(PageRun.usage, code: 64)
    }
    let tool = AgentTool(transport: BridgeTransport(install: install, timeout: 60))
    serve { await tool.page(run) }
case "settings":
    let preferences = UpdatePreferences()
    switch (arguments.first, arguments.dropFirst().first) {
    case (nil, nil):
        break
    case ("automatic-updates"?, let value?) where value == "on" || value == "off":
        preferences.setAutomaticUpdates(value == "on")
    // `team-phones` is the earlier name of `phones`.
    case (let setting?, let value?) where ["phones", "team-phones"].contains(setting) && (value == "on" || value == "off"):
        setTeamPhones(value == "on", json: flags.contains("--json"))
    default:
        fail("coconuts settings: the form is coconuts settings automatic-updates on|off, or phones on|off. Run "
             + "coconuts help settings.", code: 64)
    }
    if flags.contains("--json") {
        printJSON(["automatic_updates": preferences.automaticUpdates])
    } else {
        print("Automatic updates: \(preferences.automaticUpdates ? "on" : "off")")
    }
case "phones":
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    guard arguments.isEmpty || (arguments.count == 2 && arguments[0] == "remove") else {
        fail("coconuts \(typed): the form is coconuts \(typed), or coconuts \(typed) remove <ID>.", code: 64)
    }
    let environment = commandEnvironment(loginPath: nil)
    guard let python = PythonLocator(environment: environment).locate() else { fail(noPython) }
    run(.phones(install: install, python: python, environment: environment,
                arguments: arguments + (flags.contains("--json") ? ["--json"] : [])))
case "confine":
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    guard let python = PythonLocator(environment: commandEnvironment(loginPath: nil)).locate() else { fail(noPython) }
    // The run keeps the environment of its starter, not the login environment of the service.
    run(.confine(install: install, python: python,
                 environment: ServiceEnvironment.stripped(ProcessInfo.processInfo.environment),
                 bundle: helpers.deletingLastPathComponent().deletingLastPathComponent(), arguments: rest))
case "version":
    let info = appInfo()
    if flags.contains("--json") {
        printJSON(["version": info.version, "build": info.build])
    } else {
        print(appVersion())
    }
default:
    unknownCommand(typed)
}

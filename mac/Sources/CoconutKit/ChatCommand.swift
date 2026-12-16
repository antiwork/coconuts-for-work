import Foundation

/// `coconuts chat send`: a message of an agent to a phone member, outside a turn, and `coconuts chat read`: the words
/// of the direct chat of a member with an agent. The service does the work: `POST /v1/team/rooms/<room>/sends` and
/// `GET /v1/team/rooms/<room>/reads` on the main listener, with the token of the bridge file
/// (backend/coconut/team_sends.py). A refusal prints the text of the service.
public enum ChatCommand: Equatable, Sendable {
    /// `text` is the message, or `file` the path that holds it, `-` for standard input.
    case send(member: String, agent: String, text: String?, file: String?, space: String?, json: Bool)
    /// `chat read`: the messages of the direct chat of `member` with `agent`, and `thread` for one conversation of
    /// it. Inside a company each chat is open to each member.
    case read(member: String, agent: String, thread: String?, limit: String?, before: String?, space: String?,
              json: Bool)

    public static let usage = TeamFailure(lines: ["This is not a form of coconuts chat. Run coconuts help chat."],
                                          status: 64)

    /// Read the arguments after `chat`. Each option takes one value and comes once.
    public static func parse(_ arguments: [String]) throws -> ChatCommand {
        var positional: [String] = [], options: [String: String] = [:], json = false, index = 0
        while index < arguments.count {
            let argument = arguments[index]
            index += 1
            if argument == "--json" && !json {
                json = true
                continue
            }
            // `-` alone is standard input, the value of `--file`.
            guard argument.hasPrefix("--") else {
                positional.append(argument)
                continue
            }
            // `--space` and `--team` are the earlier names of `--company`.
            let option = CompanyOption.names.contains(argument) ? "--space" : argument
            guard ["--space", "--agent", "--to", "--text", "--file", "--of", "--thread", "--limit", "--before"]
                    .contains(option),
                  options[option] == nil, index < arguments.count, !arguments[index].isEmpty else { throw usage }
            options[option] = arguments[index]
            index += 1
        }
        if positional == ["read"] {
            guard let member = options["--of"], let agent = options["--agent"],
                  Set(options.keys).isSubset(of: ["--space", "--of", "--agent", "--thread", "--limit", "--before"])
            else { throw usage }
            return .read(member: member, agent: agent, thread: options["--thread"], limit: options["--limit"],
                         before: options["--before"], space: options["--space"], json: json)
        }
        // One source of the words: --text or --file.
        guard positional == ["send"], options["--of"] == nil, options["--thread"] == nil, options["--limit"] == nil,
              options["--before"] == nil, let agent = options["--agent"], let member = options["--to"],
              (options["--text"] == nil) != (options["--file"] == nil) else { throw usage }
        return .send(member: member, agent: agent, text: options["--text"], file: options["--file"],
                     space: options["--space"], json: json)
    }
}

extension TeamTool {
    public func chat(_ command: ChatCommand) async -> TeamOutput {
        do {
            switch command {
            case .send(let member, let agent, let text, let file, let space, let json):
                let words: String
                if let text {
                    words = text
                } else {
                    let handle = file == "-" ? FileHandle.standardInput : FileHandle(forReadingAtPath: file ?? "")
                    guard let handle, let read = String(data: handle.readDataToEndOfFile(), encoding: .utf8) else {
                        throw TeamFailure("Coconuts could not read \(file ?? "") as text. Nothing was sent.")
                    }
                    words = read
                }
                let room = try choose(space, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
                let data: Data
                do {
                    data = try await call("POST", "/v1/team/rooms/\(path(room.room))/sends",
                                          ["agent": agent, "text": words, "member": member])
                } catch let failure as TeamFailure where failure == .oldService {
                    throw TeamFailure("The Coconuts service on this Mac does not take chat commands. Turn the phones "
                                      + "on with coconuts settings phones on, or run coconuts update, then try again.")
                }
                if json { return TeamOutput(lines: [try AgentTool.text(data)]) }
                let answer = try Self.object(data)
                return TeamOutput(lines: ["\(answer["agent"] as? String ?? agent) wrote to \(member) in their direct chat."])
            case .read(let member, let agent, let thread, let limit, let before, let space, let json):
                let room = try choose(space, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
                var allowed = CharacterSet.urlQueryAllowed
                allowed.remove(charactersIn: "&=+?#")
                let pairs = [("member", member), ("agent", agent), ("thread", thread), ("limit", limit),
                             ("before", before)]
                let query = pairs.compactMap { key, value in
                    value.map { key + "=" + ($0.addingPercentEncoding(withAllowedCharacters: allowed) ?? "") }
                }.joined(separator: "&")
                let data: Data
                do {
                    data = try await call("GET", "/v1/team/rooms/\(path(room.room))/reads?" + query)
                } catch let failure as TeamFailure where failure == .oldService {
                    throw TeamFailure("The Coconuts service on this Mac does not take chat commands. Turn the phones "
                                      + "on with coconuts settings phones on, or run coconuts update, then try again.")
                }
                if json { return TeamOutput(lines: [try AgentTool.text(data)]) }
                return TeamOutput(lines: Self.readLines(try Self.object(data), room: room.name))
            }
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts "
                                      + "update, then try again."], status: 1)
        }
    }

    /// An answer of the service that is no object.
    struct ChatAnswer: Error {}

    static func object(_ data: Data) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw ChatAnswer() }
        return object
    }

    /// The words of a chat, the oldest first: a heading, then each message with its time and its writer, and at the
    /// end how to read the older ones.
    static func readLines(_ answer: [String: Any], room: String) -> [String] {
        let memberName = answer["member_name"] as? String ?? ""
        let agentName = answer["agent"] as? String ?? ""
        var lines = ["The chat of \(memberName) with \(agentName) in \(room)"
                     + (answer["thread"] is String ? ", one conversation:" : ":")]
        let messages = (answer["messages"] as? [[String: Any]] ?? []).reversed()
        if messages.isEmpty { lines.append("No message.") }
        for message in messages {
            let writer = message["this_mac"] as? Bool == true ? memberName : agentName
            lines.append("")
            lines.append("\(message["created_at"] as? String ?? "") \(writer):")
            lines += (message["text"] as? String ?? "").components(separatedBy: "\n")
        }
        if let older = answer["before"] as? Int {
            lines += ["", "Older messages: add --before \(older)."]
        }
        return lines
    }
}

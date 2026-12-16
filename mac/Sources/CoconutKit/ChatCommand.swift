import Foundation

/// `coconuts chat send`: a message of an agent to a phone member, outside a turn. The service does the work: `POST
/// /v1/team/rooms/<room>/sends` on the main listener, with the token of the bridge file
/// (backend/coconut/team_sends.py). A refusal prints the text of the service.
public enum ChatCommand: Equatable, Sendable {
    /// `text` is the message, or `file` the path that holds it, `-` for standard input.
    case send(member: String, agent: String, text: String?, file: String?, space: String?, json: Bool)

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
            guard ["--space", "--agent", "--to", "--text", "--file"].contains(option),
                  options[option] == nil, index < arguments.count, !arguments[index].isEmpty else { throw usage }
            options[option] = arguments[index]
            index += 1
        }
        // One source of the words: --text or --file.
        guard positional == ["send"], let agent = options["--agent"], let member = options["--to"],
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
}

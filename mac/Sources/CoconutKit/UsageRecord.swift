import Foundation

public struct UsageRun: Equatable, Sendable {
    public var agent = ""
    /// The days of `coconuts spend`, or nil for `coconuts usage record`.
    public var days: Int?
    public static let maxDays = 42
    public var fields: [String: String] = [:]
    public var json = false

    public static let usage = "This is not a form of coconuts usage. Run coconuts help usage."
    static let options = ["--client": "harness", "--harness": "harness", "--company": "company", "--cost-usd": "cost_usd",
                          "--model": "model", "--provider": "provider", "--run": "run",
                          "--session": "session", "--input": "input_tokens", "--output": "output_tokens",
                          "--cache-read": "cache_read_tokens", "--cache-write": "cache_write_tokens",
                          "--reasoning": "reasoning_tokens", "--started": "started_at", "--ended": "ended_at"]

    /// Read the arguments after `usage`.
    public static func parse(_ arguments: [String]) throws -> UsageRun {
        if arguments.first == "read" {
            // The answer is JSON with and without --json: the word is there so that each command takes it.
            var arguments = arguments
            if let index = arguments.firstIndex(of: "--json"), index == 1 || index == arguments.count - 1 {
                arguments.remove(at: index)
            }
            let days = arguments.count == 1 ? 7
                : arguments.count == 3 && arguments[1] == "--days" ? Int(arguments[2]) : nil
            guard let days, (1...maxDays).contains(days) else { throw TeamFailure(lines: [usage], status: 64) }
            return UsageRun(days: days)
        }
        guard arguments.first == "record" else { throw TeamFailure(lines: [usage], status: 64) }
        var run = UsageRun(), index = 1
        while index < arguments.count {
            let option = arguments[index]
            index += 1
            if option == "--json" && !run.json {
                run.json = true
                continue
            }
            guard index < arguments.count, option == "--agent" && run.agent.isEmpty
                    || options[option].map({ run.fields[$0] == nil }) == true else {
                throw TeamFailure(lines: [usage], status: 64)
            }
            let value = arguments[index]
            index += 1
            if option == "--agent" { run.agent = value }
            else { run.fields[options[option]!] = value }
        }
        guard !run.agent.isEmpty else { throw TeamFailure(lines: [usage], status: 64) }
        return run
    }

    func body() throws -> [String: Any] {
        let missing = [("--run", "run"), ("--client", "harness"), ("--model", "model"), ("--started", "started_at"),
                       ("--ended", "ended_at")].filter { (fields[$0.1] ?? "").isEmpty }.map(\.0)
        guard missing.isEmpty else {
            throw TeamFailure(lines: ["coconuts usage record needs " + missing.joined(separator: ", ")
                                      + ". Run coconuts help usage."], status: 64)
        }
        var body: [String: Any] = [:]
        for (field, value) in fields {
            if field.hasSuffix("_tokens") {
                guard let number = Int(value), number >= 0 else {
                    throw TeamFailure(lines: ["coconuts usage: \(TeamTool.shellWord(value)) is not a token count. Give a "
                                              + "whole number, 0 or more."], status: 64)
                }
                body[field] = number
            } else if field == "cost_usd" {
                guard let number = Double(value), (0...1_000_000).contains(number) else {
                    throw TeamFailure(lines: ["Give --cost-usd a number from 0 to 1,000,000."], status: 64)
                }
                body[field] = number
            } else if field.hasSuffix("_at") {
                guard let number = Double(value), number.isFinite, number > 0 else {
                    throw TeamFailure(lines: ["coconuts usage: \(TeamTool.shellWord(value)) is not a time in Unix seconds."],
                                      status: 64)
                }
                body[field] = number
            } else {
                body[field] = value
            }
        }
        return body
    }
}

extension AgentTool {
    public func record(_ run: UsageRun) async -> TeamOutput {
        do {
            if let days = run.days {
                return TeamOutput(lines: [try Self.text(try await call("GET", "/v1/agents/usage?days=\(days)"))])
            }
            // The service finds the agent by name or ID.
            let data = try await call("POST", "/v1/agents/\(TeamTool(transport: transport).path(run.agent))/usage",
                                      try run.body())
            if run.json { return TeamOutput(lines: [try Self.text(data)]) }
            let answer = (try JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
            let name = TeamTool.shellWord(run.fields["run"] ?? "")
            let agent = answer["name"] as? String ?? run.agent
            return TeamOutput(lines: [answer["recorded"] as? Bool == true
                ? "Recorded the run \(name) of the agent \(agent)."
                : "The run \(name) is recorded already. Nothing changed."])
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts update, "
                                      + "then try again."], status: 1)
        }
    }
}

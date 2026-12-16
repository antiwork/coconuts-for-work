import Foundation

extension TeamTool {
    public enum GitHubCommand: String {
        case reviews
        case status = "reviews/status"
        case wake
    }

    public func github(_ command: GitHubCommand, company: String?, json: Bool) async -> TeamOutput {
        do {
            let room = try choose(company, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let route = "/v1/team/rooms/\(path(room.room))/github/\(command.rawValue)"
            let data = try await call(command == .wake ? "POST" : "GET", route)
            let lines: [String]
            switch command {
            case .reviews:
                struct Pull: Decodable { let number: Int, url: String, draft: Bool }
                struct Reviews: Decodable {
                    let account, repository: String
                    let requests: [Pull]
                }
                let answer = try JSONDecoder.team.decode(Reviews.self, from: data)
                let head = "GitHub account: \(answer.account)    Repository: \(answer.repository)"
                let pulls = answer.requests.map { "#\($0.number)\($0.draft ? " (draft)" : "")  \($0.url)" }
                lines = [head] + (pulls.isEmpty ? ["No open review requests."] : pulls)
            case .status:
                lines = try JSONDecoder.team.decode(GitHubStatus.self, from: data).lines
            case .wake:
                struct Wake: Decodable { let state: String }
                switch try JSONDecoder.team.decode(Wake.self, from: data).state {
                case "on": lines = ["The service received the signal. After a failed check, it waits for the next scheduled check."]
                case "held": lines = ["Automatic GitHub requests are paused. Run coconuts github reviews status."]
                default: lines = ["Automatic GitHub requests are off for this company."]
                }
            }
            return TeamOutput(lines: json ? [try AgentTool.text(data)] : lines)
        } catch let failure as TeamFailure where failure == .oldService {
            return TeamOutput(lines: ["This command requires a newer service. Run coconuts update."], status: 1)
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["Cannot read the GitHub response from Coconuts. Run coconuts update."], status: 1)
        }
    }
}

private struct GitHubStatus: Decodable {
    struct Check: Decodable { let okAt: Double? }
    struct Delivery: Decodable {
        let event, waitSeconds: Int
        let url, state: String
        let note: String?
        let published, costEstimated: Bool
        let runSeconds: Int?
        let costUsd: Double?
    }
    let state, file: String
    let account, repository: String?
    let kinds, attention: [String]
    let every: Int
    let check: Check
    let deliveries: [Delivery]

    var lines: [String] {
        func time(_ seconds: Int) -> String {
            seconds < 60 ? "\(seconds) s" : "\(seconds / 60) min \(seconds % 60) s"
        }
        var result: [String]
        switch state {
        case "off": result = ["Automatic GitHub requests off. Configuration: \(file)"]
        case "held": result = ["Automatic GitHub requests paused."]
        default:
            let names = kinds.map { $0 == "review" ? "reviews" : "issue assignments" }
            let last = check.okAt.map { time(max(0, Int(Date().timeIntervalSince1970 - $0))) + " ago" } ?? "none"
            result = ["Automatic \(names.joined(separator: " and ")) on. Repository: \(repository ?? "?"). GitHub account: \(account ?? "?").",
                      "Last successful check: \(last). Interval: \(time(every))."]
        }
        result += attention.map { "Attention: \($0)" }
        if deliveries.isEmpty && state != "off" { result.append("The service has not queued any GitHub requests.") }
        for item in deliveries {
            let price = item.costUsd.map { String(format: "%@$%.4f", item.costEstimated ? "about " : "", $0) } ?? "unknown"
            let proof = item.published ? ", result on GitHub" : ""
            let note = item.note.map { " (\($0))" } ?? ""
            result.append("\(item.url)  event \(item.event)  \(item.state)\(proof)\(note)  wait \(time(item.waitSeconds))  "
                          + "run \(item.runSeconds.map(time) ?? "-")  cost \(price)")
        }
        return result
    }
}

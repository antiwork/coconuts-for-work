import Foundation

/// `coconuts github reviews status`: whether the agent of a company reviews the pull requests that ask the GitHub
/// account of this Mac for a review, the last check of GitHub, and the newest requests with their state, wait, run time
/// and cost (backend/coconut/github_review_turns.py): `GET /v1/team/rooms/<space>/github/reviews/status` on the main
/// listener, with the token of the bridge file. It reads nothing of GitHub and changes nothing.
extension TeamTool {
    public func githubReviewStatus(company: String?, json: Bool) async -> TeamOutput {
        struct Answer: Decodable {
            var state: String
            var reason: String?
            var file: String
            var repository: String?
            var account: String?
            var kinds: [String]?
            var every: Int
            var check: Check
            var deliveries: [Delivery]
            var attention: [String]

            struct Check: Decodable {
                var at: Double?
                var okAt: Double?
            }

            struct Delivery: Decodable {
                var event: Int
                var kind: String?
                var url: String
                var state: String
                var note: String?
                var published: Bool
                var waitSeconds: Int
                var runSeconds: Int?
                var costUsd: Double?
                var costEstimated: Bool
            }
        }
        func time(_ seconds: Int) -> String {
            seconds < 60 ? "\(seconds) s" : seconds < 3600 ? "\(seconds / 60) min" : "\(seconds / 3600) h \(seconds % 3600 / 60) min"
        }
        do {
            let room = try choose(company, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let data: Data
            do {
                data = try await call("GET", "/v1/team/rooms/\(path(room.room))/github/reviews/status")
            } catch let failure as TeamFailure where failure == .oldService {
                throw TeamFailure("This Coconuts service does not run review requests yet. Run coconuts update, then try again.")
            }
            let answer = try JSONDecoder.team.decode(Answer.self, from: data)
            if json { return TeamOutput(lines: [try AgentTool.text(data)]) }
            var lines: [String]
            switch answer.state {
            case "off":
                lines = ["Automatic GitHub requests off. Configuration: \(answer.file)"]
            case "held":
                lines = ["Automatic GitHub requests paused."]
            default:
                let kinds = (answer.kinds ?? ["review"]).map { $0 == "review" ? "reviews" : "issue assignments" }
                lines = ["Automatic \(kinds.joined(separator: " and ")) on. Repository: \(answer.repository ?? "?"). GitHub account: \(answer.account ?? "?")."]
                let now = Date().timeIntervalSince1970
                lines.append(answer.check.okAt.map { "Last successful check: \(time(max(0, Int(now - $0)))) ago. Interval: \(time(answer.every))." }
                    ?? "No successful check yet. Interval: \(time(answer.every)).")
            }
            lines += answer.attention.map { "Attention: \($0)" }
            lines += answer.deliveries.map { one in
                // A cost that the usage record does not have is unknown, never zero.
                let cost = one.costUsd.map { String(format: "%@$%.4f", one.costEstimated ? "about " : "", $0) } ?? "unknown"
                let state = one.state + (one.published ? (one.kind == "assignment" ? ", result on GitHub" : ", review on GitHub") : "") + (one.note.map { " (\($0))" } ?? "")
                return "\(one.url)  event \(one.event)  \(state)  wait \(time(one.waitSeconds))  "
                    + "run \(one.runSeconds.map(time) ?? "-")  cost \(cost)"
            }
            if answer.deliveries.isEmpty && answer.state != "off" { lines.append("The service has not queued any GitHub requests.") }
            return TeamOutput(lines: lines)
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this command cannot read. Run coconuts update, then try again."],
                              status: 1)
        }
    }
}

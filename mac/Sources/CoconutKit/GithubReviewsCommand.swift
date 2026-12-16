import Foundation

extension TeamTool {
    public func githubReviews(company: String?, json: Bool) async -> TeamOutput {
        struct Answer: Decodable {
            var repository: String
            var account: String
            var requests: [Request]

            struct Request: Decodable {
                var number: Int
                var url: String
                var draft: Bool
            }
        }
        do {
            let room = try choose(company, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let data: Data
            do {
                data = try await call("GET", "/v1/team/rooms/\(path(room.room))/github/reviews")
            } catch let failure as TeamFailure where failure == .oldService {
                throw TeamFailure("This service does not support GitHub reviews yet. Run coconuts update, then try again.")
            }
            // The answer is read whole in each form, so an answer that lacks a part is an error and never an empty list.
            let answer = try JSONDecoder.team.decode(Answer.self, from: data)
            if json { return TeamOutput(lines: [try AgentTool.text(data)]) }
            let head = "GitHub account: \(answer.account)    Repository: \(answer.repository)"
            if answer.requests.isEmpty { return TeamOutput(lines: [head, "No open review requests."]) }
            return TeamOutput(lines: [head] + answer.requests.map { "#\($0.number)\($0.draft ? " (draft)" : "")  \($0.url)" })
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts "
                                      + "update, then try again."], status: 1)
        }
    }
}

import Foundation

/// `coconuts github wake`: a hint to the service of this Mac to check GitHub soon for the requests of
/// docs/github-assignments.md: `POST /v1/team/rooms/<company>/github/wake` on the main listener, with the token of the
/// bridge file. The command takes no payload, reads no input and sends no body, so nothing of a webhook reaches the
/// service or an agent: the receiver that runs it has verified the signature of GitHub first.
extension TeamTool {
    public func githubWake(company: String?, json: Bool) async -> TeamOutput {
        struct Answer: Decodable {
            var state: String
            var woken: Bool
        }
        do {
            let room = try choose(company, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let data: Data
            do {
                data = try await call("POST", "/v1/team/rooms/\(path(room.room))/github/wake")
            } catch let failure as TeamFailure where failure == .oldService {
                throw TeamFailure("This Coconuts service takes no hint yet. Run coconuts update, then try again.")
            }
            let answer = try JSONDecoder.team.decode(Answer.self, from: data)
            if json { return TeamOutput(lines: [try AgentTool.text(data)]) }
            switch answer.state {
            case "on": return TeamOutput(lines: ["The service checks GitHub soon. A hint only brings the next check forward."])
            case "held": return TeamOutput(lines: ["Nothing changed: automatic GitHub requests are paused. Run coconuts github reviews status."])
            default: return TeamOutput(lines: ["Nothing changed: automatic GitHub requests are off for this company."])
            }
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this command cannot read. Run coconuts update, then try again."],
                              status: 1)
        }
    }
}

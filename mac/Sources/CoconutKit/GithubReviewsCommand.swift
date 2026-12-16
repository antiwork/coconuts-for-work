import Foundation

/// `coconuts github reviews`: the open pull requests in the repository of a company that still name the GitHub account
/// of this Mac itself as a requested reviewer. The service reads GitHub (backend/coconut/github_reviews.py):
/// `GET /v1/team/rooms/<space>/github/reviews` on the main listener, with the token of the bridge file. Nothing changes.
public struct GithubReviewsCommand: Equatable, Sendable {
    public let space: String?
    public let json: Bool

    public static let usage = TeamFailure(lines: ["This is not a form of coconuts github reviews. Run coconuts help github."],
                                          status: 64)

    /// Read the arguments after `github reviews`: `--company <name or ID>` (earlier `--space` and `--team`) and `--json`.
    public static func parse(_ arguments: [String]) throws -> GithubReviewsCommand {
        var space: String?, json = false, index = 0
        while index < arguments.count {
            let argument = arguments[index]
            index += 1
            if argument == "--json" && !json {
                json = true
            } else if CompanyOption.names.contains(argument) && space == nil && index < arguments.count && !arguments[index].isEmpty {
                space = arguments[index]
                index += 1
            } else {
                throw usage
            }
        }
        return GithubReviewsCommand(space: space, json: json)
    }
}

extension TeamTool {
    public func githubReviews(_ command: GithubReviewsCommand) async -> TeamOutput {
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
            let room = try choose(command.space, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let data: Data
            do {
                data = try await call("GET", "/v1/team/rooms/\(path(room.room))/github/reviews")
            } catch let failure as TeamFailure where failure == .oldService {
                throw TeamFailure("This Coconuts service does not read the review requests yet. Run coconuts update, then try again.")
            }
            // The answer is read whole in each form, so an answer that lacks a part is an error and never an empty list.
            let answer = try JSONDecoder.team.decode(Answer.self, from: data)
            if command.json { return TeamOutput(lines: [try AgentTool.text(data)]) }
            let head = "GitHub account: \(answer.account). Repository: \(answer.repository)."
            if answer.requests.isEmpty { return TeamOutput(lines: [head, "No open pull request asks this account for a review."]) }
            return TeamOutput(lines: [head] + answer.requests.map { "#\($0.number)\($0.draft ? " (draft)" : "")  \($0.url)" })
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts "
                                      + "update, then try again."], status: 1)
        }
    }
}

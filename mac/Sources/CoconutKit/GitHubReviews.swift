import Foundation

public struct GitHubReviews: Encodable {
    struct Request: Encodable {
        let repository, title, kind, age, requestedAt: String
        let askedBy: String?
        let number: Int
        let draft: Bool
    }
    let account: String
    let requests: [Request]

    public var lines: [String] {
        ["Waiting on @\(account) · \(requests.count)"] + requests.map { item in
            let who = item.askedBy.map { "@\($0)" } ?? "unknown"
            let title = item.title.components(separatedBy: .controlCharacters).joined(separator: " ")
            return "\(item.age)  \(item.kind)\(item.draft ? " (draft)" : "")  \(item.repository)#\(item.number)  \(title)  · \(who)"
        }
    }
}

private struct Page: Decodable {
    struct Login: Decodable { let login: String }
    struct Repository: Decodable { let nameWithOwner: String }
    struct Target: Decodable { let login: String? }
    struct Event: Decodable {
        let actor: Login?
        let target: Target?
        let createdAt: String
    }
    struct Events: Decodable { let nodes: [Event] }
    struct Item: Decodable {
        let repository: Repository
        let number: Int
        let title: String
        let isDraft: Bool?
        let events: Events
    }
    struct Search: Decodable { let issueCount: Int, nodes: [Item] }
    struct Result: Decodable { let viewer: Login, search: Search }
    let data: Result
}

extension GitHubFacts {
    public func reviews(environment: [String: String]) throws -> GitHubReviews {
        guard let gh, let login else { throw TeamFailure("Check the agent’s sign-in with coconuts github status.") }
        let query = """
            query($q: String!, $endCursor: String) {
              viewer { login }
              search(type: ISSUE, query: $q, first: 50, after: $endCursor) {
                issueCount pageInfo { hasNextPage endCursor }
                nodes {
                  ... on PullRequest {
                    repository { nameWithOwner } number title isDraft
                    events: timelineItems(last: 100, itemTypes: [REVIEW_REQUESTED_EVENT]) {
                      nodes { ... on ReviewRequestedEvent { createdAt actor { login } target: requestedReviewer { ... on User { login } } } }
                    }
                  }
                  ... on Issue {
                    repository { nameWithOwner } number title
                    events: timelineItems(last: 100, itemTypes: [ASSIGNED_EVENT]) {
                      nodes { ... on AssignedEvent { createdAt actor { login } target: assignee { ... on User { login } } } }
                    }
                  }
                }
              }
            }
            """
        let failed = TeamFailure("Could not read all requests for @\(login). Check GitHub access and try again.")
        var requests: [GitHubReviews.Request] = []
        let clock = ISO8601DateFormatter(), now = Date()
        for (kind, search) in [("Review", "is:open is:pr user-review-requested:@me"), ("Issue", "is:open is:issue assignee:@me")] {
            let arguments = ["graphql", "--paginate", "--slurp", "-f", "query=\(query)", "-f", "q=\(search)"]
            guard let data = Self.api(URL(fileURLWithPath: gh), arguments, environment: environment, timeout: 45),
                  let pages = try? JSONDecoder().decode([Page].self, from: data),
                  let count = pages.first?.data.search.issueCount,
                  pages.allSatisfy({ $0.data.viewer.login == login && $0.data.search.issueCount == count }) else { throw failed }
            var seen = Set<String>()
            for item in pages.flatMap({ $0.data.search.nodes }) {
                let repository = item.repository.nameWithOwner
                guard seen.insert("\(repository)#\(item.number)").inserted,
                      let event = item.events.nodes.last(where: { $0.target?.login == login }),
                      let start = clock.date(from: event.createdAt) else { throw failed }
                let minutes = max(0, Int(now.timeIntervalSince(start)) / 60)
                let age = minutes < 60 ? "\(minutes)m" : minutes < 1440 ? "\(minutes / 60)h" : "\(minutes / 1440)d"
                requests.append(.init(repository: repository, title: item.title, kind: kind, age: age,
                                      requestedAt: event.createdAt, askedBy: event.actor?.login,
                                      number: item.number, draft: item.isDraft ?? false))
            }
            guard seen.count == count else { throw failed }
        }
        return GitHubReviews(account: login, requests: requests.sorted { $0.requestedAt < $1.requestedAt })
    }
}

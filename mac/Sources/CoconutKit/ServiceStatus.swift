import Foundation

/// What `coconuts status` shows of the service: `GET /v1/team/status` (backend/coconut/service.py, team_status) and
/// the names of the bots of `GET /v1/team/bots`.
public struct TeamServiceStatus: Codable, Equatable, Sendable {
    public var version: String?
    /// False when this Mac has no team helper, so it cannot join or sync a team.
    public var helper: Bool
    public var waiting: Bool?
    public var scheduled: Bool?
    public var answering: Bool?
    public var rooms: [Room]
    /// The names of the bots that this Mac declared.
    public var botNames: [String] = []

    enum CodingKeys: String, CodingKey {
        case version, helper, rooms, waiting, scheduled, answering
    }

    public struct Room: Codable, Equatable, Sendable {
        public var room: String
        public var name: String
        public var state: String
        public var members: Int
        public var bots: Int
        public var syncedAt: String?
        public var error: String?
        public var socket: Bool

        /// One line for a person: "Example Space (active): 3 members, 2 agents, connected". The socket is a word of
        /// the code, so the line says whether the space is connected.
        public var line: String {
            "\(name) (\(state)): \(Self.count(members, "member")), \(Self.count(bots, "agent")), "
                + (socket ? "connected" : "not connected")
        }

        static func count(_ number: Int, _ noun: String) -> String { "\(number) \(noun)\(number == 1 ? "" : "s")" }
    }

    struct Bots: Decodable {
        struct Bot: Decodable {
            var id: String?
            var name: String
            var home: String?
        }
        var bots: [Bot]
    }

    /// Ask the service with the token of the bridge file, as `coconuts company` does.
    public static func fetch(transport: TeamTransport) async throws -> TeamServiceStatus {
        let tool = TeamTool(transport: transport)
        var status = try JSONDecoder.team.decode(TeamServiceStatus.self, from: try await tool.call("GET", "/v1/team/status"))
        let bots = try JSONDecoder.team.decode(Bots.self, from: try await tool.call("GET", "/v1/team/bots")).bots
        status.botNames = bots.map(\.name)
        return status
    }

    /// The read of `coconuts status`: the short timeout of a read, so a service that takes a connection but does not
    /// answer cannot hold the other lines of the status.
    public static func read(install: Install) async -> Result<TeamServiceStatus, TeamFailure> {
        do {
            return .success(try await fetch(transport: BridgeTransport(install: install,
                                                                       timeout: BridgeTransport.readTimeout)))
        } catch let failure as TeamFailure {
            return .failure(failure)
        } catch {
            return .failure(.noAnswer)
        }
    }
}

/// `coconuts status --json`: the install, the service, the relay sidecar of the phones, and the spaces.
public struct StatusReport: Encodable, Equatable {
    public var install: String
    public var service: Status.Service
    public var relay: String
    public var helper: Bool?
    public var waiting: Bool?
    public var scheduled: Bool?
    public var warning: String?
    public var registered: [String]
    public var answering: Bool
    public var bots: [String]?
    public var teams: [TeamServiceStatus.Room]?
    /// Why the service gave no spaces. The fields `teams`, `team_chats` and `team_error` keep their names: an agent
    /// can read them, and a rename would break it.
    public var teamError: String?

    public init(status: Status, team: Result<TeamServiceStatus, TeamFailure>, registered: [String], answering: @autoclosure () -> Bool) {
        self.registered = registered
        install = status.install
        service = status.service
        relay = status.relay
        switch team {
        case .success(let answer):
            waiting = answer.waiting
            scheduled = answer.scheduled
            self.answering = answer.answering ?? answering()
            if (scheduled == true || waiting == true) && !self.answering {
                let reason = waiting == true ? "An AI refresh is overdue." : "A widget needs scheduled AI refreshes."
                warning = reason + " Run coconuts agent on. Each refresh can cost money."
            }
            helper = answer.helper
            bots = answer.botNames
            teams = answer.rooms
        case .failure(let failure):
            self.answering = answering()
            teamError = failure.lines.joined(separator: " ")
        }
    }

    public func json() throws -> String {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(self), as: UTF8.self)
    }
}

extension StatusText {
    public static let missingHelper = "Coconuts cannot join a company: a part of the coconuts command is missing. Run coconuts update."
    public static let noBots = "Agents: none. To add one, run: coconuts agent new <name>"
    public static let noSpaces = "Companies: none. To join one, pipe an invite link to: coconuts company join"
    public static let noAnswer = "Companies: unknown, because the service does not answer."

    /// The plain text of `coconuts status`, for a person or an agent in a terminal: the update lines, the service, the
    /// relay, the agents and each space. A line that needs an action says what to run.
    public static func lines(version: String, preferences: UpdatePreferences, status: Status,
                             team: Result<TeamServiceStatus, TeamFailure>) -> [String] {
        var lines = updateLines(version: version, preferences: preferences)
        lines += serviceLines(status)
        switch team {
        case .success(let answer):
            if !answer.helper {
                lines.append(missingHelper)
            }
            lines.append(answer.botNames.isEmpty ? noBots : "Agents: \(answer.botNames.joined(separator: ", "))")
            if answer.rooms.isEmpty {
                lines.append(noSpaces)
            }
            for room in answer.rooms {
                lines.append("Company: \(room.line)")
                if let error = room.error {
                    lines.append("Sync error: \(error)")
                }
            }
        case .failure:
            lines.append(noAnswer)
        }
        return lines
    }
}

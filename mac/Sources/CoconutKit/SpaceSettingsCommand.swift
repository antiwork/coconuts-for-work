import Foundation

public enum SpaceSettingsCommand: Equatable, Sendable {
    case show(space: String?, json: Bool)
    case set(features: [String: Bool], text: [String: String], space: String?, json: Bool)
    case reset(space: String?, json: Bool)

    public static let usage = TeamFailure(lines: ["This is not a form of coconuts company settings. Run coconuts help company."],
                                          status: 64)

    /// Read the arguments after `company settings`. `--space` and `--team` are the earlier names of `--company`.
    public static func parse(_ arguments: [String]) throws -> SpaceSettingsCommand {
        var positional: [String] = [], space: String?, json = false, index = 0
        while index < arguments.count {
            let argument = arguments[index]
            index += 1
            if argument == "--" {
                positional.append(contentsOf: arguments[index...])
                break
            }
            if argument == "--json" && !json {
                json = true
            } else if CompanyOption.names.contains(argument) && space == nil && index < arguments.count && !arguments[index].isEmpty {
                space = arguments[index]
                index += 1
            } else if argument.hasPrefix("--") {
                throw usage
            } else {
                positional.append(argument)
            }
        }
        guard let verb = positional.first else { return .show(space: space, json: json) }
        let values = Array(positional.dropFirst())
        if verb == "reset" && values.isEmpty { return .reset(space: space, json: json) }
        guard verb == "set", !values.isEmpty, values.count % 2 == 0 else { throw usage }
        var features: [String: Bool] = [:], text: [String: String] = [:]
        for pair in stride(from: 0, to: values.count, by: 2) {
            let key = values[pair], value = values[pair + 1]
            if key == "vision" || key == "values" {
                guard text[key] == nil else { throw usage }
                text[key] = value
                continue
            }
            let setting = key.split(separator: ".", omittingEmptySubsequences: false)
            guard setting.count == 2, setting[0] == "feature", !setting[1].isEmpty,
                  ["on", "off"].contains(value) else { throw usage }
            features[String(setting[1])] = value == "on"
        }
        return .set(features: features, text: text, space: space, json: json)
    }
}

extension TeamTool {
    public func spaceSettings(_ command: SpaceSettingsCommand) async -> TeamOutput {
        do {
            let space: String?, json: Bool
            switch command {
            case .show(let chosen, let asJSON), .reset(let chosen, let asJSON), .set(_, _, let chosen, let asJSON):
                (space, json) = (chosen, asJSON)
            }
            let room = try choose(space, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let route = "/v1/team/rooms/\(path(room.room))/settings"
            let data: Data
            do {
                switch command {
                case .show: data = try await call("GET", route)
                case .reset: data = try await call("DELETE", route)
                case .set(let features, let text, _, _):
                    var fields: [String: Any] = text
                    if !features.isEmpty { fields["features"] = features }
                    data = try await call("PUT", route, fields)
                }
            } catch let failure as TeamFailure where failure == .oldService {
                throw TeamFailure("The Coconuts service on this Mac has no settings of a company. Run coconuts update, "
                                  + "then try again.")
            }
            if json { return TeamOutput(lines: [try AgentTool.text(data)]) }
            let answer = try Self.object(data)
            guard let settings = answer["settings"] as? [String: Any] else { throw InvalidAnswer() }
            var lines = Self.settingsLines(settings, space: room.name)
            if let error = answer["error"] as? String { lines.append(error) }
            return TeamOutput(lines: lines)
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts "
                                      + "update, then try again."], status: 1)
        }
    }

    static func settingsLines(_ settings: [String: Any], space: String) -> [String] {
        var lines = ["Company: \(space)"]
        if let vision = settings["vision"] as? String { lines.append("Vision: \(vision)") }
        if let values = settings["values"] as? String { lines.append("Values: \(values)") }
        let features = settings["features"] as? [String: Any] ?? [:]
        return lines + features.keys.sorted().map {
            "Feature \($0): \(features[$0] as? Bool ?? true ? "on" : "off")"
        }
    }
}

extension TeamTool {
    /// An answer of the service that is no object.
    struct InvalidAnswer: Error {}

    static func object(_ data: Data) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw InvalidAnswer() }
        return object
    }
}

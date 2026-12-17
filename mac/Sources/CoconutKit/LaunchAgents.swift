import Foundation

/// Write, load, unload and read the LaunchAgents of Coconuts (Agents.swift) in ~/Library/LaunchAgents.
///
/// Each agent runs the `coconut` file in Contents/Helpers of the folder of the command, which `coconuts update` replaces
/// in place, so the path in a plist stays right after an update.
public struct LaunchAgents {
    /// The update check runs at load and then every hour, as the app did before.
    public static let updateInterval = 3600

    public let folder: URL
    public let tool: URL
    public let logs: URL
    public var client: URL?
    let launchctl: ([String]) -> Int32

    public init(tool: URL, logs: URL, home: URL = Install.homeFolder(),
                launchctl: @escaping ([String]) -> Int32 = LaunchAgents.runLaunchctl) {
        self.folder = home.appendingPathComponent("Library/LaunchAgents", isDirectory: true)
        self.tool = tool
        self.logs = logs
        self.launchctl = launchctl
    }

    public func plist(_ agent: Agent) -> URL { folder.appendingPathComponent(agent.plistName) }

    /// The content of the plist of an agent. The service writes its own logs (`run` in main.swift); the update check
    /// writes to `update.log` of the data folder.
    public func contents(_ agent: Agent) -> [String: Any] {
        var value: [String: Any] = [
            "Label": agent.rawValue,
            "ProgramArguments": [tool.path] + agent.arguments,
            "RunAtLoad": true,
        ]
        switch agent {
        case .service:
            value["KeepAlive"] = true
            value["ThrottleInterval"] = 5
            value["ProcessType"] = "Interactive"
        case .answer:
            if let client {
                value["ProgramArguments"] = [tool.path] + agent.arguments + [client.path]
                let path = [tool.deletingLastPathComponent().path, client.deletingLastPathComponent().path,
                            LoginEnvironment.fallbackPath].joined(separator: ":")
                value["EnvironmentVariables"] = ["PATH": path]
            }
            value["KeepAlive"] = true
            value["ThrottleInterval"] = 30
            value["ProcessType"] = "Background"
            value["StandardErrorPath"] = logs.appendingPathComponent("answer.log").path
        case .update:
            value["StartInterval"] = Self.updateInterval
            value["ProcessType"] = "Background"
            value["StandardOutPath"] = logs.appendingPathComponent("update.log").path
            value["StandardErrorPath"] = logs.appendingPathComponent("update.log").path
        }
        return value
    }

    /// True when the plist on disk is the one that `write` would write now.
    public func isCurrent(_ agent: Agent) -> Bool {
        guard let data = try? Data(contentsOf: plist(agent)),
              let disk = try? PropertyListSerialization.propertyList(from: data, format: nil) as? NSDictionary else {
            return false
        }
        return disk == contents(agent) as NSDictionary
    }

    /// Write and load each agent. An agent that runs with the current plist stays as it is, so a second install does not
    /// stop the service. Return a message for the last agent that failed, or nil.
    public func install(_ agents: [Agent] = [.service, .update]) -> String? {
        // A build of the example company never adds a LaunchAgent to a Mac.
        if Company.current.isExample { return Company.exampleRefusal }
        var failure: String?
        for agent in agents {
            if agent == .answer && client == nil { return "Choose Claude Code or Codex with coconuts agent on." }
            if isCurrent(agent) && isLoaded(agent) { continue }
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try FileManager.default.createDirectory(at: logs, withIntermediateDirectories: true,
                                                        attributes: [.posixPermissions: 0o700])
                let data = try PropertyListSerialization.data(fromPropertyList: contents(agent), format: .xml, options: 0)
                try data.write(to: plist(agent), options: .atomic)
            } catch {
                failure = "Coconuts could not write \(plist(agent).path): \(error.localizedDescription)"
                continue
            }
            // A loaded agent with an older plist goes out first: bootstrap refuses a label that launchd has.
            if isLoaded(agent) { _ = launchctl(["bootout", "gui/\(getuid())/\(agent.rawValue)"]) }
            if launchctl(["bootstrap", "gui/\(getuid())", plist(agent).path]) != 0 && !isLoaded(agent) {
                let command = agent == .answer ? "agent on" : "install"
                failure = "launchctl could not load \(agent.rawValue). Run coconuts \(command) again."
            }
        }
        return failure
    }

    /// Unload and remove each agent. Return a message for the last agent that failed, or nil.
    public func uninstall(_ agents: [Agent] = Agent.allCases) -> String? {
        var failure: String?
        for agent in agents {
            if isLoaded(agent), launchctl(["bootout", "gui/\(getuid())/\(agent.rawValue)"]) != 0, isLoaded(agent) {
                failure = "launchctl could not stop \(agent.rawValue)."
                continue
            }
            do {
                if FileManager.default.fileExists(atPath: plist(agent).path) {
                    try FileManager.default.removeItem(at: plist(agent))
                }
            } catch {
                failure = "Coconuts could not remove \(plist(agent).path): \(error.localizedDescription)"
            }
        }
        return failure
    }

    /// True when launchd has the agent in the session of this user.
    public func isLoaded(_ agent: Agent) -> Bool {
        launchctl(["print", "gui/\(getuid())/\(agent.rawValue)"]) == 0
    }

    /// Run launchctl without output, and return its exit status.
    public static func runLaunchctl(_ arguments: [String]) -> Int32 {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        process.arguments = arguments
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            return -1
        }
        process.waitUntilExit()
        return process.terminationStatus
    }
}

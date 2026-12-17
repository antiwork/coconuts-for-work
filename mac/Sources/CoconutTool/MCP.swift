import CoconutKit
import Foundation

enum MCPClient: String, CaseIterable {
    case claude, codex

    var name: String { self == .claude ? "Claude Code" : "Codex" }
    var scope: [String] { self == .claude ? ["--scope", "user"] : [] }

    func program(in environment: [String: String]) -> URL? {
        let folders = (environment["PATH"] ?? "").split(separator: ":").filter { $0.hasPrefix("/") }
        let paths = folders.map { URL(fileURLWithPath: String($0)) } + [Install.homeFolder().appendingPathComponent(".local/bin")]
        return paths.map { $0.appendingPathComponent(rawValue) }.first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    func run(_ arguments: [String]) -> String? {
        let environment = commandEnvironment(loginPath: nil)
        guard let program = program(in: environment) else { return nil }
        let task = Process(), pipe = Pipe()
        task.executableURL = program
        task.arguments = ["mcp"] + arguments
        task.currentDirectoryURL = Install.homeFolder()
        task.standardInput = FileHandle.nullDevice
        task.standardOutput = pipe
        task.standardError = FileHandle.nullDevice
        let end = DispatchSemaphore(value: 0)
        task.terminationHandler = { _ in end.signal() }
        guard (try? task.run()) != nil else { return nil }
        if end.wait(timeout: .now() + 15) == .timedOut {
            task.terminate()
            return nil
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        return task.terminationStatus == 0 ? String(decoding: data, as: UTF8.self) : nil
    }

    enum Registration {
        case missing, other, registered, absent
    }

    var registration: Registration {
        guard program(in: commandEnvironment(loginPath: nil)) != nil else { return .missing }
        guard let config = run(["get", "coconuts"]) else { return .absent }
        let lines = config.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
        guard lines.contains("command: coconuts"), lines.contains("args: mcp"),
              self != .claude || lines.contains(where: { $0.hasPrefix("scope: user") }) else { return .other }
        return .registered
    }

    static func configure(install: Bool) -> Bool {
        var ok = true
        for client in allCases {
            let action = install ? ["add"] + client.scope + ["coconuts", "--", "coconuts", "mcp"]
                                 : ["remove"] + client.scope + ["coconuts"]
            let result: String
            switch client.registration {
            case .missing: result = "not found"
            case .other:
                result = "another server is named coconuts. Check \(client.rawValue) mcp get coconuts."
                ok = false
            case .registered where install: result = "already connected"
            case .absent where !install: result = "not registered"
            default:
                if client.run(action) != nil {
                    result = install ? "connected" : "removed"
                } else {
                    result = "could not \(install ? "connect" : "remove"). Run \(client.rawValue) mcp \(action.joined(separator: " "))."
                    ok = false
                }
            }
            print("\(client.name): \(result)")
        }
        return ok
    }
}

func mcp(wait: Bool) -> Launch {
    guard install.isInstalled() else { fail("Coconuts is not installed in \(install.root.path).") }
    let status = readSetup(account: false, loginPath: nil)
    guard let python = status.python else { fail(noPython) }
    guard let home = status.agentFolder else { fail(status.unread ?? "No agent found. Run coconuts setup company.") }
    return .mcp(install: install, python: python, home: home, wait: wait, environment: commandEnvironment(loginPath: nil))
}

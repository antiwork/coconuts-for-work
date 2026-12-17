import Foundation

/// The LaunchAgents of Coconuts on a Mac. `coconuts install` writes them to ~/Library/LaunchAgents and loads them, and
/// `coconuts uninstall` removes them (LaunchAgents.swift).
///
/// - `service` runs `coconuts service` at login, and again after each exit.
/// - `update` runs `coconuts update --automatic` at login and every hour. It installs a newer release of the command
///   while automatic updates are on (`coconuts settings automatic-updates`).
public enum Agent: CaseIterable, Sendable {
    case service
    case update
    case answer

    /// The launchd label: `<mac.label_prefix>.service` or `.update` of the company of this command (Company.swift).
    public var rawValue: String {
        switch self {
        case .service: return "\(Company.current.labelPrefix).service"
        case .update: return "\(Company.current.labelPrefix).update"
        case .answer: return "\(Company.current.labelPrefix).answer"
        }
    }

    public var plistName: String { "\(rawValue).plist" }

    /// The words after the path of the command.
    public var arguments: [String] {
        switch self {
        case .service: return ["service"]
        case .update: return ["update", "--automatic"]
        case .answer: return ["answer"]
        }
    }
}

/// The LaunchAgents that `scripts/host.py install-service` and `scripts/tunnel.py install` write. While one of them
/// exists, it runs Coconuts, and `coconuts install` loads no agent of its own: two copies of the service would share
/// one database.
public enum LegacyAgents {
    public static var labels: [String] { ["local.coconut.agent", "\(Company.current.labelPrefix).tunnel"] }

    public static func present(home: URL = FileManager.default.homeDirectoryForCurrentUser,
                               fileManager: FileManager = .default) -> [String] {
        labels.filter { label in
            let path = home.appendingPathComponent("Library/LaunchAgents/\(label).plist").path
            return fileManager.fileExists(atPath: path)
        }
    }
}

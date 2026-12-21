import Foundation

/// A preferences domain. The `coconuts` command keeps its update settings under the id of its bundle (Company.swift).
public protocol PreferenceStore: AnyObject {
    func value(forKey key: String) -> Any?
    func set(_ value: Any?, forKey key: String)
}

/// The preferences of the command, read fresh from disk each time, because another process can change them.
public final class AppPreferences: PreferenceStore {
    public let domain: String

    public init(domain: String = Install.preferencesDomain) {
        self.domain = domain
    }

    public func value(forKey key: String) -> Any? {
        CFPreferencesAppSynchronize(domain as CFString)
        return CFPreferencesCopyAppValue(key as CFString, domain as CFString)
    }

    public func set(_ value: Any?, forKey key: String) {
        CFPreferencesSetAppValue(key as CFString, value as CFPropertyList?, domain as CFString)
        CFPreferencesAppSynchronize(domain as CFString)
    }
}

/// The result of the last update check, for `coconuts status` and `coconuts update`.
public struct UpdateResult: Equatable {
    public enum Outcome: String {
        /// The feed has no newer build.
        case upToDate = "up_to_date"
        /// The new command is in place, and the update agent installs its source after the running agent work.
        case installing
        /// The new command runs, and the service has its source.
        case installed
        case failed
    }

    public var time: Date
    public var outcome: Outcome
    public var version: String?
    public var message: String?

    public init(time: Date, outcome: Outcome, version: String? = nil, message: String? = nil) {
        self.time = time
        self.outcome = outcome
        self.version = version
        self.message = message
    }

    init?(_ value: Any?) {
        guard let value = value as? [String: Any], let time = value["time"] as? Double,
              let outcome = (value["outcome"] as? String).flatMap(Outcome.init(rawValue:)) else { return nil }
        self.init(time: Date(timeIntervalSince1970: time), outcome: outcome, version: value["version"] as? String,
                  message: value["message"] as? String)
    }

    var dictionary: [String: Any] {
        var value: [String: Any] = ["time": time.timeIntervalSince1970, "outcome": outcome.rawValue]
        value["version"] = version
        value["message"] = message
        return value
    }
}

/// The update settings and state that an agent reads and changes with the `coconut` tool, and Settings shows.
public struct UpdatePreferences {
    /// The keys keep the names that the app used before, so a Mac keeps its settings when the command replaces the app.
    public static let automaticChecksKey = "SUEnableAutomaticChecks"
    public static let automaticInstallKey = "SUAutomaticallyUpdate"
    public static let lastCheckKey = "SULastCheckTime"
    static let requestKey = "updateRequestedAt"
    static let resultKey = "lastUpdateResult"
    static let pendingInstallKey = "pendingInstall"

    public let store: PreferenceStore

    public init(store: PreferenceStore = AppPreferences()) {
        self.store = store
    }

    /// "Automatic updates": the update agent checks every hour and installs without a question. On by default.
    public var automaticUpdates: Bool {
        (store.value(forKey: Self.automaticChecksKey) as? Bool ?? true)
            && (store.value(forKey: Self.automaticInstallKey) as? Bool ?? true)
    }

    public func setAutomaticUpdates(_ value: Bool) {
        store.set(value, forKey: Self.automaticChecksKey)
        store.set(value, forKey: Self.automaticInstallKey)
    }

    public var lastCheck: Date? {
        store.value(forKey: Self.lastCheckKey) as? Date
    }

    public func recordCheck(at time: Date = Date()) {
        store.set(time, forKey: Self.lastCheckKey)
    }

    public var lastResult: UpdateResult? {
        UpdateResult(store.value(forKey: Self.resultKey))
    }

    /// Save a result. An "installing" result also starts a pending install, which only "installed" or a failure ends:
    /// a later check that finds no newer build must not hide that the service still waits for its new source.
    public func record(_ result: UpdateResult) {
        store.set(result.dictionary, forKey: Self.resultKey)
        switch result.outcome {
        case .installing: store.set(result.version ?? "", forKey: Self.pendingInstallKey)
        case .installed, .failed: store.set(nil, forKey: Self.pendingInstallKey)
        case .upToDate: break
        }
    }

    /// The version of a command update whose service update did not finish yet.
    public var pendingInstall: String? {
        store.value(forKey: Self.pendingInstallKey) as? String
    }
}

/// The plain text of `coconuts status`, for a person or an agent (StatusText.lines).
public enum StatusText {
    private static let start = "error.log.start"

    // launchd reuses the log. The server removes this offset as soon as it starts successfully.
    public static func beginServiceStart(_ install: Install) {
        guard install.isInstalled() else { return }
        try? FileManager.default.createDirectory(at: install.logs, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        let log = install.logs.appendingPathComponent("error.log")
        let size = (try? log.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        try? Data(String(size).utf8).write(to: install.logs.appendingPathComponent(start), options: .atomic)
    }

    static func lastError(install: String) -> String? {
        let logs = Install(root: URL(fileURLWithPath: install)).logs
        guard let saved = try? String(contentsOf: logs.appendingPathComponent(start), encoding: .utf8),
              let offset = UInt64(saved) else { return nil }
        let log = logs.appendingPathComponent("error.log")
        let fd = open(log.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        guard let end = try? file.seekToEnd() else { return nil }
        let first = offset <= end ? offset : 0

        // Keep the first startup message and the final error even if the log grows between them.
        let limit = 128 * 1024
        func reason(at position: UInt64) -> Substring? {
            guard (try? file.seek(toOffset: position)) != nil,
                  let data = try? file.read(upToCount: limit) else { return nil }
            return errorReason(String(decoding: data, as: UTF8.self))
        }
        let last = end - first > limit ? end - UInt64(limit) : first
        guard let message = reason(at: last) ?? (last == first ? nil : reason(at: first)) else { return nil }
        return "\(message) (\(log.path))"
    }

    private static func errorReason(_ text: String) -> Substring? {
        var reason: Substring?
        var inTraceback = false
        for line in text.split(separator: "\n") {
            if line == "Traceback (most recent call last):" {
                inTraceback = true
            } else if inTraceback, line.first?.isWhitespace == false {
                reason = line
                inTraceback = false
            } else if !inTraceback, let range = line.range(of: "error: ") {
                reason = line[range.upperBound...]
            }
        }
        return reason
    }

    /// The service, the relay sidecar of the phones and the notification previews of each phone.
    static func serviceLines(_ status: Status) -> [String] {
        var lines = ["Service: \(status.service.rawValue.replacingOccurrences(of: "_", with: " ")) (\(status.install))"]
        if status.service == .stopped, let why = lastError(install: status.install) { lines.append("Why: \(why)") }
        lines.append("Relay: \(status.relay.replacingOccurrences(of: "_", with: " "))")
        if let last = status.relayLastDisconnect {
            var line = "Last relay disconnect: \(last.at), \(last.cause)"
            if let detail = last.detail { line += " (\(detail))" }
            if let reconnects = status.relayReconnects { line += "; \(reconnects) reconnects since the sidecar started" }
            lines.append(line)
        }
        for phone in status.previews ?? [] {
            lines.append("Notification previews (\(phone.name)): \(phone.line)")
        }
        return lines
    }

    /// The version, the update settings and the last update.
    static func updateLines(version: String, preferences: UpdatePreferences) -> [String] {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        var lines = [
            "Coconuts: \(version)",
            "Automatic updates: \(preferences.automaticUpdates ? "on" : "off")",
            "Last update check: \(preferences.lastCheck.map(formatter.string(from:)) ?? "never")",
        ]
        if let result = preferences.lastResult {
            let detail: String
            switch result.outcome {
            case .upToDate: detail = "up to date"
            case .installing: detail = "installing \(result.version ?? "a new version")"
            case .installed: detail = "installed \(result.version ?? "a new version")"
            case .failed: detail = "failed"
            }
            lines.append("Last update result: \(detail) (\(formatter.string(from: result.time)))")
        }
        if let pending = preferences.pendingInstall {
            lines.append("Pending install: \(pending.isEmpty ? "a new version" : pending) (the service updates after its running agent work)")
        }
        let error = preferences.lastResult.flatMap { $0.outcome == .failed ? $0.message ?? "unknown" : nil }
        lines.append("Last update error: \(error ?? "none")")
        return lines
    }
}

import CryptoKit
import Foundation

/// A release of the `coconuts` command in the feed of the updates (`mac/command.xml`, scripts/mac_feed.py). The feed has
/// the format of a Sparkle appcast, so the same EdDSA key signs each archive.
public struct CommandRelease: Equatable, Sendable {
    public let version: String
    public let build: Int
    public let url: URL
    public let length: Int
    /// The EdDSA (Ed25519) signature of the archive, in base64.
    public let signature: String
    public let minimumSystem: String
}

/// The update of the command: read the feed, download a newer release, check its signature, and put its folder in the
/// place of the running one. The folder is `<root>/Contents/{Info.plist,Helpers,Resources}` (scripts/mac_command.py).
public enum CommandUpdate {
    public enum Failure: Error, Equatable, CustomStringConvertible {
        case feed(String)
        case download(String)
        case signature
        case archive(String)
        case replace(String)

        public var description: String {
            switch self {
            case .feed(let reason): "Coconuts could not read its update feed: \(reason)"
            case .download(let reason): "Coconuts could not download the update: \(reason)"
            case .signature: "The update does not have the signature of this company. Coconuts installed nothing."
            case .archive(let reason): "The update archive is not a Coconuts command: \(reason)"
            case .replace(let reason): "Coconuts could not put the new command in place: \(reason)"
            }
        }
    }

    static let sparkle = "http://www.andymatuschak.org/xml-namespaces/sparkle"

    /// The releases of a feed. An item without a build, an archive or a signature is left out.
    public static func releases(feed: Data) throws -> [CommandRelease] {
        let document: XMLDocument
        do {
            document = try XMLDocument(data: feed)
        } catch {
            throw Failure.feed("it is not XML")
        }
        var releases: [CommandRelease] = []
        for item in (try? document.nodes(forXPath: "//item")) as? [XMLElement] ?? [] {
            func text(_ name: String) -> String? {
                item.elements(forLocalName: name, uri: sparkle).first?.stringValue?
                    .trimmingCharacters(in: .whitespacesAndNewlines)
            }
            guard let enclosure = item.elements(forName: "enclosure").first,
                  let build = text("version").flatMap(Int.init),
                  let address = enclosure.attribute(forName: "url")?.stringValue, let url = URL(string: address),
                  let signature = enclosure.attribute(forLocalName: "edSignature", uri: sparkle)?.stringValue,
                  !signature.isEmpty else { continue }
            releases.append(CommandRelease(version: text("shortVersionString") ?? String(build), build: build, url: url,
                                           length: Int(enclosure.attribute(forName: "length")?.stringValue ?? "") ?? 0,
                                           signature: signature, minimumSystem: text("minimumSystemVersion") ?? "14.0"))
        }
        return releases
    }

    /// The newest release that is newer than `build` and runs on this macOS, or nil.
    public static func newest(_ releases: [CommandRelease], after build: Int,
                              system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion,
                              feedHost: String?) -> CommandRelease? {
        releases
            .filter { $0.build > build && $0.url.host == feedHost && $0.url.scheme == "https" }
            .filter { release in
                let parts = release.minimumSystem.split(separator: ".").compactMap { Int($0) } + [0, 0, 0]
                return (system.majorVersion, system.minorVersion, system.patchVersion) >= (parts[0], parts[1], parts[2])
            }
            .max { $0.build < $1.build }
    }

    /// True when the signature is the one of the public key (`CoconutPublicEDKey`, base64) for the data.
    public static func verify(_ data: Data, signature: String, publicKey: String) -> Bool {
        guard let key = Data(base64Encoded: publicKey), let signature = Data(base64Encoded: signature),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: key) else { return false }
        return publicKey.isValidSignature(signature, for: data)
    }

    /// Unpack a checked archive next to the running folder, and return the folder of the new command. The archive holds
    /// one folder, `Coconuts`, of the same company.
    public static func unpack(_ archive: URL, beside root: URL, bundleID: String) throws -> URL {
        let staging = root.deletingLastPathComponent()
            .appendingPathComponent(".\(root.lastPathComponent)-update-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        guard ProcessFiles.wait(URL(fileURLWithPath: "/usr/bin/ditto"), ["-x", "-k", archive.path, staging.path],
                                quiet: true) == 0 else {
            try? FileManager.default.removeItem(at: staging)
            throw Failure.archive("ditto could not unpack it")
        }
        let folder = staging.appendingPathComponent("Coconuts", isDirectory: true)
        let info = NSDictionary(contentsOf: folder.appendingPathComponent("Contents/Info.plist")) as? [String: Any]
        let tool = folder.appendingPathComponent("Contents/Helpers/coconut")
        guard info?["CFBundleIdentifier"] as? String == bundleID,
              FileManager.default.isExecutableFile(atPath: tool.path) else {
            try? FileManager.default.removeItem(at: staging)
            throw Failure.archive("it has no command of this company")
        }
        return folder
    }

    /// Put the new folder in the place of the running one. The running process keeps its open files, and each later
    /// start of a LaunchAgent runs the new command from the same path. On a failure the old folder stays in place.
    public static func replace(_ root: URL, with folder: URL) throws {
        let manager = FileManager.default
        let old = root.deletingLastPathComponent().appendingPathComponent(".\(root.lastPathComponent)-old-\(UUID().uuidString)")
        do {
            try manager.moveItem(at: root, to: old)
        } catch {
            throw Failure.replace(error.localizedDescription)
        }
        do {
            try manager.moveItem(at: folder, to: root)
        } catch {
            try? manager.moveItem(at: old, to: root)
            throw Failure.replace(error.localizedDescription)
        }
        try? manager.removeItem(at: old)
        try? manager.removeItem(at: folder.deletingLastPathComponent())
    }

    /// Fetch a URL with a time limit.
    public static func fetch(_ url: URL, timeout: TimeInterval) -> Result<Data, Failure> {
        let semaphore = DispatchSemaphore(value: 0)
        var result: Result<Data, Failure> = .failure(.download("no answer"))
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.setValue("Coconuts", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error {
                result = .failure(.download(error.localizedDescription))
            } else if let response = response as? HTTPURLResponse, response.statusCode != 200 {
                result = .failure(.download("HTTP \(response.statusCode) from \(url.host ?? url.absoluteString)"))
            } else {
                result = .success(data ?? Data())
            }
            semaphore.signal()
        }.resume()
        semaphore.wait()
        return result
    }
}

import AppKit
import Foundation
import WebKit

public struct WidgetCommand: Equatable, Sendable {
    public let member: String
    public let pictureID: String?
    public var change: String? = nil
    public var sessions: [String] = []
    public let out: String?
    public let size: String
    public let appearance: String
    public let space: String?
    public let json: Bool

    public static let usage = TeamFailure(lines: ["This is not a form of coconuts member widgets. Run coconuts help member."],
                                          status: 64)
    public static let sizes = ["small", "medium", "large"]
    public static let appearances = ["light", "dark"]

    public static func parse(_ arguments: [String]) throws -> WidgetCommand {
        var positional: [String] = [], options: [String: String] = [:], json = false, index = 0
        while index < arguments.count {
            let argument = arguments[index]
            index += 1
            if argument == "--json" && !json {
                json = true
            } else if CompanyOption.names.contains(argument) || ["--out", "--size", "--appearance"].contains(argument) {
                let name = CompanyOption.names.contains(argument) ? "--company" : argument
                guard options[name] == nil, index < arguments.count, !arguments[index].isEmpty else { throw usage }
                options[name] = arguments[index]
                index += 1
            } else if argument.hasPrefix("--") {
                throw usage
            } else {
                positional.append(argument)
            }
        }
        if positional.first == "save", positional.count == 2, Set(options.keys).isSubset(of: ["--company"]) {
            return WidgetCommand(member: positional[1], pictureID: nil, change: "save", out: nil, size: "medium",
                                 appearance: "light", space: options["--company"], json: json)
        }
        if let verb = positional.first, ["add", "order", "remove", "resize"].contains(verb) {
            let size = options.removeValue(forKey: "--size")
            guard positional.count == 3, Set(options.keys).isSubset(of: ["--company"]),
                  verb == "resize" ? sizes.contains(size ?? "") : size == nil else { throw usage }
            var command = WidgetCommand(member: positional[1], pictureID: nil, out: nil, size: size ?? "medium", appearance: "light",
                                        space: options["--company"], json: json)
            command.change = verb
            command.sessions = verb == "order" ? positional[2].split(separator: ",").map(String.init) : [positional[2]]
            guard !command.sessions.isEmpty else { throw usage }
            return command
        }
        let picture = positional.first == "picture" && positional.count == 3
        let size = options["--size"] ?? "medium", appearance = options["--appearance"] ?? "light"
        guard picture ? (options["--out"] != nil && !json) : (positional.count == 1 && options.count <= (options["--company"] == nil ? 0 : 1)),
              sizes.contains(size), appearances.contains(appearance) else { throw usage }
        return WidgetCommand(member: positional[picture ? 1 : 0], pictureID: picture ? positional[2] : nil, out: options["--out"],
                             size: size, appearance: appearance, space: options["--company"], json: json)
    }
}

extension TeamTool {
    public func updateWidget(_ words: FinishWords) async -> TeamOutput {
        do {
            let usage = TeamFailure(lines: ["Run coconuts help widget."], status: 64)
            guard words.positional.count == 2 else { throw usage }
            let verb = words.positional[0], file = words.options["--json"]
            var body: [String: Any] = ["key": words.positional[1]]
            if verb == "webhook", file == nil, words.flags.count <= 1 {
                if let flag = words.flags.first { body[String(flag.dropFirst(2))] = true }
            } else if verb == "data", let file, words.flags.isEmpty {
                body["data"] = try Self.values(file)
            } else { throw usage }
            let room = try choose(words.options["--company"], in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            let data = try await call("POST", "/v1/team/rooms/\(path(room.room))/widgets/\(verb)", body)
            if verb == "webhook" {
                return TeamOutput(lines: [try Self.object(data)["url"] as? String ?? "Webhook off."])
            }
            return TeamOutput(lines: [try AgentTool.text(data)])
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["Could not update this widget."], status: 1)
        }
    }

    private static func values(_ file: String) throws -> [String: Any] {
        guard let input = file == "-" ? FileHandle.standardInput : FileHandle(forReadingAtPath: file),
              isatty(input.fileDescriptor) == 0 else { throw TeamFailure("Give a JSON file or pipe data with --json -.") }
        defer { if file != "-" { try? input.close() } }
        var bytes = Data()
        while let part = try input.read(upToCount: 16385 - bytes.count), !part.isEmpty {
            bytes.append(part)
            guard bytes.count <= 16384 else { throw TeamFailure("Send at most 16 KiB of widget data.") }
        }
        guard let values = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any] else {
            throw TeamFailure("Send one JSON object with the named values.")
        }
        return values
    }

    public func widget(_ command: WidgetCommand) async -> TeamOutput {
        do {
            let room = try choose(command.space, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            var allowed = CharacterSet.urlQueryAllowed
            allowed.remove(charactersIn: "&=+?#")
            func value(_ text: String) -> String { text.addingPercentEncoding(withAllowedCharacters: allowed) ?? "" }
            var route = "/v1/team/rooms/\(path(room.room))/widgets"
            if command.change == "save" {
                guard isatty(STDIN_FILENO) == 0,
                      let fields = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: Any]
                else { throw TeamFailure("Pipe the JSON fields of save_widget into this command.") }
                let data = try await call("POST", route, ["member": command.member, "save": fields])
                let result = try Self.object(data)
                if command.json { return TeamOutput(lines: [try AgentTool.text(data)]) }
                return TeamOutput(lines: ["Widget \(result["key"] ?? "") of \(command.member) is \(result["state"] ?? "").",
                                          result["warning"] as? String].compactMap { $0 })
            }
            if let change = command.change, let session = command.sessions.first {
                let data: Data, line: String
                switch change {
                case "resize":
                    data = try await call("PUT", route + "/\(path(session))", ["member": command.member, "size": command.size])
                    line = "The widget \(session) is \(command.size) on the bento of \(command.member)."
                case "add":
                    data = try await call("POST", route, ["member": command.member, "add": session])
                    line = "The session \(session) is on the bento of \(command.member)."
                case "order":
                    data = try await call("PUT", route, ["member": command.member, "order": command.sessions])
                    line = "The bento of \(command.member) has this order: \(command.sessions.joined(separator: ", "))."
                default:
                    data = try await call("DELETE", route + "/\(value(session))", ["member": command.member])
                    line = "Removed the session \(session) from the bento of \(command.member). The session stays."
                }
                return TeamOutput(lines: [command.json ? try AgentTool.text(data) : line])
            }
            if let id = command.pictureID {
                route += "/picture?member=\(value(command.member))&session=\(value(id))&size=\(command.size)"
                    + "&appearance=\(command.appearance)"
            } else {
                route += "?member=\(value(command.member))"
            }
            let data: Data
            do {
                data = try await call("GET", route)
            } catch let failure as TeamFailure where failure == .oldService {
                throw TeamFailure("The Coconuts service on this Mac has no widgets. Run coconuts update, then try "
                                  + "again. The phones must be on (coconuts settings phones on).")
            }
            if let out = command.out {
                do {
                    try data.write(to: URL(fileURLWithPath: out), options: .atomic)
                } catch {
                    throw TeamFailure("The picture could not be written to \(out).")
                }
                return TeamOutput(lines: ["Saved the \(command.size) \(command.appearance) picture of \(command.pictureID ?? "") "
                                          + "(\(data.count) bytes) to \(out)."])
            }
            if command.json { return TeamOutput(lines: [try AgentTool.text(data)]) }
            return TeamOutput(lines: Self.widgetLines(try Self.object(data)))
        } catch let failure as TeamFailure {
            return TeamOutput(lines: failure.lines, status: failure.status)
        } catch {
            return TeamOutput(lines: ["The Coconuts service gave an answer that this tool cannot read. Run coconuts "
                                      + "update, then try again."], status: 1)
        }
    }

    static func widgetLines(_ answer: [String: Any]) -> [String] {
        var lines = ["Widgets of \(answer["member_name"] as? String ?? "?") in \(answer["name"] as? String ?? "?")"]
        for widget in answer["widgets"] as? [[String: Any]] ?? [] {
            let id = widget["id"] as? String ?? "?"
            let author = (widget["by"] as? [String: Any])?["name"] as? String
            let by = author.map { ", asked by \($0)" } ?? ", pinned"
            let repo = (widget["repo"] as? String).map { ", in the repository \($0)" } ?? ""
            let spent = (widget["cost"] as? [String: Any]).map { cost in
                guard cost["cost_known"] as? Bool == true else { return ", cost unavailable" }
                let estimate = cost["cost_estimated"] as? Bool == true ? "≈" : ""
                let partial = (cost["no_price_turns"] as? Int ?? 0) > 0 ? " (partial)" : ""
                return ", " + estimate + SpendCommand.amount(cost) + partial
            } ?? ""
            let title = widget["title"] as? String ?? id
            let refresh: String
            switch widget["refresh"] as? String {
            case "ai": refresh = "AI every \(widget["refresh_minutes"] ?? "?") min"
            case "data": refresh = "Data · Free"
            default: refresh = "By hand"
            }
            let due = widget["overdue"] as? Bool == true ? " · Overdue" : ""
            lines.append("\(title) (\(id))\(by)\(repo), \(widget["state"] as? String ?? "?")\(spent), \(refresh)\(due), \(widget["size"] as? String ?? "medium"), as of \(widget["as_of"] as? String ?? "?")")
            let display = widget["display"] as? [String: Any]
            for tile in display?["tiles"] as? [[String: Any]] ?? [] {
                let value = [tile["value"], tile["unit"], tile["note"]].compactMap { $0 as? String }.joined(separator: " ")
                lines.append("  \(tile["label"] as? String ?? "")  \(value)")
                for row in tile["rows"] as? [[String: Any]] ?? [] {
                    lines.append("    \(row["title"] as? String ?? "")  \(row["detail"] as? String ?? "")")
                }
            }
            if let line = (widget["reason"] ?? widget["line"]) as? String, !line.isEmpty { lines.append("  " + line) }
            if let url = widget["url"] as? String { lines.append("  " + url) }
        }
        return lines
    }
}

@MainActor
public final class WidgetDrawing: NSObject, WKNavigationDelegate {
    static let still = """
        const still = document.createElement("style");
        still.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
        document.documentElement.appendChild(still);
        """
    /// One rule for each scheme: a rule list takes no "or" in its filter.
    static let block = "[" + ["https?", "wss?", "ftp"].map {
        #"{"trigger": {"url-filter": "^\#($0):"}, "action": {"type": "block"}}"#
    }.joined(separator: ",") + "]"
    let file: URL, out: URL, width: Int, height: Int, scale: Int, dark: Bool
    let done: (Bool) -> Void
    var view: WKWebView?
    var ended = false

    public init(file: URL, out: URL, width: Int, height: Int, scale: Int, dark: Bool, done: @escaping (Bool) -> Void) {
        (self.file, self.out, self.width, self.height, self.scale, self.dark, self.done) = (file, out, width, height, scale, dark, done)
    }

    /// The arguments of `widget draw`, or nil for a form that is none: `--file`, `--out`, `--width`, `--height`,
    /// `--scale` and `--appearance`, each once.
    public nonisolated static func arguments(_ words: [String]) -> (file: URL, out: URL, width: Int, height: Int, scale: Int, dark: Bool)? {
        var values: [String: String] = [:], index = 0
        while index + 1 < words.count {
            guard ["--file", "--out", "--width", "--height", "--scale", "--appearance"].contains(words[index]),
                  values.updateValue(words[index + 1], forKey: words[index]) == nil else { return nil }
            index += 2
        }
        guard index == words.count, values.count == 6, let file = values["--file"], let out = values["--out"],
              let width = Int(values["--width"]!), let height = Int(values["--height"]!), let scale = Int(values["--scale"]!),
              (50...1200).contains(width), (50...1200).contains(height), (1...3).contains(scale),
              WidgetCommand.appearances.contains(values["--appearance"]!) else { return nil }
        return (URL(fileURLWithPath: file), URL(fileURLWithPath: out), width, height, scale, values["--appearance"] == "dark")
    }

    public func start(seconds: Double = 15) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [self] in end(false) }
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "coconut-widget", encodedContentRuleList: Self.block) { [self] rules, _ in
            guard let rules else { return end(false) }
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            configuration.userContentController.add(rules)
            configuration.userContentController.addUserScript(WKUserScript(source: Self.still, injectionTime: .atDocumentStart,
                                                                           forMainFrameOnly: false))
            let view = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
            view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            view.navigationDelegate = self
            self.view = view
            view.loadFileURL(file, allowingReadAccessTo: file)
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript("await document.fonts.ready", arguments: [:], in: nil, in: .defaultClient) { [self] _ in
            let configuration = WKSnapshotConfiguration()
            configuration.rect = NSRect(x: 0, y: 0, width: width, height: height)
            configuration.snapshotWidth = NSNumber(value: width)
            configuration.afterScreenUpdates = true
            webView.takeSnapshot(with: configuration) { [self] image, _ in
                end(image.map(write) ?? false)
            }
        }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { end(false) }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        end(false)
    }

    /// Write the picture with exactly the pixels that the widget asked for, whatever the screen of this Mac has.
    func write(_ image: NSImage) -> Bool {
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width * scale, pixelsHigh: height * scale,
                                            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return false }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        image.draw(in: NSRect(x: 0, y: 0, width: width * scale, height: height * scale), from: .zero, operation: .copy,
                   fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        guard let data = bitmap.representation(using: .png, properties: [:]) else { return false }
        return (try? data.write(to: out, options: .atomic)) != nil
    }

    func end(_ drawn: Bool) {
        guard !ended else { return }
        ended = true
        done(drawn)
    }
}

import AppKit
import Foundation
import WebKit

/// `coconuts member widgets`: what the Home Screen widgets of a phone member show, so that an operator and an agent read what
/// the member has on the Home Screen without the phone: the sessions of the agents that run now, the top priority,
/// and the pages of the company as displays. `coconuts member widgets picture` saves a page as the picture that a widget
/// shows. `coconuts member widgets add`, `order` and `remove` arrange the bento of a member: the sessions on the
/// screen of the member (backend/coconut/bento.py). No form asks a question: an ask is a message of the member, and
/// no command writes a message in the name of a member. The service does the work: `GET /v1/team/rooms/<company>/widgets` and `.../widgets/picture` on the main
/// listener, with the token of the bridge file (backend/coconut/widgets.py).
public struct WidgetCommand: Equatable, Sendable {
    public let member: String
    /// The key of the page of `member widgets picture`, and where the picture goes. Nil reads what the widgets show.
    public let page: String?
    /// A change of the bento of the member: `add`, `order` or `remove`, with the IDs of its sessions. Nil for the
    /// forms that read.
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

    /// Read the arguments after `member widgets`: `<member>`, or `picture <member> <page key> --out <file>` with `--size` and
    /// `--appearance`; `--company <name or ID>` and, for the first form, `--json`.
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
        if let verb = positional.first, ["add", "order", "remove"].contains(verb) {
            // `add <member> <session ID>`, `order <member> <ID>,<ID>...`, `remove <member> <ID>`.
            guard positional.count == 3, Set(options.keys).isSubset(of: ["--company"]) else { throw usage }
            var command = WidgetCommand(member: positional[1], page: nil, out: nil, size: "medium", appearance: "light",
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
        return WidgetCommand(member: positional[picture ? 1 : 0], page: picture ? positional[2] : nil, out: options["--out"],
                             size: size, appearance: appearance, space: options["--company"], json: json)
    }
}

extension TeamTool {
    public func widget(_ command: WidgetCommand) async -> TeamOutput {
        do {
            let room = try choose(command.space, in: try decode(try await call("GET", "/v1/team/rooms")).rooms)
            var allowed = CharacterSet.urlQueryAllowed
            allowed.remove(charactersIn: "&=+?#")
            func value(_ text: String) -> String { text.addingPercentEncoding(withAllowedCharacters: allowed) ?? "" }
            var route = "/v1/team/rooms/\(path(room.room))/widgets"
            if let change = command.change, let session = command.sessions.first {
                let data: Data, line: String
                switch change {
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
            if let page = command.page {
                route += "/picture?member=\(value(command.member))&page=\(value(page))&size=\(command.size)"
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
                return TeamOutput(lines: ["Saved the \(command.size) \(command.appearance) picture of \(command.page ?? "") "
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

    /// What the widgets of one member show, as lines: the sessions, the top priority, then each display with its
    /// first tiles.
    static func widgetLines(_ answer: [String: Any]) -> [String] {
        var lines = ["Widgets of \(answer["member_name"] as? String ?? "?") in \(answer["name"] as? String ?? "?"), as of "
                     + "\(answer["as_of"] as? String ?? "?")", ""]
        let layout = answer["layout"] as? [String: Any], listed = answer["widgets"] as? [[String: Any]] ?? []
        lines.insert("Layout: \(layout?["name"] as? String ?? "?") (\(layout?["by"] as? String ?? "?"))", at: 1)
        lines.insert("In this order: " + listed.filter { $0["layout"] as? Bool ?? true }.map { "\($0["title"] as? String ?? "?") (\($0["size"] as? String ?? "?")\($0["pinned"] as? Bool ?? false ? ", pinned" : ""))" }
            .joined(separator: ", "), at: 2)
        let sessions = answer["sessions"] as? [String: Any], items = sessions?["items"] as? [[String: Any]] ?? []
        lines.append("Sessions: \(sessions?["working"] as? Int ?? 0) working, \(sessions?["waiting"] as? Int ?? 0) waiting")
        for item in items {
            let state = item["state"] as? String ?? "?", since = item["since"] as? String ?? "?"
            let agent = item["agent"] as? String ?? "?", title = item["title"] as? String ?? agent
            lines.append("  \(state)  \(title == agent ? agent : "\(title) (\(agent))")  since \(since)")
        }
        let top = answer["top_priority"] as? [String: Any]
        switch top?["state"] as? String {
        case "ok":
            lines += ["", "Top priority: \(top?["title"] as? String ?? "?")",
                      "  \(top?["repository"] as? String ?? "?")#\(top?["number"] as? Int ?? 0), read \(top?["as_of"] as? String ?? "?")",
                      "  \(top?["url"] as? String ?? "")"]
        case "none":
            lines += ["", "Top priority: none, read \(top?["as_of"] as? String ?? "?")"]
        case "unread":
            lines += ["", "Top priority: not read yet. The Mac reads GitHub for the phone once a minute."]
        default:
            lines += ["", "Top priority: no phone of this member is signed in to GitHub."]
        }
        // What the agents spend, as the tiles of its widget say it.
        let spend = listed.first { $0["kind"] as? String == "spend" }
        if let tiles = (spend?["display"] as? [String: Any])?["tiles"] as? [[String: Any]] {
            lines += ["", "AI spend:"]
            for tile in tiles {
                guard let value = tile["value"] as? String else { continue }
                let note = (tile["note"] as? String).map { " (\($0))" } ?? ""
                lines.append("  \(tile["label"] as? String ?? "?"): \(value)\(note)")
            }
        }
        let asked = listed.filter { $0["kind"] as? String == "asked" }
        if !asked.isEmpty { lines += ["", "Sessions that a question started:"] }
        for widget in asked {
            let cost = widget["cost"] as? [String: Any]
            let spent = (cost?["cost_known"] as? Bool ?? false)
                ? String(format: ", $%.2f, turns: %d", cost?["cost_usd"] as? Double ?? 0, cost?["turns"] as? Int ?? 0) : ""
            let by = (widget["by"] as? [String: Any])?["name"] as? String ?? "?"
            let project = ((widget["project"] as? [String: Any])?["name"] as? String).map { ", in the project \($0)" } ?? ""
            lines.append("  \(widget["title"] as? String ?? "?") (\(widget["id"] as? String ?? "?")), asked by \(by)\(project), "
                         + "\(widget["state"] as? String ?? "?")\(spent), as of \(widget["as_of"] as? String ?? "?")")
        }
        let displays = answer["displays"] as? [[String: Any]] ?? []
        lines += ["", displays.isEmpty ? "Displays: the company shows this member no page." : "Displays:"]
        for display in displays {
            let tiles = display["tiles"] as? [[String: Any]] ?? []
            lines.append("  \(display["title"] as? String ?? "?") (\(display["key"] as? String ?? "?")), "
                         + (tiles.isEmpty ? "a picture" : "\(tiles.count) tiles") + ", saved \(display["updated_at"] as? String ?? "?")")
            for tile in tiles.prefix(3) {
                let value = [tile["value"] as? String, tile["unit"] as? String].compactMap { $0 }.joined(separator: " ")
                let rows = (tile["count"] as? Int).map { "\($0) rows" } ?? ""
                lines.append("    \(tile["label"] as? String ?? "?"): \(value.isEmpty ? rows : value)")
            }
        }
        return lines
    }
}

/// `coconut widget draw`: draws the file of a page (backend/coconut/page_index.py) as the picture that a widget shows,
/// for the service (backend/coconut/widgets.py, `draw_with_tool`). A widget cannot run a web view, so the Mac draws
/// the top of the page with WebKit, as wide as the widget, in the appearance of the widget, and writes a PNG of
/// `width * scale` by `height * scale` pixels. The view keeps nothing, and a rule blocks each request to the network:
/// a page is a closed file. It runs on the main thread, which the caller keeps turning.
@MainActor
public final class WidgetDrawing: NSObject, WKNavigationDelegate {
    /// The page has this long after it loaded to lay itself out and draw its charts.
    static let settle = 0.8
    /// A picture stands still, and a view that no person sees runs no animation: so each part of the page, in each
    /// frame, takes the look that its animation ends with.
    static let still = """
        const still = document.createElement("style");
        still.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
        document.documentElement.appendChild(still);
        """
    static let laidOut = "(() => { const f = document.querySelector('iframe'); return !f || !!f.style.height; })()"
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

    /// The outer file of a page is loaded before its frame drew: the frame tells its height when it has laid itself
    /// out, and the outer file writes that height on the frame (page_index.py, OUTER). So ask until it is there.
    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { wait(webView, tries: 40) }

    func wait(_ webView: WKWebView, tries: Int) {
        webView.evaluateJavaScript(Self.laidOut) { [self] answer, _ in
            if answer as? Bool != true && tries > 0 {
                return DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [self] in wait(webView, tries: tries - 1) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.settle) { [self] in
                let configuration = WKSnapshotConfiguration()
                configuration.rect = NSRect(x: 0, y: 0, width: width, height: height)
                configuration.snapshotWidth = NSNumber(value: width)
                webView.takeSnapshot(with: configuration) { [self] image, _ in
                    end(image.map(write) ?? false)
                }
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

import ExpoModulesCore
import Foundation
import WidgetKit

// Keeps what the Home Screen widgets show in the App Group of the app (lib/home-screen.ts, home-screen/). The plugin
// (plugins/home-screen.js) names the group in the key `CoconutAppGroup` of the Info.plist of the app and of the widget.
public class CoconutWidgetsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CoconutWidgets")

    // True when the widgets have a key for this address. A key of another address goes, and `key` takes its place.
    Function("key") { (address: String, key: String?) -> Bool in
      if let key {
        Shelf.keep(Shelf.Key(address: address, key: key))
        WidgetCenter.shared.reloadAllTimelines()
      } else if let old = Shelf.key(), old.address != address { Shelf.keep(nil) }
      // The app read the list, so a read of the widgets that failed before it says nothing any more.
      if let tried = Shelf.folder()?.appendingPathComponent("tried.json"), let last = try? String(contentsOf: tried, encoding: .utf8), last.contains("\"failed\":true") {
        try? FileManager.default.removeItem(at: tried)
        WidgetCenter.shared.reloadAllTimelines()
      }
      return Shelf.key() != nil
    }

    AsyncFunction("configured") { () async throws -> [[String: String]] in
      guard #available(iOS 17.0, *) else { return [] }
      let widgets: [WidgetInfo] = try await withCheckedThrowingContinuation { result in
        WidgetCenter.shared.getCurrentConfigurations { result.resume(with: $0) }
      }
      return widgets.filter { $0.kind == "CoconutWidget" }.map { widget in
        let choice = widget.widgetConfigurationIntent(of: Choose.self)
        return ["id": choice?.thing?.session ?? "", "size": Shelf.size(widget.family)]
      }
    }

    Function("has") { (name: String) -> Bool in
      guard let folder = Shelf.folder(), Self.safe(name) else { return false }
      return FileManager.default.fileExists(atPath: folder.appendingPathComponent(name).path)
    }

    AsyncFunction("save") { (json: String, pictures: [String: String]) throws in
      guard let folder = Shelf.folder() else { throw NoGroup() }
      let files = FileManager.default
      try files.createDirectory(at: folder, withIntermediateDirectories: true)
      for (name, base64) in pictures {
        guard Self.safe(name), let data = Data(base64Encoded: base64) else { continue }
        try data.write(to: folder.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      }
      try Data(json.utf8).write(to: folder.appendingPathComponent("widgets.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      if Shelf.stock()?.items.isEmpty != false { try? files.removeItem(at: folder.appendingPathComponent("turns.json")) } // The member signed out.
      try? files.removeItem(at: folder.appendingPathComponent("tried.json"))
      let named = Self.named(in: json)
      for file in (try? files.contentsOfDirectory(atPath: folder.path)) ?? [] where file.hasSuffix(".png") && !named.contains(file) {
        try? files.removeItem(at: folder.appendingPathComponent(file))
      }
      WidgetCenter.shared.reloadAllTimelines()
    }
  }

  static func safe(_ name: String) -> Bool {
    !name.isEmpty && !name.hasPrefix(".") && name.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "_-.".contains($0)) }
  }

  static func named(in json: String) -> Set<String> {
    guard let data = json.data(using: .utf8),
          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let items = root["items"] as? [[String: Any]] else { return [] }
    return Set(items.flatMap { ($0["pictures"] as? [String: String] ?? [:]).values })
  }
}

// The system gives the address of a row on the Home Screen to the app that owns the widget, and not to the browser.
public class CoconutWidgetsLinks: ExpoAppDelegateSubscriber {
  public func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    guard url.scheme == "https" else { return false }
    app.open(url)
    return true
  }

  public func application(_ app: UIApplication, continue activity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
    activity.webpageURL.map { application(app, open: $0) } ?? false
  }
}

struct NoGroup: Error, CustomStringConvertible {
  var description: String { "This build has no App Group for the widgets." }
}

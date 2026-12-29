import AppIntents
import Foundation
import WidgetKit

// What `GET /v1/home-screen` answers (docs/app.md, "Home Screen widgets").
private struct Answer: Decodable {
  struct One: Decodable { let id, title, state: String; let size, line, shown_at, accent: String?; let tiles: [Tile]? }
  let widgets: [One]

  var items: [Item] {
    widgets.map { one in
      Item(id: one.id, kind: "session", size: one.size, title: one.title, line: one.line ?? "", at: one.shown_at ?? "",
        caption: one.shown_at == nil ? "" : ["working": "Refreshing…", "failed": "Update failed"][one.state] ?? "",
        url: "coconut://widget/\(one.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")", pictures: [:], accent: one.accent, tiles: one.tiles)
    }
  }
}

// The last read of this phone. The app removes the file when it saves a list of its own.
struct Tried: Codable {
  var at = Date.now, wait = Date.distantPast, failed = false
  private static var file: URL? { Shelf.folder()?.appendingPathComponent("tried.json") }
  static var last: Tried? { file.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(Tried.self, from: $0) } }
  func save() { if let file = Self.file { try? JSONEncoder().encode(self).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) } }
}

// Reads the list of the member with the key of the widgets. One read serves all the widgets of the phone.
actor Reader {
  static let shared = Reader()
  private var reading: Task<Void, Never>?

  // `asked`: a person tapped the button. Otherwise a list or a try of the last minute is new enough.
  func read(asked: Bool = false) async {
    if reading == nil { reading = Task { await fetch(asked); reading = nil } }
    await reading?.value
  }

  private func fetch(_ asked: Bool) async {
    guard let key = Shelf.key(), let url = URL(string: key.address), let stock = Shelf.stock(), let folder = Shelf.folder() else { return }
    let last = Tried.last, now = Date.now
    var tried = Tried(failed: asked || last?.failed == true)
    if let last, last.at <= now, now < last.wait { tried.wait = last.wait; return tried.save() }
    if !asked, [last?.at, Shelf.date(stock.as_of)].contains(where: { $0.map { abs(now.timeIntervalSince($0)) < 55 } ?? false }) { return }

    var request = URLRequest(url: url)
    request.setValue("Widget \(key.key)", forHTTPHeaderField: "Authorization")
    request.setValue(stock.etag, forHTTPHeaderField: "If-None-Match")
    let settings = URLSessionConfiguration.ephemeral
    settings.urlCache = nil
    settings.timeoutIntervalForResource = 8
    let (data, reply) = (try? await URLSession(configuration: settings).data(for: request)) ?? (Data(), URLResponse())
    let http = reply as? HTTPURLResponse
    switch http?.statusCode {
    case 200:
      guard let answer = try? JSONDecoder().decode(Answer.self, from: data) else { break }
      tried.failed = false
      // The app saved its own list, or cleared it, while this read ran. That one stays.
      guard Shelf.stock()?.as_of == stock.as_of else { return }
      let file = folder.appendingPathComponent("widgets.json")
      let next = Stock(company: stock.company, as_of: Date.now.formatted(.iso8601), items: answer.items, etag: http?.value(forHTTPHeaderField: "ETag"))
      try? JSONEncoder().encode(next).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      if Shelf.key() != key { try? FileManager.default.removeItem(at: file) }
    case 304: tried.failed = false
    case 401: if Shelf.key() == key { Shelf.keep(nil) } // The app asks for a new one.
    case 429: tried.wait = now.addingTimeInterval(min(3600, max(60, http?.value(forHTTPHeaderField: "Retry-After").flatMap(Double.init) ?? 60)))
    default: break
    }
    tried.save()
  }
}

// The button of the widget. It runs in the extension, and the app stays closed.
struct Refresh: AppIntent {
  static var title: LocalizedStringResource = "Refresh"
  static var isDiscoverable = false

  func perform() async -> some IntentResult {
    await Reader.shared.read(asked: true)
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
}

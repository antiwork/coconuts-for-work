import AppIntents
import Foundation
import WidgetKit

// What `GET /v1/home-screen` answers (docs/app.md, "Home Screen widgets").
private struct Answer: Decodable {
  struct One: Decodable { let id, title, state: String; let size, line, shown_at, accent: String?; let tiles: [Tile]? }
  let widgets: [Maybe<One>]

  var items: [Item] {
    widgets.compactMap(\.value).map { one in
      Item(id: one.id, kind: "session", size: one.size, title: one.title, line: one.line ?? "", at: one.shown_at ?? "",
        caption: one.shown_at == nil ? "" : ["working": "Refreshing…", "failed": "Update failed"][one.state] ?? "",
        url: "coconut://widget/\(one.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")", pictures: [:], accent: one.accent, tiles: one.tiles)
    }
  }
}

// The last read of this phone. The app removes the file when it saves a list of its own.
// `same`: the widget whose button a person tapped, when the read brought nothing newer than the values it showed.
struct Tried: Codable {
  var at = Date.now, wait = Date.distantPast, failed = false, same: String?
  static var last: Tried? { Shelf.read("tried.json") }
  func save() { Shelf.write(self, "tried.json") }
}

// Reads the list of the member with the key of the widgets. One read serves all the widgets of the phone.
actor Reader {
  static let shared = Reader()
  private var reading: Task<Void, Never>?
  // The widget whose button a person tapped, and the time of the values it showed. A tap also counts for a read that already runs.
  private var asked: (widget: String, at: String?)?

  // Without a tap, a list or a try of the last minute is new enough.
  func read(asked tap: (widget: String, at: String?)? = nil) async {
    if let tap { asked = tap }
    if reading == nil { reading = Task { await fetch(); (reading, asked) = (nil, nil) } }
    await reading?.value
  }

  private func fetch() async {
    guard let key = Shelf.key(), let url = URL(string: key.address), let stock = Shelf.stock(), let folder = Shelf.folder() else { return }
    let last = Tried.last, now = Date.now
    if let last, last.at <= now, now < last.wait { return Tried(at: now, wait: last.wait, failed: asked != nil || last.failed).save() }
    if asked == nil, [last?.at, Shelf.date(stock.as_of)].contains(where: { $0.map { abs(now.timeIntervalSince($0)) < 55 } ?? false }) { return }

    var request = URLRequest(url: url)
    request.setValue("Widget \(key.key)", forHTTPHeaderField: "Authorization")
    request.setValue(stock.etag, forHTTPHeaderField: "If-None-Match")
    let settings = URLSessionConfiguration.ephemeral
    settings.urlCache = nil
    settings.timeoutIntervalForResource = 8
    let (data, reply) = (try? await URLSession(configuration: settings).data(for: request)) ?? (Data(), URLResponse())
    let http = reply as? HTTPURLResponse, asked = asked // With a tap that came while the server answered.
    var tried = Tried(at: now, failed: asked != nil || last?.failed == true)
    // Another widget may have read newer values that this one did not show yet.
    let same = { (items: [Item]) in asked.flatMap { asked in items.contains { $0.id == asked.widget && $0.at == asked.at } ? asked.widget : nil } }
    switch http?.statusCode {
    case 200:
      guard let answer = try? JSONDecoder().decode(Answer.self, from: data) else { break }
      (tried.failed, tried.same) = (false, same(answer.items))
      // The app saved its own list, or cleared it, while this read ran. That one stays.
      guard Shelf.stock()?.as_of == stock.as_of else { return }
      Shelf.write(Stock(company: stock.company, as_of: Date.now.formatted(.iso8601), items: answer.items, etag: http?.value(forHTTPHeaderField: "ETag")), "widgets.json")
      if Shelf.key() != key { try? FileManager.default.removeItem(at: folder.appendingPathComponent("widgets.json")) }
    case 304: (tried.failed, tried.same) = (false, same(stock.items))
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
  @Parameter(title: "Widget") var widget: String
  @Parameter(title: "Time") var at: String?

  init() {}
  init(_ item: Item) { (widget, at) = (item.id, item.at) }

  func perform() async -> some IntentResult {
    await Reader.shared.read(asked: (widget, at))
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
}

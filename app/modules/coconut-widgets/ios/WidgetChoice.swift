import AppIntents
import SwiftUI
import WidgetKit

struct Item: Codable, Hashable {
  let id: String
  let kind: String
  let title: String
  let line: String
  let at: String
  var caption: String?
  let url: String
  let pictures: [String: String]
}

struct Stock: Codable {
  let company: String
  let as_of: String
  let items: [Item]
}

enum Shelf {
  static func folder() -> URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "CoconutAppGroup") as? String,
          let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    return root.appendingPathComponent("widgets", isDirectory: true)
  }

  static func stock() -> Stock? {
    guard let folder = folder(), let data = try? Data(contentsOf: folder.appendingPathComponent("widgets.json")) else { return nil }
    return try? JSONDecoder().decode(Stock.self, from: data)
  }

  static func size(_ family: WidgetFamily) -> String {
    family == .systemSmall ? "small" : family == .systemLarge ? "large" : "medium"
  }

  static func picture(_ item: Item, family: WidgetFamily, dark: Bool) -> UIImage? {
    let size = size(family)
    guard let name = item.pictures["\(size)-\(dark ? "dark" : "light")"], let folder = folder() else { return nil }
    return UIImage(contentsOfFile: folder.appendingPathComponent(name).path)
  }

  static func date(_ text: String) -> Date? {
    let withFraction = ISO8601DateFormatter()
    withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return withFraction.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }
}

struct Thing: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Widget"
  static var defaultQuery = Things()
  let id: String
  let title: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }
}

struct Things: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [Thing] {
    let items = Shelf.stock()?.items ?? []
    return identifiers.compactMap { id in items.first { $0.id == id }.map { Thing(id: $0.id, title: $0.title) } }
  }

  func suggestedEntities() async throws -> [Thing] {
    (Shelf.stock()?.items ?? []).map { Thing(id: $0.id, title: $0.title) }
  }

  func defaultResult() async -> Thing? {
    try? await suggestedEntities().first
  }
}

@available(iOS 17.0, *)
struct Choose: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose what it shows"
  static var description = IntentDescription("Choose a widget from your bento.")
  @Parameter(title: "Shows") var thing: Thing?
}

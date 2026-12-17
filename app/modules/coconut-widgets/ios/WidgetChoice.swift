import AppIntents
import SwiftUI
import WidgetKit

struct Item: Codable, Hashable {
  let id: String
  let kind: String
  var size: String?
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

  struct Suggestion: Codable {
    let id: String
    let until: Date
  }

  static func suggest(_ id: String) throws -> Bool {
    guard let folder = folder() else { return false }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let value = Suggestion(id: id, until: Date().addingTimeInterval(300))
    try JSONEncoder().encode(value).write(to: folder.appendingPathComponent("suggestion.json"), options: [.atomic, .completeFileProtection])
    return true
  }

  static func suggestion() -> String? {
    guard let file = folder()?.appendingPathComponent("suggestion.json"),
          let data = try? Data(contentsOf: file),
          let choice = try? JSONDecoder().decode(Suggestion.self, from: data),
          choice.until > Date() else { return nil }
    return choice.id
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
  static let first = Thing(id: "first-on-bento", title: "First on my bento")
  var session: String? { id == Self.first.id ? nil : id }
  let id: String
  let title: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }
}

struct Things: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [Thing] {
    let items = try await suggestedEntities()
    return identifiers.compactMap { id in items.first { $0.id == id } }
  }

  func suggestedEntities() async throws -> [Thing] {
    let items = (Shelf.stock()?.items ?? []).map { Thing(id: $0.id, title: $0.title) }
    return [.first] + items
  }

  func defaultResult() async -> Thing? {
    guard let id = Shelf.suggestion(), let found = try? await entities(for: [id]).first else { return .first }
    return found
  }
}

@available(iOS 17.0, *)
struct Choose: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose what it shows"
  static var description = IntentDescription("Choose a widget from your bento.")
  @Parameter(title: "Shows") var thing: Thing?
}

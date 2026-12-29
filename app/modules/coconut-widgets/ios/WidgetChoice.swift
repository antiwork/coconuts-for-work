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
  var accent: String?
  var tiles: [Tile]?
}

// A tile of the first view (lib/data.ts). A snapshot of an older app has none.
struct Tile: Codable, Hashable {
  struct Delta: Codable, Hashable { let text: String; var up, rise: Bool?; var label: String? }
  struct Row: Codable, Hashable {
    let title: String
    var detail, url, due: String?
    var urgent: Bool?
    var id: String { title }
  }
  struct Period: Codable, Hashable { let label: String; var value, unit, note, note_tone: String?; var delta: Delta?; var bars: [Double]? }
  struct Square: Codable, Hashable { let label: String; let value: Int }
  struct Part: Codable, Hashable { let label: String; var value: String?; var level: Double?; var state: String? }
  let kind, label: String
  var value, unit, note, tone, note_tone, empty: String?
  var delta: Delta?
  var bars: [Double]?
  var rows: [Row]?
  var count: Int?
  var tasks: Bool?
  var periods: [Period]?
  var squares: [Square]?
  var text: Bool? // The value is a sentence.
  var before: [Double]? // One for each bar.
  var level: Double? // From 0 to 1, as in a part.
  var parts: [Part]?
}

struct Stock: Codable {
  let company: String
  let as_of: String
  let items: [Item]
  var etag: String? // Of the last answer that a widget read. A list of the app has none.
}

extension Stock {
  init(from decoder: Decoder) throws {
    let all = try decoder.container(keyedBy: CodingKeys.self)
    self.init(company: try all.decode(String.self, forKey: .company), as_of: try all.decode(String.self, forKey: .as_of),
      items: try all.decode([Maybe<Item>].self, forKey: .items).compactMap(\.value), etag: try all.decodeIfPresent(String.self, forKey: .etag))
  }
}

// A widget that this version cannot read is left out, and the others stay.
struct Maybe<Value: Decodable>: Decodable {
  let value: Value?
  init(from decoder: Decoder) throws { value = try? Value(from: decoder) }
}

enum Shelf {
  static func folder() -> URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "CoconutAppGroup") as? String,
          let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    return root.appendingPathComponent("widgets", isDirectory: true)
  }

  // The key that the widgets read the list with. It opens nothing else, and it is not the key of the pairing. The App Group
  // is its access group, so only the app and the extension have it. The part of the address after `#` names the member.
  struct Key: Codable, Equatable { let address, key: String }

  private static var item: [CFString: Any]? {
    (Bundle.main.object(forInfoDictionaryKey: "CoconutAppGroup") as? String).map {
      [kSecClass: kSecClassGenericPassword, kSecAttrService: "coconut-widgets", kSecAttrAccessGroup: $0, kSecUseDataProtectionKeychain: true]
    }
  }

  static func key() -> Key? {
    var found: CFTypeRef?
    guard let item, SecItemCopyMatching(item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found) == errSecSuccess else { return nil }
    return (found as? Data).flatMap { try? JSONDecoder().decode(Key.self, from: $0) }
  }

  static func keep(_ key: Key?) {
    guard let item else { return }
    SecItemDelete(item as CFDictionary)
    guard let data = key.flatMap({ try? JSONEncoder().encode($0) }) else { return }
    SecItemAdd(item.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
  }

  static func stock() -> Stock? { read("widgets.json") }

  static func read<T: Decodable>(_ name: String) -> T? {
    folder().flatMap { try? Data(contentsOf: $0.appendingPathComponent(name)) }.flatMap { try? JSONDecoder().decode(T.self, from: $0) }
  }

  static func write(_ value: some Encodable, _ name: String) {
    guard let folder = folder() else { return }
    try? JSONEncoder().encode(value).write(to: folder.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  static func size(_ family: WidgetFamily) -> String {
    if #available(iOS 27.0, *), family == .systemExtraLargePortrait { return "large" }
    return switch family {
    case .systemSmall: "small"
    case .systemLarge: "large"
    case .accessoryCircular, .accessoryRectangular, .accessoryInline: "lock" // It has no picture of a page.
    default: "medium"
    }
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
  static let first = Thing(id: "first-on-bento", title: "First on my list")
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

  func defaultResult() async -> Thing? { .first }
}

@available(iOS 17.0, *)
struct Choose: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose what it shows"
  static var description = IntentDescription("Choose one of your widgets.")
  @Parameter(title: "Shows") var thing: Thing?
}

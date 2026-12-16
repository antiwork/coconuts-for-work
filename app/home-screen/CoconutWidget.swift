// The Home Screen widget of the iPhone app (docs/app.md, Home Screen widgets). It shows one thing of the bento of the
// member, which the person picks when adding it ("Edit Widget"). The app keeps what each thing shows in the App Group
// (modules/coconut-widgets, lib/home-screen.ts): a page of any HTML as the picture that the Mac drew for this size and
// appearance, anything else as its title and line. The widget never reaches the Mac itself; the app asks iOS to draw it
// again each time it reads the bento. A tap opens the thing in the app.
import AppIntents
import SwiftUI
import WidgetKit

struct Item: Codable, Hashable {
  let id: String
  let kind: String
  let title: String
  let line: String
  let at: String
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

  static func picture(_ item: Item, family: WidgetFamily, dark: Bool) -> UIImage? {
    let size = family == .systemSmall ? "small" : family == .systemLarge ? "large" : "medium"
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
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Thing of the bento"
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

struct Choose: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose what it shows"
  static var description = IntentDescription("One thing of your bento.")
  @Parameter(title: "Shows") var thing: Thing?
}

struct Entry: TimelineEntry {
  let date: Date
  let item: Item?
  let empty: String
}

struct Provider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> Entry {
    Entry(date: .now, item: Item(id: "", kind: "chat", title: "Coconuts", line: "", at: "", url: "coconut://", pictures: [:]), empty: "")
  }

  func snapshot(for configuration: Choose, in context: Context) async -> Entry {
    entry(configuration)
  }

  func timeline(for configuration: Choose, in context: Context) async -> Timeline<Entry> {
    // The app asks for a new timeline each time it reads the bento; nothing here changes on its own.
    Timeline(entries: [entry(configuration)], policy: .never)
  }

  private func entry(_ configuration: Choose) -> Entry {
    guard let stock = Shelf.stock() else { return Entry(date: .now, item: nil, empty: "Open Coconuts once to fill this widget.") }
    guard !stock.company.isEmpty else { return Entry(date: .now, item: nil, empty: "Pair Coconuts to see your widgets.") }
    let chosen = configuration.thing.flatMap { thing in stock.items.first { $0.id == thing.id } }
    if configuration.thing != nil && chosen == nil {
      return Entry(date: .now, item: nil, empty: "This is no longer on your bento. Edit the widget to choose another.")
    }
    guard let item = chosen ?? stock.items.first else { return Entry(date: .now, item: nil, empty: "Your bento is empty.") }
    return Entry(date: .now, item: item, empty: "")
  }
}

struct WidgetView: View {
  let entry: Entry
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    if let item = entry.item, let picture = Shelf.picture(item, family: family, dark: scheme == .dark) {
      Image(uiImage: picture)
        .resizable()
        .scaledToFill()
        .overlay(alignment: .bottomTrailing) {
          time(item).padding(.horizontal, 6).padding(.vertical, 2).background(.ultraThinMaterial, in: Capsule()).padding(8)
        }
    } else if let item = entry.item {
      VStack(alignment: .leading, spacing: 4) {
        Text(item.title).font(.headline).lineLimit(family == .systemSmall ? 3 : 2)
        Text(item.line).font(.subheadline).foregroundStyle(.secondary)
          .lineLimit(family == .systemLarge ? 14 : family == .systemSmall ? 4 : 3)
        Spacer(minLength: 0)
        time(item)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .padding(16)
    } else {
      Text(entry.empty).font(.subheadline).foregroundStyle(.secondary).padding(16)
    }
  }

  @ViewBuilder private func time(_ item: Item) -> some View {
    if let at = Shelf.date(item.at) {
      Text("Updated \(at, style: .relative) ago").font(.caption2).foregroundStyle(.secondary)
    }
  }
}

struct CoconutWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "CoconutWidget", intent: Choose.self, provider: Provider()) { entry in
      WidgetView(entry: entry)
        .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
        .widgetURL(URL(string: entry.item?.url ?? "coconut://"))
    }
    .configurationDisplayName("Coconuts")
    .description("One thing of your bento: a session, a page, the top priority.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    .contentMarginsDisabled()
  }
}

@main
struct CoconutHomeScreen: WidgetBundle {
  var body: some Widget {
    CoconutWidget()
  }
}

import AppIntents
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let item: Item?
  let empty: String
}

struct Provider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> Entry {
    Entry(date: .now, item: Item(id: "", kind: "session", title: "Coconuts", line: "", at: "", url: "coconut://", pictures: [:]), empty: "")
  }

  func snapshot(for configuration: Choose, in context: Context) async -> Entry {
    entry(configuration)
  }

  func timeline(for configuration: Choose, in context: Context) async -> Timeline<Entry> {
    // The app asks for a new timeline each time it reads the list; nothing here changes on its own.
    Timeline(entries: [entry(configuration)], policy: .never)
  }

  private func entry(_ configuration: Choose) -> Entry {
    guard let stock = Shelf.stock() else { return Entry(date: .now, item: nil, empty: "Open Coconuts once to fill this widget.") }
    guard !stock.company.isEmpty else { return Entry(date: .now, item: nil, empty: "Pair Coconuts to see your widgets.") }
    let id = configuration.thing?.session
    let chosen = stock.items.first { $0.id == id }
    if id != nil && chosen == nil {
      return Entry(date: .now, item: nil, empty: "This is no longer in your widgets. Edit the widget to choose another.")
    }
    guard let item = chosen ?? stock.items.first else { return Entry(date: .now, item: nil, empty: "You have no widgets yet.") }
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
          footer(item).padding(.horizontal, 6).padding(.vertical, 3).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 8)).padding(8)
        }
    } else if let item = entry.item {
      VStack(alignment: .leading, spacing: 4) {
        Text(item.title).font(.headline).lineLimit(family == .systemSmall ? 3 : 2)
        Text(item.line).font(.subheadline).foregroundStyle(.secondary)
          .lineLimit(family == .systemLarge ? 14 : family == .systemSmall ? 4 : 3)
        Spacer(minLength: 0)
        footer(item)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .padding(16)
    } else {
      Text(entry.empty).font(.subheadline).foregroundStyle(.secondary).padding(16)
    }
  }

  private func footer(_ item: Item) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      if let caption = item.caption, !caption.isEmpty {
        Text(caption).fontWeight(.medium)
      }
      if let at = Shelf.date(item.at) {
        Text("Updated \(at, style: .relative) ago").foregroundStyle(.secondary)
          .lineLimit(1).minimumScaleFactor(0.7)
      }
    }
    .font(.caption2)
    .layoutPriority(1)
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
    .description("Keep one of your widgets on your Home Screen.")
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

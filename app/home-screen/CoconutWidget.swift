import AppIntents
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let item: Item?
  let empty: String
  // The widgets have a key to read with, and the last tap on the button did not work.
  var live = false, failed = false
}

struct Provider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> Entry {
    Entry(date: .now, item: Self.sample, empty: "")
  }

  func snapshot(for configuration: Choose, in context: Context) async -> Entry {
    let entry = entry(configuration)
    // The gallery shows what the widgets look like, also before the phone has one.
    return context.isPreview && entry.item == nil ? placeholder(in: context) : entry
  }

  // An example, for the gallery. While a widget loads, the system draws gray shapes in the place of its words.
  private static let sample = Item(id: "sample", kind: "session", title: "Finance", line: "", at: "", url: "coconut://", pictures: [:], accent: "blue", tiles: [
    Tile(kind: "hero", label: "Sales · 7 days", value: "$12,480", delta: .init(text: "8%", up: true, rise: true), bars: [6, 9, 7, 11, 10, 13, 15]),
    Tile(kind: "list", label: "Next", rows: [.init(title: "Send the March invoices", detail: "Today"), .init(title: "Approve the new prices", detail: "Friday")]),
  ])

  func timeline(for configuration: Choose, in context: Context) async -> Timeline<Entry> {
    await Reader.shared.read()
    // The app asks for a new timeline each time it saves the list, and the words of the time change: at the first
    // midnight after the update it gets its weekday, and a week later its date. With a key the widget reads again after
    // 30 minutes: 48 reads a day, and WidgetKit gives a widget in use 40 to 70.
    let entry = entry(configuration), calendar = Calendar.current
    let days = entry.item.flatMap { Shelf.date($0.at) }.map { at in
      [1, 7].compactMap { calendar.date(byAdding: .day, value: $0, to: calendar.startOfDay(for: at)) }.filter { $0 > entry.date }
    } ?? []
    return Timeline(entries: [entry] + days.map { Entry(date: $0, item: entry.item, empty: "", live: entry.live, failed: entry.failed) },
      policy: entry.live || entry.item == nil ? .after(entry.date.addingTimeInterval(1800)) : .never)
  }

  private func entry(_ configuration: Choose) -> Entry {
    guard let stock = Shelf.stock() else { return Entry(date: .now, item: nil, empty: "Open Coconuts to see your widgets.") }
    guard !stock.company.isEmpty else { return Entry(date: .now, item: nil, empty: "Sign in to Coconuts to see your widgets.") }
    let id = configuration.thing?.session
    let chosen = stock.items.first { $0.id == id }
    if id != nil && chosen == nil {
      return Entry(date: .now, item: nil, empty: "This is no longer in your widgets. Touch and hold to choose another.")
    }
    guard let item = chosen ?? stock.items.first else { return Entry(date: .now, item: nil, empty: "You have no widgets yet.") }
    return Entry(date: .now, item: item, empty: "", live: Shelf.key() != nil, failed: Tried.last?.failed == true)
  }
}

struct WidgetView: View {
  let entry: Entry
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    if let item = entry.item, item.tiles?.isEmpty != false, let picture = Shelf.picture(item, family: family, dark: scheme == .dark) {
      Image(uiImage: picture)
        .resizable()
        .scaledToFill()
        .overlay(alignment: .bottomTrailing) {
          words(item).padding(.horizontal, 6).padding(.vertical, 3).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 8)).padding(8)
        }
    } else if let item = entry.item {
      VStack(alignment: .leading, spacing: 6) {
        Group {
          if item.tiles?.isEmpty == false { TileFace(item: item, family: family) } else { text(item) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        HStack(spacing: 8) {
          words(item).invalidatableContent()
          Spacer(minLength: 0)
          if entry.live && family != .systemSmall {
            Button(intent: Refresh()) {
              Image(systemName: "arrow.clockwise").font(.footnote.weight(.semibold)).foregroundStyle(Paint.soft)
                .frame(width: 36, height: 36).contentShape(Rectangle())
            }
            .buttonStyle(.plain).invalidatableContent().accessibilityLabel("Refresh").padding(-10)
          }
        }
      }
      .padding(16)
    } else {
      Text(entry.empty).font(.subheadline).foregroundStyle(.secondary).padding(16)
    }
  }

  private func text(_ item: Item) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(item.title).font(.headline).lineLimit(family == .systemSmall ? 3 : 2)
      Text(item.line).font(.subheadline).foregroundStyle(.secondary)
        .lineLimit(family == .systemLarge ? 14 : family == .systemSmall ? 4 : 3)
    }
  }

  // One line. In a narrow place the title goes first, then the other words. The time and the sign of a failed update stay.
  private func words(_ item: Item) -> some View {
    let caption = entry.failed ? "Could not refresh" : item.caption ?? "", sign = caption.isEmpty || caption == "Refreshing…" ? "" : "!\u{a0}"
    let label = item.tiles?.first?.label, title = family == .systemSmall || label == nil || label == item.title ? "" : item.title
    let time = Shelf.date(item.at).map(time) ?? "", updated = time.isEmpty ? "" : "Updated \(time)"
    let lines = [[title, caption, updated], [caption, updated], [sign + updated], [sign + time]].map { $0.filter { !$0.isEmpty }.joined(separator: " · ") }
    return ViewThatFits(in: .horizontal) { ForEach(Array(lines.enumerated()), id: \.offset) { Text($0.element) } }
      .font(.footnote).foregroundStyle(Paint.soft).lineLimit(1)
  }

  // The words stay true until the next entry of the timeline.
  private func time(_ at: Date) -> String {
    let days = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: at), to: entry.date).day ?? 0
    return at.formatted(days < 1 ? .dateTime.hour().minute() : days < 7 ? .dateTime.weekday().hour().minute() : .dateTime.month().day())
  }
}

struct CoconutWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "CoconutWidget", intent: Choose.self, provider: Provider()) { entry in
      WidgetView(entry: entry)
        .dynamicTypeSize(.large ... .accessibility1) // Above it, words lie on each other. The app shows all of it larger.
        .containerBackground(for: .widget) { Paint.card }
        .widgetURL(URL(string: entry.item?.url ?? "coconut://"))
    }
    .configurationDisplayName("Coconuts")
    .description("See your company’s numbers and what needs you at a glance.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    .contentMarginsDisabled()
    .asking()
  }
}

private extension WidgetConfiguration {
  // iOS 18 asks what a new widget shows. Before that, a person sets it with Edit Widget.
  func asking() -> some WidgetConfiguration {
    if #available(iOS 18.0, *) { return promptsForUserConfiguration() } else { return self }
  }
}

@main
struct CoconutHomeScreen: WidgetBundle {
  var body: some Widget {
    CoconutWidget()
  }
}

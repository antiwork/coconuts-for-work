import AppIntents
import SwiftUI
import WidgetKit

struct Entry: TimelineEntry {
  let date: Date
  let item: Item?
  let empty: String
  // The widgets have a key to read with, and the last tap on Refresh did not work, or brought nothing newer for this widget.
  var live = false, failed = false, same = false
  var turn = Turn()

  var tasks: Tile? { item?.tiles?.first.flatMap { $0.tasks == true ? $0 : nil } }
  var open: [Tile.Row] { tasks?.rows ?? [] }
  // The server sends the first rows only, and counts all of them.
  var more: Int { max(0, (tasks?.count ?? 0) - open.count) }
  var left: Int { open.count + more }

  // The words of the day of a row, as `dueOf` of lib/data.ts has them.
  struct Due { let state, long, short, name, number, below: String }
  func due(_ row: Tile.Row) -> Due? {
    guard let day = row.due.flatMap(Self.day) else { return nil }
    let left = Self.days(date, day)
    // Below the number stands the month when the weekday alone could mean another day.
    return Due(state: left < 0 ? "Late" : left < 2 ? "Due soon" : "", long: day.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()),
      short: day.formatted(.dateTime.month(.abbreviated).day()), name: day.formatted(.dateTime.weekday(.abbreviated)), number: day.formatted(.dateTime.day()), below: day.formatted(left < 0 || left > 27 ? .dateTime.month(.abbreviated) : .dateTime.weekday(.abbreviated)))
  }
  static var calendar: Calendar { Calendar(identifier: .gregorian) } // Not kept, because the person can go to another time zone.
  // A day is its noon. Where the clock changes at midnight, one midnight a year does not exist, and a day would be lost.
  static func day(_ text: String) -> Date? {
    let parts = text.split(separator: "-").compactMap { Int($0) }
    return parts.count == 3 ? calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)) : nil
  }
  static func days(_ from: Date, _ to: Date) -> Int {
    let calendar = calendar, noons = [from, to].map { calendar.date(bySettingHour: 12, minute: 0, second: 0, of: $0) ?? $0 }
    return calendar.dateComponents([.day], from: noons[0], to: noons[1]).day ?? 0
  }

  // What is left on a locked phone when the person hides widgets there: the name. No value is in it, for the eye or for VoiceOver.
  var shut: Entry {
    Entry(date: date, item: item.map { Item(id: $0.id, kind: $0.kind, title: $0.title, line: "Hidden while locked", at: $0.at, url: $0.url, pictures: [:]) }, empty: empty)
  }
}

extension WidgetFamily {
  // The extra large size of an iPhone, which is new in iOS 27.
  var tall: Bool { if #available(iOS 27.0, *) { self == .systemExtraLargePortrait } else { false } }

  static var all: [WidgetFamily] {
    var all: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline]
    if #available(iOS 27.0, *) { all.insert(.systemExtraLargePortrait, at: 3) }
    return all
  }
}

struct Provider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> Entry {
    Entry(date: .now, item: Self.sample(context.family), empty: "")
  }

  func snapshot(for configuration: Choose, in context: Context) async -> Entry {
    var entry = entry(configuration, context)
    guard context.isPreview else { return entry }
    // The gallery shows what the widgets look like, also before the phone has one: the first page, and no sign of a failed update.
    (entry.turn, entry.failed, entry.same) = (Turn(), false, false)
    return entry.item == nil ? placeholder(in: context) : entry
  }

  // An example for each size, for the gallery. While a widget loads, the system draws gray shapes in the place of its words.
  static func sample(_ family: WidgetFamily) -> Item {
    func row(_ title: String, _ detail: String, in days: Int? = nil) -> Tile.Row {
      let day = days.map { Date.now.addingTimeInterval(Double($0) * 86400) }
      return Tile.Row(title: title, detail: detail, due: day?.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day()))
    }
    func item(_ title: String, _ accent: String, _ tiles: [Tile]) -> Item {
      Item(id: "sample", kind: "session", title: title, line: "", at: Date.now.formatted(.iso8601), url: "coconut://", pictures: [:], accent: accent, tiles: tiles)
    }
    func period(_ days: Int, _ value: String, _ change: String, _ bars: [Double]) -> Tile.Period {
      Tile.Period(label: "\(days) days", value: value, delta: .init(text: change, up: true, rise: true, label: "on the \(days) days before"), bars: bars)
    }
    switch family {
    case .systemMedium, .accessoryRectangular:
      let month: [Double] = (0..<30).map { (day: Int) -> Double in Double(1300 + day * 20 + (day % 7) * 60) }
      let periods = [period(7, "$12,480", "8%", [1520, 1710, 1480, 1890, 1760, 1930, 2190]), period(30, "$51,200", "5%", month)]
      return item("Finance", "green", [Tile(kind: "hero", label: "Sales", periods: periods)])
    case .systemLarge:
      let squares = [Tile.Square(label: "Review", value: 7), Tile.Square(label: "In work", value: 5), Tile.Square(label: "Shipped", value: 12)]
      let rows = [row("Keep the cart after sign-in", "6 days"), row("Faster search on the home page", "3 days"), row("Invoices as PDF", "2 days")]
      return item("Product", "blue", [Tile(kind: "hero", label: "to review", value: "7", note: "Oldest: 6 days", squares: squares), Tile(kind: "list", label: "Oldest first", rows: rows)])
    default:
      let rows = [
        row("Approve the spring email", "Can the spring email go out?", in: 1), row("Review the refund text", "Is the new refund text clear?", in: 2),
        row("Choose the March price", "Do we keep the price at $12?", in: 5), row("Sign the office lease", "Do we renew for one year?", in: 7),
        row("Pick the new logo", "Which of the two logos?"), row("Choose a printer", "Who prints the new shirts?"), row("Review the help page", "Are the refund steps clear?"),
      ]
      return item("Needs me", "", [Tile(kind: "list", label: "Needs me", rows: rows, tasks: true)])
    }
  }

  func timeline(for configuration: Choose, in context: Context) async -> Timeline<Entry> {
    // iOS asks again after each tap on a button. The person waits for that one, so it does not wait for the network.
    if abs(Turns.kept.at.timeIntervalSinceNow) > 5 { await Reader.shared.read() }
    // The app asks for a new timeline each time it saves the list, and some words change at a midnight: a task becomes due
    // soon a day before its date and late a day after it, and the time of the update gets its weekday, and a week later its date.
    // With a key the widget reads again after 30 minutes: 48 reads a day, and WidgetKit gives a widget in use 40 to 70.
    let entry = entry(configuration, context), calendar = Entry.calendar
    func midnights(_ day: Date, _ after: [Int]) -> [Date] { after.compactMap { calendar.date(byAdding: .day, value: $0, to: day) }.map(calendar.startOfDay) }
    var changes = entry.open.compactMap { $0.due.flatMap(Entry.day) }.flatMap { midnights($0, [-1, 1]) }
    if let at = entry.item.flatMap({ Shelf.date($0.at) }) { changes += midnights(at, [1, 7]) }
    // iOS draws all the entries before it shows the first one and takes another tap, so there are only two more. It asks again after them.
    let coming = Set(changes.filter { $0 > entry.date }).sorted(), later = coming.prefix(2)
    // The clock of the phone can go back, so a read is never later than now.
    let next = max(entry.date.addingTimeInterval(60), min(entry.date, Tried.last?.at ?? entry.date).addingTimeInterval(1800))
    return Timeline(entries: [entry] + later.map {
      Entry(date: $0, item: entry.item, empty: "", live: entry.live, failed: entry.failed, same: entry.same, turn: entry.turn)
    }, policy: entry.live || entry.item == nil ? .after(next) : later.count < coming.count ? .atEnd : .never)
  }

  private func entry(_ configuration: Choose, _ context: Context) -> Entry {
    guard let stock = Shelf.stock() else { return Entry(date: .now, item: nil, empty: "Open Coconuts to see your widgets.") }
    guard !stock.company.isEmpty else { return Entry(date: .now, item: nil, empty: "Sign in to Coconuts to see your widgets.") }
    let id = configuration.thing?.session
    let chosen = stock.items.first { $0.id == id }
    if id != nil && chosen == nil {
      return Entry(date: .now, item: nil, empty: "This is no longer in your widgets. Touch and hold to choose another.")
    }
    guard let item = chosen ?? stock.items.first else { return Entry(date: .now, item: nil, empty: "You have no widgets yet.") }
    let tried = Tried.last
    return Entry(date: .now, item: item, empty: "", live: Shelf.key() != nil, failed: tried?.failed == true, same: tried?.same == item.id, turn: Turns.kept.of(item, "\(context.family)"))
  }
}

struct WidgetView: View {
  let entry: Entry
  let family: WidgetFamily
  @Environment(\.colorScheme) private var scheme
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.redactionReasons) private var reasons

  var body: some View {
    let locked = reasons.contains(.privacy), entry = locked ? entry.shut : entry, paint = mode != .fullColor ? .plain : Paint(Paint.name(entry.item))
    Group {
      if [.accessoryCircular, .accessoryRectangular, .accessoryInline].contains(family) { LockFace(entry: entry, family: family) } else { face(entry, paint) }
    }
    .privacySensitive(!locked)
    // Above it, words lie on each other. In a small or medium widget the small words would take the room of the main thing sooner.
    .dynamicTypeSize(.large ... (family == .systemSmall || family == .systemMedium ? .xxLarge : .accessibility1))
  }

  @ViewBuilder private func face(_ entry: Entry, _ paint: Paint) -> some View {
    if let item = entry.item, item.tiles?.isEmpty != false, let picture = Shelf.picture(item, family: family, dark: scheme == .dark) {
      Image(uiImage: picture)
        .resizable()
        .scaledToFill()
        .overlay(alignment: .bottomTrailing) {
          LastLine(entry: entry, item: item, small: family == .systemSmall, paint: paint, button: false)
            .padding(.horizontal, 6).padding(.vertical, 3).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 8)).padding(8)
        }
    } else if let item = entry.item, item.tiles?.isEmpty == false {
      TileFace(entry: entry, item: item, family: family, paint: paint).padding(16)
    } else if let item = entry.item {
      VStack(alignment: .leading, spacing: 4) {
        let large = family == .systemLarge || family.tall
        Text(item.title).set(family == .systemSmall ? 20 : 28, .bold).foregroundStyle(paint.ink).lineLimit(family == .systemSmall ? 3 : 2)
        Text(item.line).set(Scale.note).foregroundStyle(paint.soft)
          .lineLimit(family == .systemSmall ? 4 : large ? 10 : 3)
        Spacer(minLength: 0)
        LastLine(entry: entry, item: item, small: family == .systemSmall, paint: paint)
      }
      .frame(maxWidth: .infinity, alignment: .leading).padding(16)
    } else {
      Text(entry.empty).set(Scale.row).foregroundStyle(paint.soft).frame(maxWidth: .infinity, alignment: .leading).padding(16)
    }
  }
}

// The name of the widget, when it last refreshed, and the button to refresh it. In a narrow place the title goes first, then
// the other words. The words of a failed update stay.
struct LastLine: View {
  let entry: Entry
  let item: Item
  let small: Bool
  let paint: Paint
  var button = true

  var body: some View {
    HStack(spacing: 8) {
      ViewThatFits(in: .horizontal) { ForEach(Array(lines.enumerated()), id: \.offset) { Text($0.element) } }
        .font(.footnote).foregroundStyle(paint.soft).lineLimit(1).minimumScaleFactor(0.8).invalidatableContent().accessibilityElement(children: .ignore).accessibilityLabel(lines[0])
      Spacer(minLength: 0)
      if button && entry.live {
        Button(intent: Refresh(item)) {
          Image(systemName: "arrow.clockwise").font(.footnote.weight(.semibold)).foregroundStyle(paint.strong)
            .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain).invalidatableContent().accessibilityLabel("Refresh").padding(-10).padding(.trailing, -2) // The sign ends at the edge.
      }
    }
  }

  private var lines: [String] {
    let caption = entry.failed ? "Could not refresh" : item.caption ?? ""
    let label = item.tiles?.isEmpty != false && item.pictures.isEmpty ? item.title : item.tiles?.first?.label, title = small || ("\(label ?? "") ".hasPrefix("\(item.title) ") && entry.tasks == nil) ? "" : item.title // A name that stands above it already goes.
    let time = Shelf.date(item.at).map(time) ?? "", updated = time.isEmpty ? "" : "\(entry.same ? "Nothing new since" : "Updated") \(time)"
    // A small widget has only the time, as every size has it at the same place.
    return (small ? entry.same && caption.isEmpty ? [[updated], ["Nothing new"]] : [[caption, time], [caption], [entry.failed ? "Not updated" : time]] : [[title, caption, updated], [caption, updated], [caption], [updated], [time]]).map { $0.filter { !$0.isEmpty }.joined(separator: " · ") }.filter { !$0.isEmpty }
  }

  // The words stay true until the next entry of the timeline.
  private func time(_ at: Date) -> String {
    let days = Entry.days(at, entry.date)
    return at.formatted(days < 1 ? .dateTime.hour().minute() : days < 7 ? .dateTime.weekday().hour().minute() : .dateTime.month().day())
  }
}

// The system gives the size of the widget and of its text only to a view inside it.
private struct Placed: View {
  let entry: Entry
  @Environment(\.widgetFamily) private var family
  var body: some View {
    WidgetView(entry: entry, family: family)
  }
}

struct CoconutWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "CoconutWidget", intent: Choose.self, provider: Provider()) { entry in
      Placed(entry: entry)
        .containerBackground(for: .widget) { Paint(Paint.name(entry.item)).ground }
        .widgetURL(URL(string: entry.item?.url ?? "coconut://"))
    }
    .configurationDisplayName("Coconuts")
    .description("See your company’s numbers and what needs you at a glance.")
    .supportedFamilies(WidgetFamily.all)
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

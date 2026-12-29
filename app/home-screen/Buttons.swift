import AppIntents

// The page and the period that a person chose in a widget. Each size keeps its own, because a page of a large one holds more rows.
struct Turn: Codable, Hashable {
  var page = 0
  var period: String?
  var rows: [String] = [] // The rows at that time.
}

struct Turns: Codable {
  var at = Date.distantPast // The last tap on a button.
  var all: [String: Turn] = [:]
  static var kept: Turns { Shelf.read("turns.json") ?? Turns() }

  // With a row that was not there before, the widget starts at page 1 again. A row that went does not change the page.
  func of(_ item: Item, _ size: String) -> Turn {
    var turn = all["\(size)/\(item.id)"] ?? Turn()
    let rows = (item.tiles ?? []).flatMap { ($0.rows ?? []).map(\.id) }
    if !Set(rows).isSubset(of: turn.rows) { turn.page = 0 }
    turn.rows = rows
    return turn
  }

  // Only the extension writes this file. On the main actor two fast taps come one after the other, so both count.
  @MainActor static func change(_ widget: String, _ size: String, _ change: (inout Turn) -> Void) {
    let items = Shelf.stock()?.items ?? []
    guard let item = items.first(where: { $0.id == widget }) else { return }
    var turns = kept, turn = turns.of(item, size)
    change(&turn)
    turns.all["\(size)/\(widget)"] = turn
    turns.all = turns.all.filter { one in items.contains { one.key.hasSuffix("/" + $0.id) } } // A widget that left the list goes.
    turns.at = .now
    Shelf.write(turns, "turns.json")
  }
}

// The buttons run in the extension with no network, and the app stays closed. iOS draws the widget again after each tap.
struct TurnPage: AppIntent {
  static var title: LocalizedStringResource = "Turn the page"
  static var isDiscoverable = false
  @Parameter(title: "Widget") var widget: String
  @Parameter(title: "Size") var size: String
  @Parameter(title: "Step") var step: Int
  @Parameter(title: "Pages") var pages: Int

  init() {}
  init(_ widget: String, _ size: String, step: Int, pages: Int) { (self.widget, self.size, self.step, self.pages) = (widget, size, step, pages) }

  func perform() async -> some IntentResult {
    // A step and not a page, so two fast taps turn two pages.
    await Turns.change(widget, size) { $0.page = max(0, min(pages - 1, min($0.page, pages - 1) + step)) }
    return .result()
  }
}

struct TurnPeriod: AppIntent {
  static var title: LocalizedStringResource = "Choose the period"
  static var isDiscoverable = false
  @Parameter(title: "Widget") var widget: String
  @Parameter(title: "Size") var size: String
  @Parameter(title: "Period") var period: String

  init() {}
  init(_ widget: String, _ size: String, _ period: String) { (self.widget, self.size, self.period) = (widget, size, period) }

  func perform() async -> some IntentResult {
    await Turns.change(widget, size) { $0.period = period }
    return .result()
  }
}

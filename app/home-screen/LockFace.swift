import SwiftUI
import WidgetKit

// The Lock Screen. iOS removes the colour there, so weight and opacity alone set the order. All lines have one size.
struct LockFace: View {
  let entry: Entry
  let family: WidgetFamily

  private var lead: Tile? { entry.item?.tiles?.first?.at(nil) }
  private var counted: Bool { lead?.kind == "list" || lead?.squares != nil }
  // "To review" is a name, and in "7 to review" it is a part of a sentence. A name such as "PRs open" keeps its letters.
  private func small(_ words: String) -> String {
    words.dropFirst().first?.isUppercase == true ? words : words.prefix(1).lowercased() + words.dropFirst()
  }

  // The main number, and the same one shorter: "$12,480" and "$12K".
  private var value: String {
    guard let lead else { return "" }
    return entry.tasks != nil ? "\(entry.left)" : lead.kind == "list" ? "\(lead.count ?? lead.rows?.count ?? 0)" : lead.value.flatMap { $0.isEmpty ? nil : $0 } ?? "—"
  }
  // "5 of 8" and "9 sessions": the unit is a part of what the number says.
  private func whole(_ value: String) -> String { [value, entry.tasks == nil && lead?.kind != "list" ? lead?.unit ?? "" : ""].filter { !$0.isEmpty }.joined(separator: " ") }
  private var short: String {
    guard let parts = value.wholeMatch(of: /([^\d.,]{0,3})(\d[\d,]*(?:\.\d+)?)(\D{0,2})/), let number = Double(parts.2.replacing(",", with: "")), number >= 10_000, parts.3.isEmpty else { return value }
    let (size, letter) = number >= 999_500_000 ? (1e9, "B") : number >= 999_500 ? (1e6, "M") : (1e3, "K"), part = number / size
    return parts.1 + part.formatted(.number.precision(.fractionLength(part < 9.95 ? 0...1 : 0...0)).locale(Locale(identifier: "en_US"))) + letter + parts.3
  }

  private var name: String {
    let label = entry.item?.tiles?.first?.name(with: false) ?? ""
    return label.isEmpty ? entry.item?.title ?? "Coconuts" : label
  }
  // The name with fewer words, for a place that is too narrow: "Goal of March" and then "Goal".
  private func shorter(_ name: String) -> [String] {
    let words = name.split(separator: " ").map(String.init)
    return (1..<max(1, words.count)).reversed().map { most in
      var left = Array(words.prefix(most))
      while left.count > 1, let last = left.last, last.count < 5, !last.first!.isUppercase { left.removeLast() }
      return left.joined(separator: " ")
    }
  }
  // A sentence that ends at a word, the longest first.
  private func cuts(_ words: String) -> [String] {
    let parts = words.split(separator: " ")
    return (1..<max(1, parts.count)).reversed().map { parts.prefix($0).joined(separator: " ") + "…" }
  }
  private var change: String? {
    if lead?.note_tone == "bad", lead?.note?.isEmpty == false, lead?.delta?.up == true { return nil } // The bad news goes first.
    return lead?.delta.map { "\($0.rise ?? $0.up ?? false ? "↑" : "↓")\u{a0}\($0.text)" }
  }
  private var period: String? { lead?.periods?.first?.label }
  private var need: String { entry.left == 1 ? "needs you" : "need you" }

  var body: some View {
    Group {
      switch family {
      case .accessoryInline: inline
      case .accessoryCircular: circle
      default: lines.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      }
    }
  }

  // MARK: Beside the date

  private var inline: some View {
    let phrases = entry.item == nil ? [entry.empty] : lead == nil ? [entry.item!.title]
      : entry.tasks != nil ? [entry.left == 0 ? lead!.none("Nothing to do") : "\(value) \(need)"]
      : counted ? ["\(value) \(small(name))", "\(value) \(name.split(separator: " ").first.map { small(String($0)) } ?? "")"]
      : [[name, whole(value), change ?? ""], [name, whole(value)], [name, value], [name, short], [short]].map { $0.filter { !$0.isEmpty }.joined(separator: " ") }
    let all = phrases + (lead?.text == true ? cuts(value) : [])
    return ViewThatFits(in: .horizontal) { ForEach(Array(all.enumerated()), id: \.offset) { Text($0.element) } }
  }

  // MARK: The circle

  private var circle: some View {
    ZStack {
      AccessoryWidgetBackground()
      if let level = lead?.level {
        Gauge(value: min(1, max(0, level))) {} currentValueLabel: { Text(lead?.unit.flatMap { $0.hasPrefix("of ") ? "\(short)/\($0.dropFirst(3))" : nil } ?? short).font(.system(size: 18, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.5) }.gaugeStyle(.accessoryCircularCapacity)
      } else if let item = entry.item, lead == nil || lead?.text == true {
        // A sentence has no room here, and a part of one says something else. So the circle has the name.
        Text(lead == nil ? item.title : name).font(.system(size: 13, weight: .semibold)).multilineTextAlignment(.center).lineLimit(3).minimumScaleFactor(0.85).padding(.horizontal, 6)
      } else if let word = words.first(where: fits) ?? shorter(words.last ?? "").first(where: fits) {
        VStack(spacing: 0) {
          Text(short).font(.system(size: 22, weight: .semibold)).tracking(-0.5).minimumScaleFactor(0.5).frame(height: 24).contentTransition(.numericText())
          Text(word).font(.system(size: wide(word, 12) <= Self.chord ? 12 : 11)).fixedSize()
        }
        .lineLimit(1).padding(.horizontal, 4)
      } else {
        Text(lead == nil ? "–" : short).font(.system(size: 22, weight: .semibold)).minimumScaleFactor(0.5).lineLimit(1).padding(.horizontal, 5)
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(entry.item == nil ? entry.empty : entry.tasks != nil ? "\(value) \(need)" : counted ? "\(value) \(small(name))" : [name, value, period ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
  }

  // One short word below the number, the best first. The first that fits stands there.
  private var words: [String] {
    guard let lead else { return [] }
    if entry.tasks != nil { return [need, "open"] }
    return [counted ? nil : period, counted ? small(name) : name, lead.unit, lead.squares?.first?.label].compactMap { $0 }.filter { !$0.isEmpty }
      + [counted ? small(name) : name]
  }
  // iOS gives the circle 58 points. This is how wide it is where the word stands.
  private static let chord: CGFloat = 49
  private func fits(_ word: String) -> Bool { wide(word, 11) <= Self.chord }
  private func wide(_ text: String, _ points: CGFloat) -> CGFloat {
    ceil((text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: points)]).width)
  }

  // MARK: Three lines

  @ViewBuilder private var lines: some View {
    if let item = entry.item, let lead {
      if entry.tasks != nil {
        if let row = entry.open.first { task(row) } else {
          VStack(alignment: .leading, spacing: 0) { first(name, nil); plain(entry.more > 0 ? "\(entry.more) more" : lead.none("Nothing to do")); updated(item) }
        }
      } else {
        // The change and the period, or the note, or the first row. What is left of the note comes after it.
        let changed = change.map { change in change + (period.map { ($0.first?.isNumber == true ? " in " : " · ") + $0 } ?? lead.delta?.label.map { $0.isEmpty ? "" : " " + $0 } ?? "") }
        let list = lead.kind == "list", row = list ? Tile.Row.chosen(lead.rows ?? [], 1).first : nil
        let part = lead.parts.flatMap { Tile.Part.chosen($0, 1).first }.map { [$0.label, $0.value ?? $0.word].filter { !$0.isEmpty }.joined(separator: " · ") }
        let note = lead.note, warned = lead.note_tone == "bad"
        let said = [warned ? note : nil, part, changed, list ? row?.title ?? lead.none("Nothing yet") : nil, row?.detail, warned ? nil : note, changed == nil ? period : nil, !list ? item.tiles!.dropFirst().first.flatMap { $0.kind == "list" ? Tile.Row.chosen($0.rows ?? [], 1).first?.title : [$0.label, $0.value ?? "", $0.unit ?? ""].filter { !$0.isEmpty }.joined(separator: " ") } : nil]
          .compactMap { $0 }.filter { !$0.isEmpty }
        let bars = lead.squares == nil && lead.bars?.contains { $0 != 0 } == true ? lead.bars : nil, squares = lead.squares?.first.flatMap { $0.value > 0 ? $0.value : nil }
        if lead.text == true {
          sentence(name, value, item)
        } else if lead.level != nil || bars != nil || squares != nil {
          VStack(alignment: .leading, spacing: 0) {
            first(name, value)
            if let line = said.first { plain(line) }
            if let level = lead.level {
              Meter(level: level, high: 8, paint: .plain).padding(.top, 6)
            } else if let bars {
              Chart(bars: bars.suffix(14), paint: .plain).frame(height: 15).padding(.top, 3)
            } else if let squares {
              Squares(count: min(squares, 30), most: squares > 12 ? 7 : 10, room: 148, color: .primary).padding(.top, squares > 12 ? 2 : 5)
            }
          }
        } else {
          // Words that need two lines take the place of the third one.
          ViewThatFits(in: .horizontal) {
            VStack(alignment: .leading, spacing: 0) {
              first(name, value)
              if let line = said.first { Text(line).font(Self.body).lineLimit(1) }
              if said.count > 1 { plain(said[1]).opacity(0.8) } else { updated(item) }
            }
            two(first(name, value), said.first ?? "")
          }
        }
      }
    } else if let item = entry.item {
      two([item.title] + shorter(item.title), item.line)
    } else {
      Text(entry.empty).font(Self.body).lineLimit(3).minimumScaleFactor(0.8)
    }
  }

  // `body` has 16 points here. `Font.scaled` is no use: iOS measures it at one size and draws it at another, and a second line was lost.
  static let body = Font.body, less = Font.system(size: 13.5)

  // "Sales · $12,480", and "7 to review" for a name that is the end of a sentence. The name can lose its end, and the number never.
  private func first(_ name: String, _ value: String?) -> some View {
    let values = value.map { [whole($0), short] } ?? [], ends = name.first?.isLowercase == true
    let said = values.isEmpty ? [name] + shorter(name) : ends ? values.map { "\($0) \(name)" } + [values[1]] : ([name] + shorter(name)).flatMap { one in values.map { "\(one) · \($0)" } }
    return ViewThatFits(in: .horizontal) {
      ForEach(Array(said.enumerated()), id: \.offset) { Text($0.element) }
      Text(said.last!).minimumScaleFactor(0.7)
    }
    .font(.headline).lineLimit(1).widgetAccentable().modifier(Yields()).accessibilityElement(children: .ignore).accessibilityLabel([name, value ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
  }

  // One line: smaller down to 85 %, and then it ends at a word.
  private func plain(_ words: String) -> some View {
    ViewThatFits(in: .horizontal) {
      Text(words).font(Self.body)
      Text(words).font(Self.less)
      ForEach(Array(cuts(words).enumerated()), id: \.offset) { Text($0.element).font(Self.less) }
      Text(words).font(Self.less)
    }
    .lineLimit(1).modifier(Yields()).accessibilityElement(children: .ignore).accessibilityLabel(words)
  }

  @ViewBuilder private func updated(_ item: Item) -> some View {
    if let at = Shelf.date(item.at) {
      let today = Entry.calendar.isDate(at, inSameDayAs: entry.date)
      plain("Updated \(at.formatted(today ? .dateTime.hour().minute() : .dateTime.month().day()))").opacity(0.8)
    }
  }

  // A short act has the name above it and its day below. A long act takes two lines, and its day stands above it.
  private func task(_ row: Tile.Row) -> some View {
    let due = entry.due(row), day = due?.long ?? "No date", state = due.map { $0.state.isEmpty ? "" : $0.state + " · " } ?? "", date = due?.short ?? day
    return ViewThatFits(in: .horizontal) {
      VStack(alignment: .leading, spacing: 0) { first(name, value); Text(row.title).font(Self.body).lineLimit(1); Text(state + day).font(Self.body).lineLimit(1).opacity(0.8) }
      two([state + day, state + date, date], row.title)
    }
  }

  // A sentence has the name of the tile above it, and the note below it when it needs only one line.
  private func sentence(_ name: String, _ words: String, _ item: Item) -> some View {
    ViewThatFits(in: .horizontal) {
      VStack(alignment: .leading, spacing: 0) { first(name, nil); Text(words).font(Self.body).lineLimit(1); if let note = lead?.note { plain(note).opacity(0.8) } else { updated(item) } }
      two([name] + shorter(name), words)
    }
  }

  // `above`: the first that fits, because all the lines have one size.
  private func two(_ above: [String], _ words: String) -> some View {
    two(ViewThatFits(in: .horizontal) { ForEach(Array(above.enumerated()), id: \.offset) { Text($0.element) } }.font(.headline).lineLimit(1).widgetAccentable(), words)
  }
  private func two(_ above: some View, _ words: String) -> some View {
    VStack(alignment: .leading, spacing: -1) { // One point less, so three lines of full size have room in the 58 points.
      above.layoutPriority(1)
      ViewThatFits(in: .vertical) {
        Text(words).font(Self.body)
        Text(words).font(Self.less)
        ForEach(Array(cuts(words).enumerated()), id: \.offset) { Text($0.element).font(Self.less) }
      }
      .accessibilityLabel(words)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

// A line that can get shorter by itself says nothing about whether all the lines fit.
private struct Yields: ViewModifier {
  func body(content: Content) -> some View { content.frame(minWidth: 0, idealWidth: 0, maxWidth: .infinity, alignment: .leading) }
}

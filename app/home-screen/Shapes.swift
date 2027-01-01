import SwiftUI
import WidgetKit

// The drawings of a tile. Each one says its values to VoiceOver, or the words beside it do.

// One square is one thing. Many of them stand in two rows.
struct Squares: View {
  let count: Int
  let most, room: CGFloat
  let color: Color

  var body: some View {
    let rows = count > 12 ? 2 : 1, across = max(1, (count + rows - 1) / rows), side = min(most, (room + 3) / CGFloat(across) - 3)
    VStack(alignment: .leading, spacing: 3) {
      ForEach(0..<rows, id: \.self) { row in
        HStack(spacing: 3) { ForEach(0..<min(across, max(0, count - row * across)), id: \.self) { _ in Rectangle().fill(color).frame(width: side, height: side) } }
      }
    }
    .widgetAccentable().accessibilityHidden(true)
  }
}

// The newest bar is the last and the strongest. With the values of the periods before, all the new bars are strong and each has
// the old one at its left. They stand on a line at zero, and one below zero hangs from it.
struct Chart: View {
  let bars: [Double]
  var before: [Double]?
  var gap: CGFloat = 5
  let paint: Paint

  var body: some View {
    GeometryReader { frame in
      let all = bars + (before ?? []), low = min(all.min()!, 0), top = max(all.max()!, low < 0 ? 0 : 1e-9), high = frame.size.height - 1, scale = high / (top - low)
      HStack(alignment: .top, spacing: gap) {
        ForEach(Array(bars.enumerated()), id: \.offset) { i, value in
          HStack(alignment: .top, spacing: 1.5) {
            if let before { bar(before[i], false, top, scale, high) }
            bar(value, before != nil || i == bars.count - 1, top, scale, high)
          }
        }
      }
      .overlay(alignment: .top) { Rectangle().fill(paint.rest).frame(height: 1).offset(y: top * scale) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Chart of \(bars.count) values. The newest is \(bars.last!.formatted())\(before.map { ", and before it was \($0.last!.formatted())" } ?? ""). The highest is \(bars.max()!.formatted()) and the lowest \(bars.min()!.formatted()).")
  }

  private func bar(_ value: Double, _ strong: Bool, _ top: Double, _ scale: Double, _ high: CGFloat) -> some View {
    Rectangle().fill(strong ? paint.strong : paint.rest).widgetAccentable(strong)
      .frame(height: max(2, abs(value) * scale)).padding(.top, min(high - 2, (top - max(value, 0)) * scale))
  }
}

// How full a thing is, from 0 to 1.
struct Meter: View {
  let level: Double
  let high: CGFloat
  let paint: Paint
  var bad = false

  var body: some View {
    Rectangle().fill(paint.track).frame(height: high)
      .overlay(alignment: .leading) { GeometryReader { Rectangle().fill(bad ? paint.bad : paint.strong).frame(width: $0.size.width * min(1, max(0, level))) }.widgetAccentable() }
      .accessibilityElement(children: .ignore).accessibilityLabel("\(Int((level * 100).rounded())) percent full")
  }
}

extension Tile.Part {
  var word: String { ["good": "Up", "bad": "Failed", "done": "Done", "now": "Doing", "todo": "To do"][state ?? ""] ?? "" }

  // When not all of them fit, a fault stands first and what is done last, and the given order stays inside each of them.
  static func chosen(_ parts: [Tile.Part], _ most: Int) -> [Tile.Part] {
    func rank(_ part: Tile.Part) -> Int { ["bad": 0, "now": 1, "todo": 2, "done": 4][part.state ?? ""] ?? 3 }
    return parts.count <= most ? parts : parts.indices.sorted { (rank(parts[$0]), $0) < (rank(parts[$1]), $1) }.prefix(most).map { parts[$0] }
  }
}

// What a number is made of. Each part has one line, and a bar below it when it has a level. A state is a word on the right, not a sign that a person has to learn.
struct Parts: View {
  let parts: [Tile.Part]
  let most: Int
  let gap, bar: CGFloat // `bar`: how thick a bar is, 0 for none.
  var high: CGFloat = 0 // How high a row with a line above it is, 0 for rows with no lines.
  let paint: Paint
  let grown: CGFloat

  var body: some View {
    // The words that say how many parts are left out have the place of one.
    let left = parts.count > most && most > 1, shown = Tile.Part.chosen(parts, left ? most - 1 : most), told = shown.contains { $0.state != nil }
    func column(_ points: CGFloat, _ space: CGFloat, says: CGFloat, whole: Bool = true) -> some View {
      VStack(alignment: .leading, spacing: high > 0 ? 0 : gap) {
        ForEach(Array(shown.enumerated()), id: \.offset) {
          part($0.element, points, space, says, whole).frame(height: high > 0 ? high : nil).overlay(alignment: .top) { if high > 0 { Rectangle().fill(paint.line).frame(height: 1) } }
        }
        if left { Text("\(parts.count - shown.count) more").set(Scale.note).foregroundStyle(paint.soft).frame(height: 20 * grown) }
      }
    }
    // When a state has no room, all of them get smaller, and then the names too. After that the shorter word for the state takes the place of its
    // value, then nothing: a name is not cut for it. Words keep their own meaning: "Failed" does not stand for "Needs you".
    return ViewThatFits(in: .horizontal) {
      column(Scale.row, 8, says: Scale.row)
      column(Scale.row, 4, says: Scale.row)
      column(told ? Scale.row : Scale.note, 4, says: Scale.note)
      if told { column(Scale.note, 4, says: Scale.note) }
      column(Scale.row, 4, says: told ? Scale.note : Scale.row, whole: false)
    }
    .lineLimit(1)
  }

  private func part(_ part: Tile.Part, _ points: CGFloat, _ space: CGFloat, _ says: CGFloat, _ whole: Bool) -> some View {
    func line(_ value: String) -> some View { words(part, value, points, space, says) }
    let bad = part.state == "bad"
    return VStack(alignment: .leading, spacing: 4) {
      if whole || part.state == nil { line(part.value ?? part.word) } else {
        ViewThatFits(in: .horizontal) { line(part.value ?? part.word); if part.value?.contains(where: \.isNumber) == true { line(part.word) }; line("") }
      }
      if bar > 0, let level = part.level { Meter(level: level, high: bar, paint: paint, bad: bad) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([part.label, part.word, part.value == part.word ? "" : part.value ?? "", part.value == nil ? part.level.map { "\(Int(($0 * 100).rounded())) percent" } ?? "" : ""].filter { !$0.isEmpty }.joined(separator: ", "))
  }

  // Only a fault and what goes on now are bold.
  private func words(_ part: Tile.Part, _ value: String, _ points: CGFloat, _ space: CGFloat, _ says: CGFloat) -> some View {
    let bad = part.state == "bad", loud = bad || part.state == "now", ink = bad ? paint.bad : paint.ink
    return HStack(alignment: .firstTextBaseline, spacing: space) {
      Text(part.label).set(points, loud ? .semibold : .regular).foregroundStyle(ink).frame(maxWidth: .infinity, alignment: .leading)
      if !value.isEmpty {
        Text(value).set(says, loud || part.state == nil ? .semibold : .regular).foregroundStyle(loud || part.state == nil ? ink : paint.soft)
          .contentTransition(.numericText()).layoutPriority(1)
      }
    }
    .frame(height: 20 * grown)
  }
}

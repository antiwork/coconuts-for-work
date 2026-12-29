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
  var word: String { ["good": "Up", "bad": "Problem", "done": "Done", "now": "Now", "todo": "To do"][state ?? ""] ?? "" }

  // When not all of them fit, a fault stands first and what is done last, and the given order stays inside each of them.
  static func chosen(_ parts: [Tile.Part], _ most: Int) -> [Tile.Part] {
    func rank(_ part: Tile.Part) -> Int { ["bad": 0, "now": 1, "todo": 2, "done": 4][part.state ?? ""] ?? 3 }
    return parts.count <= most ? parts : parts.indices.sorted { (rank(parts[$0]), $0) < (rank(parts[$1]), $1) }.prefix(most).map { parts[$0] }
  }
}

// What a number is made of. Each part has one line, and a bar below it when it has a level. A state is a shape first and a colour second.
struct Parts: View {
  let parts: [Tile.Part]
  let most: Int
  let gap, bar: CGFloat // `bar`: how thick a bar is, 0 for none.
  let paint: Paint
  let grown: CGFloat

  var body: some View {
    // The words that say how many parts are left out have the place of one.
    let left = parts.count > most && most > 1, shown = Tile.Part.chosen(parts, left ? most - 1 : most), told = shown.contains { $0.state != nil && $0.value != nil }
    func column(_ points: CGFloat, _ space: CGFloat, whole: Bool = true) -> some View {
      VStack(alignment: .leading, spacing: gap) {
        ForEach(Array(shown.enumerated()), id: \.offset) { part($0.element, points, space, whole) }
        if left { Text("\(parts.count - shown.count) more").set(Scale.note).foregroundStyle(paint.soft).frame(height: 20 * grown) }
      }
    }
    // A name is never cut to make room for the words of a state, because the sign says it too.
    return ViewThatFits(in: .horizontal) {
      column(Scale.row, 8)
      column(Scale.row, 4)
      if gap > 0 || !told { column(Scale.note, 4) }
      column(Scale.row, 8, whole: false)
    }
    .lineLimit(1)
  }

  private func part(_ part: Tile.Part, _ points: CGFloat, _ space: CGFloat, _ whole: Bool) -> some View {
    let bad = part.state == "bad"
    return VStack(alignment: .leading, spacing: 4) {
      if whole { words(part, bad, points, space) } else { ViewThatFits(in: .horizontal) { words(part, bad, points, space); words(part, bad, points, space, value: part.state == nil) } }
      if bar > 0, let level = part.level { Meter(level: level, high: bar, paint: paint, bad: bad) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([part.label, part.word, part.value ?? "", part.value == nil ? part.level.map { "\(Int(($0 * 100).rounded())) percent" } ?? "" : ""].filter { !$0.isEmpty }.joined(separator: ", "))
  }

  private func words(_ part: Tile.Part, _ bad: Bool, _ points: CGFloat, _ space: CGFloat, value: Bool = true) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: space) {
      // An empty circle looks like a box to tick, so what is still to do has only the space of a sign.
      if let state = part.state {
        Sign(state: state).fill(bad ? paint.bad : paint.strong).frame(width: 16 * grown, height: 16 * grown).widgetAccentable()
          .alignmentGuide(.firstTextBaseline) { $0.height / 2 + UIFont.systemFont(ofSize: points * grown).capHeight / 2 } // On the middle of the capital letters.
      }
      Text(part.label).set(points, bad || part.state == "now" ? .semibold : .regular).foregroundStyle(bad ? paint.bad : part.state == "done" ? paint.soft : paint.ink).frame(maxWidth: .infinity, alignment: .leading)
      if value, let value = part.value { Text(value).set(points, .semibold).foregroundStyle(bad ? paint.bad : paint.ink).contentTransition(.numericText()).layoutPriority(1) }
    }
    .frame(height: 20 * grown)
  }
}

// The sign of a state, on a grid of 16. The marks are cut out of the circle, so they stay visible where the widget has only one color. All lines are 2 thick.
private struct Sign: Shape {
  let state: String

  func path(in frame: CGRect) -> Path {
    func circle(_ wide: CGFloat) -> Path { Path(ellipseIn: CGRect(x: -wide / 2, y: -wide / 2, width: wide, height: wide)) }
    func turned(_ path: Path) -> Path { path.applying(CGAffineTransform(rotationAngle: -.pi / 4)) }
    let line = CGRect(x: -4, y: -1, width: 8, height: 2)
    // Two sides of a turned box, with the middle of the sign as their center.
    func tick(_ wide: CGFloat) -> Path {
      let path = turned(Path { $0.addRect(CGRect(x: 0, y: 0, width: 2, height: wide / 2)); $0.addRect(CGRect(x: 2, y: wide / 2 - 2, width: wide - 2, height: 2)) }), box = path.boundingRect
      return path.offsetBy(dx: -box.midX, dy: -box.midY)
    }
    let path = switch state {
    case "bad": circle(16).subtracting(turned(Path(line))).subtracting(turned(Path(line.applying(CGAffineTransform(rotationAngle: .pi / 2)))))
    case "done": circle(16).subtracting(tick(8))
    case "now": circle(16).subtracting(circle(12)).union(circle(6))
    case "good": tick(12)
    default: Path()
    }
    return path.applying(CGAffineTransform(translationX: 8, y: 8).concatenating(CGAffineTransform(scaleX: frame.width / 16, y: frame.width / 16)))
  }
}

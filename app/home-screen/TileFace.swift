import SwiftUI
import WidgetKit

// The colours of lib/theme.ts: the words and the newest bar in the first, the other bars in the second.
enum Paint {
  // `strong`: the light and the dark colour with Increase Contrast.
  private static func pair(_ light: UInt32, _ dark: UInt32, strong: (UInt32, UInt32)? = nil) -> Color {
    Color(uiColor: UIColor { look in
      let (light, dark) = look.accessibilityContrast == .high ? strong ?? (light, dark) : (light, dark)
      let hex = look.userInterfaceStyle == .dark ? dark : light
      return UIColor(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    })
  }
  static let card = pair(0xFFFFFF, 0x1C1C1F), ink = pair(0x111113, 0xF5F5F7), soft = pair(0x62626A, 0xA6A6AF, strong: (0x3A3A40, 0xD6D6DC))
  static let good = pair(0x12803E, 0x35D46A), bad = pair(0xD22B2B, 0xFF7A6E)
  private static let hues = [
    "green": (good, pair(0x52A272, 0x287845)), "red": (bad, pair(0xE17171, 0xA0534D)),
    "blue": (pair(0x0A63E0, 0x5EA5FF), pair(0x5693EA, 0x426BA1)), "violet": (pair(0x7440EE, 0xB493FF), pair(0xA07DF3, 0x715F9C)),
    "orange": (pair(0xC04C00, 0xFFA23D), pair(0xD27E47, 0x8E5F2E)), "teal": (pair(0x007A8F, 0x45CBE2), pair(0x459EAD, 0x30727F)),
    "pink": (pair(0xCB2583, 0xFF78C4), pair(0xDC6BAB, 0x9B507B)),
  ]
  // The same choice as `hueOf` of lib/theme.ts, so a widget keeps its colour on the Home Screen.
  static func hue(_ item: Item, tone: String?) -> (strong: Color, rest: Color) {
    let tones = ["good": "green", "bad": "red", "calm": "blue", "alt": "violet", "warm": "orange"]
    if let named = hues[tones[tone ?? ""] ?? item.accent ?? ""] { return named }
    let steady = ["blue", "orange", "violet", "teal", "pink"]
    return hues[steady[item.id.unicodeScalars.reduce(7) { ($0 * 31 + Int($1.value)) % 9973 } % steady.count]]!
  }
  static func tone(_ tone: String?) -> Color? { tone == "good" ? good : tone == "bad" ? bad : nil }
}

// One number or one row that stands beside or below the main number.
private struct Part: Hashable {
  let title: String
  var unit, detail, head, url: String?
  var urgent = false, number = false
  var share: Double?
}

// The first view of a widget, as `Face` of lib/tiles.tsx draws it. The main number has the same place whatever its value is.
// What does not fit is left out, and nothing is cut.
struct TileFace: View {
  let item: Item
  let family: WidgetFamily
  @Environment(\.widgetRenderingMode) private var mode
  @ScaledMetric(relativeTo: .footnote) private var percent = 100.0 // It rounds to a pixel, so a scale of 1 would not grow.

  private var grown: CGFloat { percent / 100 }
  private var small: Bool { family == .systemSmall }
  private var large: Bool { family == .systemLarge }
  private var lead: Tile { item.tiles![0] }
  private var strong: Color { Paint.hue(item, tone: lead.tone).strong }
  // A tinted Home Screen has one colour, so there the other bars are fainter.
  private var rest: Color { mode == .fullColor ? Paint.hue(item, tone: lead.tone).rest : strong.opacity(0.45) }
  private var bars: [Double]? {
    guard let bars = lead.bars, bars.contains(where: { $0 != 0 }) else { return nil }
    return bars.suffix(small ? 14 : 30)
  }
  private var value: String {
    lead.kind == "list" ? "\(lead.count ?? lead.rows?.count ?? 0)" : lead.value ?? (bars == nil ? "—" : "")
  }
  private var parts: [Part] {
    let tiles = item.tiles!
    return tiles.enumerated().filter { $0.offset > 0 || lead.kind == "list" }.flatMap { at, tile -> [Part] in
      guard tile.kind == "list" else {
        return tile.value.map { [Part(title: $0, unit: tile.unit, detail: tile.label, urgent: tile.tone == "bad", number: true, share: large ? share($0) : nil)] } ?? []
      }
      return (tile.rows ?? []).enumerated().map { i, row in
        Part(title: row.title, detail: row.detail, head: large && at > 0 && i == 0 ? tile.label : nil, url: row.url, urgent: row.urgent ?? false)
      }
    }
  }

  var body: some View {
    GeometryReader { frame in
      let parts = parts, room = frame.size.width
      if family == .systemMedium && bars == nil && !parts.isEmpty {
        HStack(alignment: .top, spacing: 16) {
          fitted(room * 0.38, next: nil).frame(width: room * 0.38)
          rows(parts).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
      } else if large && !parts.isEmpty {
        VStack(alignment: .leading, spacing: 14) {
          top(room, fills: false).fixedSize(horizontal: false, vertical: true)
          rows(parts).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
      } else {
        fitted(room, next: small ? parts.first : nil)
      }
    }
  }

  // The first of these that fits. The next row goes first. Bars outlive the note, and the note outlives a gauge, which
  // only repeats the number. The unit always stays.
  private func fitted(_ room: CGFloat, next: Part?) -> some View {
    ViewThatFits(in: .vertical) {
      if bars == nil, let next { top(room, next: next) }
      top(room)
      if bars != nil { top(room, note: false) }
      top(room, chart: false)
      top(room, chart: false, note: false)
      ForEach([38, 32, 26], id: \.self) { top(room, chart: false, note: false, tight: $0) }
    }
  }

  // The main number with what is said of it. `fills`: its bars take the height that is left. `tight`: the most points
  // of the number with large text on a small phone, where the label has one line.
  private func top(_ room: CGFloat, chart: Bool = true, fills: Bool = true, next: Part? = nil, note: Bool = true, tight: CGFloat? = nil) -> some View {
    let alone = bars == nil && parts.isEmpty
    let most: CGFloat = tight ?? (large ? (alone ? 96 : 60) : small ? (alone ? 48 : 44) : alone ? 56 : 46)
    let one = min(most, floor(most * room / max(1, wide(value, most, .bold))))
    let words = one < 24 && value.contains(" ")
    let unit = lead.unit ?? "", beside = !words && !unit.isEmpty && wide(value, one, .bold) + 5 + wide(unit, 15 * grown, .regular) <= room
    let below = beside ? "" : unit, said = note ? said(unit: below) : below.isEmpty ? nil : plain(below)
    // A label that is too long for two lines loses its last part, such as a time.
    let label = wide(lead.label, 13 * grown, .semibold) > room * (tight == nil ? 1.8 : 1) ? lead.label.replacing(/\ · [^·]*$/, with: "") : lead.label
    let number = HStack(alignment: .firstTextBaseline, spacing: 5) {
      Text(value).font(.system(size: words ? 22 : one, weight: .bold)).foregroundStyle(Paint.tone(lead.tone) == Paint.bad ? Paint.bad : Paint.ink)
        .lineLimit(words ? 3 : 1).minimumScaleFactor(0.6).contentTransition(.numericText())
      if beside { Text(unit).font(size(15)).foregroundStyle(Paint.soft).lineLimit(1) }
    }
    .frame(height: value.isEmpty ? 0 : most * 1.05, alignment: .leading)
    return VStack(alignment: .leading, spacing: 3) {
      Text(mark(lead.tone == "bad") + label).font(size(13, .semibold)).foregroundStyle(strong).lineLimit(tight == nil ? 2 : 1).widgetAccentable()
      if chart && bars != nil {
        ViewThatFits(in: .horizontal) {
          HStack(alignment: .firstTextBaseline, spacing: 12) { number; Spacer(minLength: 0); said?.lineLimit(1) }
          VStack(alignment: .leading, spacing: 3) { number; said }
        }
        Chart(bars: bars!, strong: strong, rest: rest).frame(minHeight: large ? 96 : 20, maxHeight: large && !fills ? 96 : .infinity).padding(.vertical, large ? 5 : 3)
      } else {
        number
        said
        if let next { row(next).padding(.top, 2) }
        if chart, bars == nil, let share = share(value) { gauge(share, large ? 12 : 8) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  // How the number changed, or a note, or that a list is empty.
  private func said(unit: String) -> Text? {
    let before = Text(unit.isEmpty ? "" : unit + " · ").foregroundColor(Paint.soft)
    if let delta = lead.delta {
      let up = delta.up ?? false, versus = delta.label.map { large || bars == nil ? " " + $0 : "" } ?? ""
      return (before + Text("\(mark(!up && lead.tone != "bad"))\(delta.rise ?? up ? "↑" : "↓")\u{a0}\(delta.text)").foregroundColor(up ? Paint.good : Paint.bad).fontWeight(.semibold)
        + Text(versus).foregroundColor(Paint.soft)).font(size(13))
    }
    let empty = item.tiles!.first { $0.kind == "list" && ($0.rows ?? []).isEmpty }
    guard let note = lead.note ?? (parts.isEmpty ? empty.map { $0.empty ?? "Nothing yet" } : nil) else {
      return unit.isEmpty ? nil : plain(unit)
    }
    return (before + Text(mark(lead.note_tone == "bad" && lead.tone != "bad") + note).foregroundColor(Paint.tone(lead.note_tone) ?? Paint.soft)).font(size(13))
  }

  private func plain(_ words: String) -> Text { Text(words).font(size(13)).foregroundColor(Paint.soft) }

  // As many of the next numbers and rows as fit. Large puts two numbers beside each other. Few of them, with no chart
  // above, have larger words when no word is cut.
  private func rows(_ parts: [Part]) -> some View {
    var lines: [[Part]] = []
    for part in parts {
      if large, part.number, let last = lines.last, last.count == 1, last[0].number { lines[lines.count - 1].append(part) } else { lines.append([part]) }
    }
    return ViewThatFits(in: .vertical) {
      if bars == nil { ForEach([1.5, 1.25], id: \.self) { stack(lines, $0) } }
      ForEach((1...min(8, lines.count)).reversed(), id: \.self) { stack(Array(lines.prefix($0))) }
      stack(Array(lines.prefix(1)), most: 1)
      Color.clear.frame(height: 0) // No row is better than one that lies on the last line.
    }
  }

  private func stack(_ lines: [[Part]], _ big: CGFloat = 1, most: Int = 2) -> some View {
    VStack(alignment: .leading, spacing: large ? 12 : 8) {
      ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
        if let head = line[0].head { Text(head).font(size(13, .semibold)).foregroundStyle(Paint.soft).lineLimit(1) }
        HStack(alignment: .top, spacing: 16) {
          ForEach(Array(line.enumerated()), id: \.offset) { _, part in
            if let url = part.url.flatMap({ URL(string: $0) }) { Link(destination: url) { row(part, big, most: most) } } else { row(part, big, most: most) }
          }
        }
      }
    }
  }

  private func row(_ part: Part, _ big: CGFloat = 1, most: Int = 2) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      (Text(mark(part.urgent)).foregroundColor(Paint.bad) + Text(part.title).foregroundColor(part.urgent && part.number ? Paint.bad : Paint.ink)
        + Text(part.unit.map { " " + $0 } ?? "").font(size(13)).foregroundColor(Paint.soft))
        .font(size((part.number ? 17 : 15) * big, part.number || part.urgent ? .semibold : .regular)).contentTransition(.numericText())
      if let detail = part.detail, !detail.isEmpty, !small || part.number { Text(detail).font(size(13 * big.squareRoot())).foregroundStyle(Paint.soft) }
      if let share = part.share { gauge(share, 6) }
    }
    .lineLimit(big > 1 ? nil : most).multilineTextAlignment(.leading)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.leading, 10)
    .overlay(alignment: .leading) { Capsule().fill(part.urgent ? Paint.bad : rest).frame(width: 3).widgetAccentable() }
  }

  private func gauge(_ share: Double, _ high: CGFloat) -> some View {
    Capsule().fill(strong.opacity(0.2)).frame(height: high)
      .overlay { GeometryReader { Capsule().fill(strong).frame(width: max(high, $0.size.width * share / 100)) } }
      .padding(.vertical, 4).widgetAccentable().accessibilityHidden(true)
  }

  private func size(_ points: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: points * grown, weight: weight) }
  private func wide(_ text: String, _ points: CGFloat, _ weight: UIFont.Weight) -> CGFloat {
    ceil((text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: points, weight: weight)]).width)
  }
  // Bad news has a sign and not only a colour.
  private func mark(_ bad: Bool) -> String { bad ? "!\u{a0}" : "" }
  // How full a share is. Only a percentage up to 100 has a gauge.
  private func share(_ value: String) -> Double? {
    value.wholeMatch(of: /(\d+(?:\.\d+)?)%/).flatMap { Double($0.1) }.flatMap { $0 <= 100 ? $0 : nil }
  }
}

// The newest bar is the last and the strongest. They stand on zero, and one below zero hangs from it.
private struct Chart: View {
  let bars: [Double]
  let strong, rest: Color

  var body: some View {
    GeometryReader { frame in
      let top = max(bars.max()!, 0), high = frame.size.height, scale = high / (top - min(bars.min()!, 0))
      HStack(alignment: .top, spacing: bars.count > 16 ? 2 : 4) {
        ForEach(Array(bars.enumerated()), id: \.offset) { i, bar in
          RoundedRectangle(cornerRadius: 3).fill(i == bars.count - 1 ? strong : rest)
            .frame(height: max(2, abs(bar) * scale)).padding(.top, min(high - 2, (top - max(bar, 0)) * scale))
        }
      }
    }
    .widgetAccentable().accessibilityHidden(true)
  }
}

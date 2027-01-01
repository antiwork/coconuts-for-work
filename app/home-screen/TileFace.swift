import AppIntents
import SwiftUI
import WidgetKit

// The only sizes of text, each with one job, so all the widgets look the same. `note`: a name above, a question, a note, a unit, a
// time. `row`: the title of a row, a date, a further number and its name. `steps`: the main number, and the main words from 28.
// What does not fit takes a second line, then there are fewer rows, and only then it takes the next step. Only the letters under bars are smaller: 11.
enum Scale {
  static let note: CGFloat = 13, row: CGFloat = 15, steps: [CGFloat] = [48, 34, 28, 20, row]
  static let high: [CGFloat: CGFloat] = [note: 16, row: 20, 20: 24, 28: 32, 34: 40, 48: 52] // The height of a line.
}

// The spaces that most parts share. Where the words of a small widget need the room, `apart` and `foot` go down to `inside`.
enum Space {
  static let inside: CGFloat = 4, foot: CGFloat = 8, apart: CGFloat = 12 // In one thing, above the last line, and between two things.
  static let row: CGFloat = 44 // The least height of a row of a large widget: a finger hits it. The rows of a list can be higher (`high`).
}

// The first view of a widget: a task list, or a number with what stands around it. Each size shows one main thing. What does
// not fit is left out. A button has the same place whatever the words are, so a second tap hits it too.
struct TileFace: View {
  let entry: Entry
  let item: Item
  let family: WidgetFamily
  let paint: Paint
  @Environment(\.widgetRenderingMode) private var mode
  @ScaledMetric(relativeTo: .footnote) private var percent = 100.0 // It rounds to a pixel, so a scale of 1 would not grow.

  private var grown: CGFloat { percent / 100 }
  private var small: Bool { family == .systemSmall }
  private var large: Bool { family == .systemLarge || family.tall }
  private var main: CGFloat { large ? 48 : 34 }
  private var steps: [CGFloat] { Scale.steps.filter { $0 <= main } }
  private var words: CGFloat { small || family == .systemMedium && !alone ? 20 : 28 } // Main words. 20 in a column.
  private var tiles: [Tile] { item.tiles! }
  // A medium widget has two columns: 48 points between them, and the second one starts at the same place in all of them. Only when its words
  // have no room there, it also takes what the words of the first one leave free, up to 24 points after them.
  private let gutter: CGFloat = 48
  private func half(_ room: CGFloat) -> CGFloat { ((room - gutter) / 2).rounded(.down) }
  private func second(_ room: CGFloat) -> CGFloat {
    let half = half(room), change = lead.delta.map { "↑ \($0.text) \($0.label ?? "")" }
    let first = lead.text == true || lead.squares != nil ? half : [taken(main, half), narrow(name, half), narrow(change ?? lead.note ?? "", half)].max()!
    return max(half, wants.first { $0 <= room - 24 - min(half, first) } ?? half)
  }
  // The narrowest place where the words take no more lines than they do in `room`.
  private func narrow(_ words: String, _ room: CGFloat) -> CGFloat {
    func high(_ wide: CGFloat) -> CGFloat { (words as NSString).boundingRect(with: CGSize(width: wide, height: .infinity), options: .usesLineFragmentOrigin, attributes: [.font: UIFont.systemFont(ofSize: Scale.note * grown, weight: .semibold)], context: nil).height }
    let longest = words.split(separator: " ").map { measure(String($0), Scale.note, .semibold) }.max() ?? 0
    return Array(stride(from: room, through: min(room, longest), by: -4).prefix { high($0) <= high(room) }).last ?? room
  }
  // The widths that the words of the second column need, the best one first. A chart, one row and pairs of numbers have their room in each widget.
  private var wants: [CGFloat] {
    func wide(_ rows: [(String, String, String)], _ name: CGFloat, _ space: CGFloat, _ says: CGFloat, _ weight: UIFont.Weight = .semibold) -> CGFloat {
      rows.map { measure($0.0, name, weight) + space + measure($0.1, says, .semibold) + measure($0.2, Scale.note, .regular) }.max()!
    }
    if bars != nil { return [] }
    if let parts {
      let rows = parts.map { ($0.label, $0.value ?? $0.word, "") }
      return [wide(rows, Scale.row, 8, Scale.row), wide(rows, Scale.row, 4, Scale.note), wide(rows, Scale.note, 4, Scale.note)]
    }
    if let list = lists.first { return list.rows!.count < 2 ? [] : [max(measure(list.label, Scale.note, .semibold), wide(list.rows!.map { ($0.title, "", detail($0) ?? "") }, Scale.row, 8, Scale.row))] }
    return facts.count < 3 ? [] : (3...min(4, facts.count)).reversed().map { wide(facts.prefix($0).map { ($0.label, $0.value!, $0.unit.map { " " + $0 } ?? "") }, Scale.row, 9, Scale.row, .regular) }
  }

  var body: some View {
    GeometryReader { frame in
      let room = frame.size
      if let list = entry.tasks { tasks(list, room) } else if lead.kind == "list" { listing(room) } else if small { little(room) } else if large { tall(room) } else { wide(room) }
    }
  }

  private var last: LastLine { LastLine(entry: entry, item: item, small: small, paint: paint) }

  // The space between two things, which gives way to the words before anything else does.
  private var apart: some View { Spacer(minLength: Space.inside).frame(maxHeight: Space.apart).layoutPriority(0.5) }

  // MARK: A task list

  // The first page has the task with the nearest day as its heading. The next pages of a large widget are only rows, so no task looks
  // more important than it is. No task is there twice.
  @ViewBuilder private func tasks(_ list: Tile, _ room: CGSize) -> some View {
    let tight = small && room.height < 124 // The widget of a small phone.
    let open = entry.open, wraps = large && open.dropFirst().contains { wraps($0, room.width) }, least = lowest(wraps), one = measure(open.first?.title ?? "", 28, .bold) <= room.width
    let spare = Space.apart + Space.foot, words = 32 * grown // The first and the last line.
    // The rows below a heading of one line or of two. A longer one gets smaller.
    let heading = (one ? 72 : 104) * grown + 3 * Space.inside + Space.apart + (open.first.map(marks) == true ? 3 * Space.inside : 0)
    let free = room.height - words - spare, below = large ? max(0, min(open.count - 1, Int((free - heading) / least))) : 0 // With large text the heading can stand alone.
    let high = high(free - heading, below, wraps), per = large ? max(1, Int(free / high)) : 1 // After the first page.
    let pages: Int = 1 + max(0, open.count - 1 - below + per - 1) / per
    let page = min(entry.turn.page, pages - 1), from = page == 0 ? 0 : 1 + below + (page - 1) * per
    let left = entry.left - (large ? from : 0), more = left < entry.left ? " more" : ""
    VStack(alignment: .leading, spacing: 0) {
      if !open.isEmpty {
        top([small ? "\(left) open" : "\(left)\(more) need\(left == 1 ? "s" : "") you", "\(left)"], pages)
        if !large || page == 0 {
          let row = open[from]
          apart
          link(row) {
            VStack(alignment: .leading, spacing: !marks(row) ? Space.inside : large ? Space.apart : Space.foot) { sentence(row.title, bad: false, small ? 20 : 28, room.width, above: small ? "" : row.detail ?? "").layoutPriority(1); due(row, tight) }
          }
          .layoutPriority(1).fades(row.id)
        }
        if large {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array((page == 0 ? open.dropFirst().prefix(below) : open.dropFirst(from).prefix(per)).enumerated()), id: \.offset) { at, row in task(row, high, room.width).fades("\(at)/\(row.id)") }
          }
          .padding(.top, Space.apart)
        }
        Spacer(minLength: large || marks(open[from]) ? Space.foot : Space.inside)
        last
      } else {
        label(list.label, 1)
        nothing(entry.more > 0 ? "\(entry.more) more" : list.none("Nothing to do"), room.width)
      }
    }
  }

  private func nothing(_ words: String, _ room: CGFloat) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      sentence(words, bad: false, small ? 20 : 28, room).padding(.top, Space.inside).frame(maxHeight: .infinity, alignment: .topLeading)
      last
    }
  }

  // The main words, with small words above them when there is room, and a note below them.
  private func sentence(_ words: String, bad: Bool, _ most: CGFloat, _ room: CGFloat, above: String = "", below: AnyView? = nil) -> some View {
    let longest = words.split(whereSeparator: { " -".contains($0) }).map(String.init).max { $0.count < $1.count } ?? "", parts = words.split(separator: " ")
    let sizes = Scale.steps.filter { $0 <= most && ($0 == Scale.row || measure(longest, $0, .bold) <= room) }
    typealias Try = (words: String, size: CGFloat, above: Bool, note: Bool, close: Bool)
    var all: [Try] = (above.isEmpty ? [false] : [true, false]).flatMap { above in sizes.map { (words, $0, above, true, false) } + [(words, Scale.row, above, true, true)] }
    // Only a very long sentence in a small widget comes here. It ends at a word.
    all += (0...parts.count).reversed().map { ($0 == parts.count ? words : parts.prefix(max(1, $0)).joined(separator: " ") + "…", Scale.row, false, false, true) }
    return ViewThatFits(in: .vertical) {
      ForEach(Array(all.enumerated()), id: \.offset) { _, one in
        VStack(alignment: .leading, spacing: Space.inside) {
          if one.above { Text(above).set(Scale.note).foregroundStyle(paint.soft) }
          Text(one.words).tracking(one.size * grown * -0.022).foregroundStyle(bad ? paint.bad : paint.ink).set(one.size, .bold, close: one.close)
          if one.note { below }
        }
      }
    }
    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .topLeading)
  }

  // The day of the main task. In a narrow place the weekday goes first, then the month: a task that is due soon is so tomorrow at the latest.
  @ViewBuilder private func due(_ row: Tile.Row, _ tight: Bool) -> some View {
    if let due = entry.due(row) {
      ViewThatFits(in: .horizontal) {
        ForEach([due.long, due.short] + (due.state.isEmpty ? [] : due.state == "Late" ? [""] : [due.name, ""]), id: \.self) { day in
          HStack(alignment: .firstTextBaseline, spacing: Space.foot) { if !due.state.isEmpty { mark(due.state, tight ? Scale.note : Scale.row) }; if !day.isEmpty { Text(day) } }
        }
      }
      .set(Scale.row, .semibold).foregroundStyle(paint.ink).lineLimit(1)
      .accessibilityElement(children: .ignore).accessibilityLabel([due.state, due.long].filter { !$0.isEmpty }.joined(separator: ", "))
    } else {
      Text("No date").set(Scale.row).foregroundStyle(paint.soft)
    }
  }

  // "Due soon" and "Late" stand on their own yellow, so they read the same on each colour of a widget. Nothing comes nearer to the yellow than 8 points.
  private func mark(_ state: String, _ points: CGFloat) -> some View {
    Text(state).set(points, .semibold).foregroundStyle(paint.marked).lineLimit(1).fixedSize().padding(.horizontal, points == Scale.row ? 8 : 6).padding(.vertical, 2)
      .background(paint.mark, in: RoundedRectangle(cornerRadius: 6))
  }

  private func marks(_ row: Tile.Row) -> Bool { entry.due(row)?.state.isEmpty == false }

  private func wraps(_ row: Tile.Row, _ room: CGFloat) -> Bool {
    let state = entry.due(row)?.state ?? ""
    return measure(row.title, Scale.row, .semibold) > room - 48 * grown - 8 - (state.isEmpty ? 0 : measure(state, Scale.note, .semibold) + 24)
  }
  private func task(_ row: Tile.Row, _ high: CGFloat, _ room: CGFloat) -> some View {
    let due = entry.due(row), state = due?.state ?? "", day = 48 * grown, two = wraps(row, room)
    return link(row) {
      HStack(spacing: Space.apart) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          VStack(alignment: .leading, spacing: 0) {
            if let due { Text(due.number).set(Scale.row, .semibold).foregroundStyle(paint.ink) }
            Text(due?.below ?? "No date").set(Scale.note).foregroundStyle(paint.soft).fixedSize()
          }
          .frame(width: day, alignment: .leading).accessibilityElement(children: .ignore).accessibilityLabel(due?.long ?? "No date")
          VStack(alignment: .leading, spacing: 0) {
            Text(row.title).set(Scale.row, .semibold).foregroundStyle(paint.ink).lineLimit(two ? 2 : 1)
            if !two || high >= 64 * grown, let below = row.detail, !below.isEmpty { Text(below).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1) }
          }
          .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
        }
        if !state.isEmpty { mark(state, Scale.note) }
      }
      .frame(height: high)
    }
    .overlay(alignment: .top) { rule }
  }

  // MARK: The first line, with the buttons

  // The arrows keep their place, and one that cannot act is dim. `words`: the first that fits, and else the last one is cut.
  private func top(_ words: [String], name: Color? = nil, _ pages: Int) -> some View {
    let page = min(entry.turn.page, pages - 1), turns = pages > 1
    return HStack(spacing: 0) {
      ViewThatFits(in: .horizontal) { ForEach(Array(words.enumerated()), id: \.offset) { Text($0.element) }; Text(words.last!) }
        .set(Scale.note, .semibold).foregroundStyle(name ?? paint.ink).lineLimit(1)
      Spacer(minLength: 0)
      if turns {
        arrow("chevron.left", "Previous", -1, page, pages, on: page > 0).padding(.leading, -8) // The words can use the empty side of the button.
        arrow("chevron.right", "Next", 1, page, pages, on: page < pages - 1)
      }
    }
    .padding(.trailing, turns ? -11 : 0).frame(height: 16 * grown)
  }

  private func arrow(_ symbol: String, _ name: String, _ step: Int, _ page: Int, _ pages: Int, on: Bool) -> some View {
    Button(intent: TurnPage(item.id, "\(family)", step: step, pages: pages)) {
      Image(systemName: symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(paint.ink).opacity(on ? 1 : 0.3).offset(y: 0.4).frame(width: 32, height: 32).contentShape(Rectangle()) // On the middle of the capital letters.
    }
    .buttonStyle(.plain).accessibilityLabel("\(name), page \(page + 1) of \(pages)\(on ? "" : ", dimmed")")
  }

  // MARK: A list

  // The name above the rows is always the name of their list. An empty first list says so, and the next lists come after it.
  private func listing(_ room: CGSize) -> some View {
    let all = lists.reduce(0) { $0 + $1.rows!.count }, quiet = lead.rows?.isEmpty != false
    let free = room.height - 32 * grown - Space.apart - Space.foot - (quiet ? 36 * grown + heads : 0)
    let wraps = large && wraps(room.width, below: true), per = all == 0 ? 0 : large ? fits(free, min(all, family.tall ? 10 : 6), lowest(wraps)) : small ? 1 : min(4, all, max(1, Int(free / (20 * grown))))
    let high = large ? high(free - heads * CGFloat(most(per) - 1), per, wraps) : min(28 * grown, free / CGFloat(max(1, per))), page = page(max(1, per)), split = !large && splits(page.rows.map(\.row), room.width)
    return VStack(alignment: .leading, spacing: 0) {
      if page.pages > 1 && !small && !quiet {
        top([page.rows[0].head], name: paint.strong, page.pages)
      } else {
        HStack(spacing: 8) {
          label(lead.label, 1).frame(maxWidth: .infinity, alignment: .leading)
          if let count = lead.count, count > 0 { Text("\(count)").set(Scale.note).foregroundStyle(paint.soft).contentTransition(.numericText()).frame(width: split && !small ? half(room.width) : nil, alignment: .leading) }
        }
      }
      if all == 0 {
        nothing(lead.none("Nothing yet"), room.width)
      } else if small {
        apart
        few.layoutPriority(1)
        Spacer(minLength: Space.inside)
        last
      } else {
        VStack(alignment: .leading, spacing: 0) {
          if quiet { Text(lead.none("Nothing yet")).set(Scale.row, .semibold).foregroundStyle(paint.ink).lineLimit(1).frame(height: 36 * grown, alignment: .top) }
          ForEach(Array(page.rows.enumerated()), id: \.offset) { at, one in
            if at == 0 ? quiet : page.rows[at - 1].list != one.list { head(one.head, at == 0 ? page : nil).frame(height: heads) }
            Group { if large { line(one.row, high, room.width, below: true).overlay(alignment: .top) { rule } } else { flat(one.row, high, room.width, split) } }.fades("\(at)/\(one.row.id)")
          }
        }
        .padding(.top, Space.apart).frame(maxHeight: .infinity, alignment: .topLeading)
        last.padding(.top, Space.foot)
      }
    }
  }

  // The rows of a small list, as many as fit with all their words.
  private var few: some View {
    let all = lists.flatMap { $0.rows! }
    func shown(_ count: Int, _ details: Int, _ gap: CGFloat = 4) -> some View {
      let rows = Tile.Row.chosen(all, count)
      return VStack(alignment: .leading, spacing: gap) {
        ForEach(0..<count, id: \.self) { at in
          VStack(alignment: .leading, spacing: 0) {
            called(rows[at]).set(Scale.row, .semibold).fixedSize(horizontal: false, vertical: true)
            if at < details, let detail = detail(rows[at]) { Text(detail).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1) }
          }
        }
        if all.count > count { Text("\(max(all.count, lead.count ?? 0) - count) more").set(Scale.note).foregroundStyle(paint.soft) }
      }
    }
    return ViewThatFits(in: .vertical) {
      if all.count > 1 {
        shown(2, 2, 8)
        shown(2, 2)
      }
      shown(1, 1)
      shown(1, 0)
      shown(1, 0, 0)
      called(Tile.Row.chosen(all, 1)[0]).set(Scale.row, .semibold)
    }
  }

  // The details of a list stand at the second column, or all at the right edge when one title or detail is too long for that.
  private func splits(_ rows: [Tile.Row], _ room: CGFloat) -> Bool {
    let half = half(room)
    return rows.allSatisfy { row in detail(row).map { measure(row.title, Scale.row, .semibold) <= room - half - 8 && measure($0, Scale.note, .regular) <= half } ?? true }
  }

  // One line: the title and its detail. A detail with no room goes.
  private func flat(_ row: Tile.Row, _ high: CGFloat, _ room: CGFloat, _ split: Bool) -> some View {
    let title = called(row).set(Scale.row, .semibold).lineLimit(1), below = detail(row).map { Text($0).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1) }
    return link(row) {
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        if split {
          title.frame(maxWidth: .infinity, alignment: .leading)
          below.frame(width: half(room), alignment: .leading)
        } else {
          ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 0) { title; Spacer(minLength: 8); below }
            title.frame(width: room, alignment: .leading)
          }
        }
      }
      .frame(height: high, alignment: .top)
    }
  }

  private func called(_ row: Tile.Row) -> Text { Text(row.title).foregroundStyle(row.urgent == true ? paint.bad : paint.ink) }

  // MARK: A number

  // The main tile, with the values of the period that the person chose. A small widget has no button for it.
  private var lead: Tile { tiles[0].at(small ? nil : entry.turn.period) }
  private var bars: [Double]? {
    guard lead.squares == nil, let bars = lead.bars, bars.contains(where: { $0 != 0 }) else { return nil }
    return bars.suffix(small || !large && lead.before != nil ? 14 : 30)
  }
  private var before: [Double]? { lead.before.flatMap { $0.count == lead.bars?.count ? $0.suffix(bars?.count ?? 0) : nil } }
  private var parts: [Tile.Part]? { lead.parts?.isEmpty == false ? lead.parts : nil }
  private var value: String { lead.value ?? (bars == nil ? "—" : "") }
  private var facts: [Tile] { tiles.dropFirst().filter { $0.kind != "list" && $0.value != nil } }
  // A small or medium widget has no room for the names of more lists, so only the rows of the first one are there.
  private var lists: [Tile] {
    let all = (lead.kind == "list" && !large ? Array(tiles.prefix(1)) : tiles).filter { $0.kind == "list" && $0.rows?.isEmpty == false }
    return large ? all : Array(all.prefix(1))
  }

  private var alone: Bool { facts.isEmpty && lists.isEmpty && bars == nil && parts == nil && lead.squares == nil && level == nil }

  // The first things of each widget: the name, the number below it, and then what is said of it.
  private func figure(_ room: CGFloat, _ most: CGFloat, says: Bool = true, gap: CGFloat = 4) -> some View {
    VStack(alignment: .leading, spacing: gap) {
      if small || periods.isEmpty { label(name) }
      number(most, room)
      if says || !small && lead.delta != nil, lead.text != true { said(most, room, short: !says) }
    }
  }

  // A meter or squares stand on the bottom line of a small widget and of a column.
  @ViewBuilder private func drawn(_ room: CGFloat) -> some View {
    if let level { Meter(level: level, high: 8, paint: paint, bad: bad) } else if let one = lead.squares?.first { Squares(count: one.value, most: large ? 24 : small ? 16 : 12, room: room, color: paint.strong) }
  }

  private func little(_ room: CGSize) -> some View {
    ViewThatFits(in: .vertical) {
      if lead.text == true {
        little(room, main, after: true, detail: true)
        little(room, main)
      } else {
        if bars == nil, parts == nil, lead.squares == nil, level == nil {
          little(room, main, after: true, detail: true)
          little(room, main, after: true)
          little(room, main, after: true, gap: 0)
        }
        little(room, main)
        little(room, main, gap: 0)
        if parts != nil { little(room, main, count: 2, gap: 0) }
        little(room, main, says: false, count: 1)
        ForEach(steps, id: \.self) { little(room, $0, says: false, draws: false) }
      }
    }
    .frame(width: room.width, height: room.height, alignment: .topLeading)
  }

  private func little(_ room: CGSize, _ most: CGFloat, says: Bool = true, draws: Bool = true, count: Int = 3, after: Bool = false, detail: Bool = false, gap: CGFloat = 4) -> some View {
    let part = parts.flatMap { Tile.Part.chosen($0, 1).first { $0.state != nil } }
    return VStack(alignment: .leading, spacing: 0) {
      figure(room.width, most, says: news || says && (level == nil || !draws) && (parts == nil || !draws), gap: gap)
      if let bars, draws {
        chart(bars).frame(minHeight: 20).padding(.top, Space.apart)
      } else {
        Spacer(minLength: gap)
        if draws {
          if level != nil || parts == nil { drawn(room.width) }
          if let parts, level == nil || part != nil {
            Parts(parts: parts, most: level == nil ? count : 1, gap: 0, bar: 0, paint: paint, grown: grown).padding(.top, level == nil ? 0 : 8)
          } else if level != nil, says, !news {
            said(most, room.width).padding(.top, 8)
          }
        }
      }
      if after {
        if let next = tiles.first(where: { $0.kind == "list" }).flatMap({ Tile.Row.chosen($0.rows ?? [], 1).first }) {
          called(next).set(Scale.row, .semibold).lineLimit(2)
          if detail, let detail = self.detail(next) { Text(detail).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1) }
        } else if let next = facts.first {
          ViewThatFits(in: .horizontal) { fact(next, nil, room.width); pair(next) }
        }
      }
      last.padding(.top, lead.text == true && !after || gap == 0 ? Space.inside : Space.foot)
    }
  }

  @ViewBuilder private func wide(_ room: CGSize) -> some View {
    let half = half(room.width)
    VStack(alignment: .leading, spacing: 0) {
      if !periods.isEmpty { title.padding(.bottom, 4) }
      if alone || bars == nil && parts == nil && lists.isEmpty && facts.isEmpty && (lead.squares?.count ?? 1) < 2 {
        stands(room.width)
      } else {
        let second = second(room.width), first = min(half, room.width - 24 - second)
        HStack(alignment: .top, spacing: room.width - first - second) {
          stands(first, next: bars != nil || parts != nil || !lists.isEmpty ? facts.first : nil).frame(width: first)
          GeometryReader { frame in
            if let bars { chart(bars).padding(.top, periods.isEmpty ? 0 : 8) } else if let parts { pieces(parts, frame.size) } else if !lists.isEmpty { listed(frame.size) } else if !facts.isEmpty { others(second) } else {
              lanes(lead.squares!, half).frame(maxHeight: .infinity, alignment: .bottom)
            }
          }
        }
      }
      last.padding(.top, Space.foot)
    }
  }

  // The first column of a medium widget, or all of it. Beside one row the words stand at the bottom, on the line of its detail. `next`: the
  // further number that has no place in the second column. It stands at the bottom of the first one when that is free.
  @ViewBuilder private func stands(_ room: CGFloat, next: Tile? = nil) -> some View {
    if lead.text == true { figure(room, main).frame(maxHeight: .infinity, alignment: .topLeading) } else {
      ViewThatFits(in: .vertical) { if let next, level == nil, lead.squares == nil { stands(room, main, next: next) }; ForEach(steps, id: \.self) { stands(room, $0) }; ForEach(steps, id: \.self) { stands(room, $0, says: news).id(-$0) } }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
  private func stands(_ room: CGFloat, _ most: CGFloat, says: Bool = true, next: Tile? = nil) -> some View {
    let low = lists.first?.rows!.count == 1 && level == nil && lead.squares == nil && parts == nil && next == nil
    return VStack(alignment: .leading, spacing: 0) {
      figure(room, most, says: says && !low)
      Spacer(minLength: next == nil ? 4 : Space.foot)
      if low, says { said(most, room) }
      drawn(room)
      if let next { pair(next) }
    }
  }

  // The parts that have room. Few parts with levels have thick bars in a large widget, and parts with no levels have rows as a list has them.
  private func pieces(_ parts: [Tile.Part], _ room: CGSize) -> some View {
    let drawn = parts.contains { $0.level != nil }, table = large && !drawn && CGFloat(parts.count) * lowest(false) <= room.height, thick = large && drawn && level == nil && parts.count <= 4 && room.height / CGFloat(parts.count) >= 52 * grown
    let bar: CGFloat = !drawn ? 0 : thick ? 16 : large && parts.count < 7 ? 8 : 4, row = 20 * grown + (drawn ? bar + 4 : 0)
    let most = min(parts.count, large ? 20 : drawn ? 3 : 4, max(1, Int((room.height + 4) / (row + 4)))), free = room.height - row * CGFloat(most)
    return Parts(parts: parts, most: most, gap: min(Space.apart, free / CGFloat(max(1, most - 1))), bar: bar, high: table ? high(room.height, parts.count, false) : 0, paint: paint, grown: grown)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  // The rows at the second column of a medium widget. Only one row is a main thing, and its detail stands on the line of the words of the first column.
  // When not all the rows fit so, and each has room for its title and its detail in one line, they stand in lines, and more of them fit.
  private func listed(_ room: CGSize) -> some View {
    let all = lists[0].rows!, two = max(1, Int((room.height + 4 - 20 * grown) / (40 * grown + 4)))
    let flat = all.count > two && all.allSatisfy { measure($0.title, Scale.row, .semibold) + 8 + measure(detail($0) ?? "", Scale.note, .regular) <= room.width }
    let per = flat ? max(two, min(all.count, Int((room.height - 20 * grown) / (22 * grown)))) : two, page = page(per), one = page.rows[0]
    return VStack(alignment: .leading, spacing: 4) {
      // The name of the number is not there twice.
      if one.head != name && !one.head.isEmpty || page.pages > 1 { head(one.head == name ? "" : one.head, page) }
      if flat {
        VStack(spacing: 0) { ForEach(Array(page.rows.enumerated()), id: \.offset) { at, one in self.flat(one.row, min(28 * grown, (room.height - 20 * grown) / CGFloat(per)), room.width, false).fades("\(at)/\(one.row.id)") } }
      } else if page.all == 1 {
        link(one.row) {
          VStack(alignment: .leading, spacing: 4) {
            sentence(one.row.title, bad: one.row.urgent == true, words, room.width).frame(maxHeight: .infinity, alignment: .topLeading)
            if let detail = detail(one.row) { Text(detail).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1) }
          }
        }
      } else {
        ViewThatFits(in: .vertical) { rows(page, room.width, 12); rows(page, room.width, 4); rows(page, room.width, 8, all: false); rows(page, room.width, 4, all: false) }
      }
    }
  }
  private func rows(_ page: Page, _ room: CGFloat, _ gap: CGFloat, all: Bool = true) -> some View {
    VStack(alignment: .leading, spacing: gap) {
      ForEach(Array(page.rows.enumerated()), id: \.offset) { at, one in line(one.row, nil, room, below: true, all: all).fades("\(at)/\(one.row.id)") }
    }
  }

  // One or two further numbers are pairs, each with its name above it. More of them, or larger text, stand in one line, so that none is lost.
  private func others(_ room: CGFloat) -> some View {
    func lines(_ count: Int) -> some View { VStack(spacing: 0) { ForEach(0..<count, id: \.self) { at in if at > 0 { Spacer(minLength: 4).frame(maxHeight: Space.apart) }; fact(facts[at], nil, room) } } }
    return ViewThatFits(in: .vertical) {
      ForEach((1...min(4, facts.count)).reversed(), id: \.self) { count in
        if count > 2 { lines(count) }
        VStack(alignment: .leading, spacing: 0) { ForEach(0..<count, id: \.self) { at in if at > 0 { Spacer(minLength: 4).frame(maxHeight: count > 2 ? .infinity : 16) }; pair(facts[at]) } }
        if count < 3 { lines(count) }
      }
    }
  }

  private func chart(_ bars: [Double]) -> some View {
    Chart(bars: bars, before: before, gap: bars.count > 14 ? 2 : bars.count > 7 && before == nil ? 3 : 5, paint: paint).id(lead.bars).transition(.opacity)
  }

  // MARK: Large

  @ViewBuilder private func tall(_ room: CGSize) -> some View {
    let gap = grown > 1.3 ? Space.inside : Space.apart // Very large text needs the room for the rows.
    VStack(alignment: .leading, spacing: 0) {
      if !periods.isEmpty { title.padding(.bottom, 4) }
      figure(room.width, main)
      if alone || lead.squares?.count == 1 && facts.isEmpty && lists.isEmpty {
        Spacer(minLength: 0)
        drawn(room.width)
      } else {
        if level != nil { drawn(room.width).padding(.top, gap) } else if let squares = lead.squares { lanes(squares, room.width).padding(.top, gap) }
        GeometryReader { frame in if let parts { pieces(parts, frame.size) } else { rest(frame.size) } }.padding(.top, gap)
      }
      last.padding(.top, Space.foot)
    }
  }

  // The chart has the height that the rows leave, and the rows keep room for it.
  private func rest(_ room: CGSize) -> some View {
    let chart = bars == nil ? 0 : 58 + (days != nil ? 17 * grown : 0)
    let listed = lists.reduce(0) { $0 + $1.rows!.count }, wanted = min(listed > 0 ? listed : facts.count, bars == nil ? 12 : family.tall ? 6 : 3), wraps = listed > 0 && wraps(room.width), least = lowest(wraps)
    let block = listed > 0 && !facts.isEmpty ? 36 * grown + 12 : 0
    // One list with no name has no line for it when all its rows fit.
    let bare = lists.count == 1 && lists[0].label.isEmpty && listed <= wanted && CGFloat(listed) * least <= room.height - chart - block
    func most(_ free: CGFloat) -> Int { listed > 0 ? fits(free - (bare ? 0 : heads), wanted, least) : min(wanted, max(0, Int(free / least))) }
    // With no room for one row, the numbers above the list go first, and then the list.
    let columns = most(room.height - chart - block) > 0 ? block : 0
    let free = room.height - chart - columns, count = most(free), named = listed > 0 && !bare ? heads * CGFloat(self.most(count)) : 0
    let high = high(free - named, count, wraps)
    return VStack(alignment: .leading, spacing: 0) {
      if let bars {
        VStack(spacing: 4) {
          self.chart(bars)
          if let days { days }
        }
        .padding(.bottom, count > 0 ? Space.apart : 0)
      }
      if listed > 0, count > 0 {
        if columns > 0 {
          HStack(alignment: .top, spacing: 16) { ForEach(Array(facts.prefix(3).enumerated()), id: \.offset) { pair($0.element) } }.frame(height: columns, alignment: .topLeading)
        }
        let page = page(count)
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(page.rows.enumerated()), id: \.offset) { at, one in
            // The buttons stand in the first line, and each next list has its name above its rows.
            if !bare, at == 0 || page.rows[at - 1].list != one.list { head(one.head, at == 0 ? page : nil).frame(height: heads, alignment: at == 0 ? .top : .center) }
            line(one.row, high, room.width).overlay(alignment: .top) { rule }.fades("\(at)/\(one.row.id)")
          }
        }
        .frame(height: high * CGFloat(count) + named, alignment: .top)
      } else if count > 0 {
        ForEach(0..<count, id: \.self) { at in fact(facts[at], facts[at].note, room.width).frame(height: high).overlay(alignment: .top) { rule } }
      }
    }
  }

  // The rows of a large widget share the free height up to 56 points, so that the words stand clear of the next row. A row has at least
  // 44 points, or 48 when a title needs two lines. Such a title has its detail below it in the extra large size, where a row can have 72.
  private func lowest(_ wraps: Bool) -> CGFloat { (wraps ? 48 : Space.row) * grown }
  private func high(_ free: CGFloat, _ rows: Int, _ wraps: Bool) -> CGFloat {
    max(lowest(wraps), min((family.tall && wraps ? 72 : 56) * grown, free / CGFloat(max(1, rows))))
  }
  private func wraps(_ room: CGFloat, below: Bool = false) -> Bool { lists.contains { $0.rows!.contains { split($0, room, below).two } } }

  // The most rows for each page, so that each page has room for its rows and for the names of its next lists. 0: not even one.
  private func fits(_ free: CGFloat, _ wanted: Int, _ least: CGFloat) -> Int {
    (1...max(1, wanted)).last { CGFloat($0) * least + heads * CGFloat(most($0) - 1) <= free } ?? 0
  }
  private var heads: CGFloat { 16 * grown + Space.inside }
  // The lists that the fullest page shows rows of.
  private func most(_ per: Int) -> Int {
    guard per > 0, !lists.isEmpty else { return 1 }
    let rows = ordered(per).map(\.list)
    return stride(from: 0, to: rows.count, by: per).map { Set(rows[$0...].prefix(per)).count }.max()!
  }

  private func lanes(_ squares: [Tile.Square], _ room: CGFloat) -> some View {
    let name = min(room * 0.4, squares.enumerated().map { measure($1.label, Scale.note, $0 == 0 ? .semibold : .regular) }.max()! + 2)
    let most = CGFloat(squares.map(\.value).max()!), gap: CGFloat = most > 20 || room < 200 ? 2 : 3
    let side = min(14, ((room - name - 8 + gap) / max(1, most) - gap))
    return VStack(alignment: .leading, spacing: 4) {
      ForEach(Array(squares.enumerated()), id: \.offset) { at, one in
        HStack(spacing: 8) {
          Text(one.label).set(Scale.note, at == 0 ? .semibold : .regular).foregroundStyle(at == 0 ? paint.ink : paint.soft).lineLimit(1).frame(width: name, alignment: .leading)
          if one.value == 0 { Text("0").set(Scale.note).foregroundStyle(paint.soft) }
          HStack(spacing: gap) { ForEach(0..<one.value, id: \.self) { _ in Rectangle().fill(at == 0 ? paint.strong : paint.rest).frame(width: side, height: side) } }.widgetAccentable(at == 0)
        }
        .frame(height: 16 * grown).accessibilityElement(children: .ignore).accessibilityLabel("\(one.label): \(one.value)")
      }
    }
  }

  // The figure at the end of a detail, such as an age.
  private static let figure = /(?:(.+) · )?([$€£+−-]?\d[\d.,]*[%a-zA-Z]?(?: [a-zA-Z]{1,7})?)/

  // What stands below the title of a row and beside it, and if the title needs two lines.
  private func split(_ row: Tile.Row, _ room: CGFloat, _ below: Bool) -> (detail: String?, side: String?, two: Bool) {
    let found = below ? nil : (row.detail ?? "").wholeMatch(of: Self.figure), side = found.map { String($0.2) }
    return (detail(row, found.map { String($0.1 ?? "") }), side, measure(row.title, Scale.row, .semibold) > room - (side.map { measure($0, Scale.row, .regular) + 16 } ?? 0))
  }

  // A row of a list that is not a task list. A figure at the end of its detail, such as an age, stands at the end of the row. `below`: all of it stays below the title.
  private func line(_ row: Tile.Row, _ high: CGFloat?, _ room: CGFloat, below: Bool = false, all: Bool = false) -> some View {
    let (detail, side, two) = split(row, room, below)
    return link(row) {
      HStack(alignment: .firstTextBaseline, spacing: 16) {
        VStack(alignment: .leading, spacing: 0) {
          called(row).set(Scale.row, .semibold).lineLimit(two ? 2 : 1)
          if !two || all || (high ?? 0) >= 64 * grown, let detail { Text(detail).set(Scale.note).foregroundStyle(paint.soft).lineLimit(all ? 2 : 1) }
        }
        .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
        if let side { Text(side).set(Scale.row).foregroundStyle(paint.ink).lineLimit(1).fixedSize() }
      }
      .frame(height: high)
    }
  }

  // All the numbers have their unit, or none of them when one has no room for it in a line.
  private func united(_ room: CGFloat) -> Bool {
    facts.prefix(3).allSatisfy { measure($0.label, Scale.row, .regular) + measure($0.value!, Scale.row, .semibold) + measure(" " + ($0.unit ?? ""), Scale.note, .regular) + 9 <= room }
  }

  // A number in a row, and in a pair with its name above it.
  private func fact(_ tile: Tile, _ note: String?, _ room: CGFloat) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 0) {
      VStack(alignment: .leading, spacing: 0) {
        Text(tile.label).set(Scale.row).foregroundStyle(paint.ink).lineLimit(note == nil ? 2 : 1)
        if let note { told(note, tile.note_tone).lineLimit(1).set(Scale.note) }
      }
      Spacer(minLength: 8)
      amount(tile, united(room)).layoutPriority(1)
    }
    .accessibilityElement(children: .combine)
  }

  private func pair(_ tile: Tile) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(tile.label).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1)
      ViewThatFits(in: .horizontal) { amount(tile, true); amount(tile, false) }
    }
    .frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
  }

  private func amount(_ tile: Tile, _ unit: Bool) -> some View {
    let value = Text(tile.value!).font(size(Scale.row, .semibold)), unit = unit ? tile.unit ?? "" : ""
    return (unit.isEmpty ? value : value + Text(" " + unit).font(size(Scale.note)).foregroundStyle(paint.soft))
      .foregroundStyle(tile.tone == "bad" ? paint.bad : paint.ink).lineLimit(1).set(Scale.row).contentTransition(.numericText())
  }

  // MARK: Pages of a list

  private struct Line { let at, list: Int; let head: String; let row: Tile.Row }
  private struct Page { let rows: [Line]; let all, pages: Int }

  // The rows of all the lists, one list after the other. With more than one page the urgent ones come on the first.
  private func ordered(_ per: Int) -> [Line] {
    let all = lists.enumerated().flatMap { at, list in list.rows!.map { (at, list.label, $0) } }.enumerated().map { Line(at: $0, list: $1.0, head: $1.1, row: $1.2) }
    return all.count <= per ? all : all.filter { $0.row.urgent == true } + all.filter { $0.row.urgent != true }
  }

  // The rows of a page have the order that they were given in. No row is there twice.
  private func page(_ per: Int) -> Page {
    let all = ordered(per)
    let pages = max(1, (all.count + per - 1) / per), first = min(entry.turn.page, pages - 1) * per
    return Page(rows: all.dropFirst(first).prefix(per).sorted { $0.at < $1.at }, all: all.count, pages: pages)
  }

  @ViewBuilder private func head(_ name: String, _ page: Page?) -> some View {
    if let page, page.pages > 1 {
      top([name], name: paint.strong, page.pages)
    } else {
      Text(name).set(Scale.note, .semibold).foregroundStyle(paint.strong).lineLimit(1)
    }
  }

  private func detail(_ row: Tile.Row, _ said: String? = nil) -> String? {
    let words = [said ?? row.detail ?? "", entry.due(row)?.long ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    return words.isEmpty ? nil : words
  }

  // MARK: Parts

  private var periods: [Tile.Period] { small ? [] : tiles[0].periods ?? [] }
  private var name: String { small || periods.isEmpty ? tiles[0].name(with: true) : tiles[0].name(with: false) }

  // The name of the number, and the buttons of the periods. When these leave no room for the name, one button goes to the next period.
  private var title: some View {
    func line(_ buttons: some View) -> some View { HStack(spacing: 8) { label(name, 1); Spacer(minLength: 0); buttons } }
    return ViewThatFits(in: .horizontal) { line(choice(10)); line(choice(6)); line(choice(10, one: true)) }.frame(height: 16 * grown)
  }

  private func choice(_ side: CGFloat, one: Bool = false) -> some View {
    let chosen = periods.firstIndex { $0.label == entry.turn.period } ?? 0
    return HStack(spacing: 0) {
      ForEach(Array(periods.enumerated()).filter { !one || $0.offset == chosen }, id: \.offset) { at, period in
        Button(intent: TurnPeriod(item.id, "\(family)", one ? periods[(at + 1) % periods.count].label : period.label)) {
          HStack(spacing: 5) {
            Text(period.label).font(size(Scale.note, .semibold, most: 1.2)).lineLimit(1)
            if one { Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).accessibilityLabel("Next period") }
          }
          .foregroundStyle(at == chosen ? paint.on : paint.ink).padding(.horizontal, side).frame(minWidth: 40).frame(height: 24).background(at == chosen ? paint.button : .clear, in: Capsule()).padding(.vertical, 4).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityAddTraits(at == chosen ? .isSelected : [])
      }
    }
    .background { Capsule().fill(paint.track.opacity(mode == .fullColor ? 1 : 0.65)).padding(.vertical, 4) }
  }

  private func label(_ words: String, _ lines: Int = 2) -> some View {
    Text(words).set(Scale.note, .semibold).foregroundStyle(lead.tasks == true ? paint.ink : paint.strong).lineLimit(lines).widgetAccentable()
  }

  private var bad: Bool { lead.tone == "bad" || level != nil && lead.note_tone == "bad" }

  // The next step of the scale when it does not fit. Words take the lines that they need.
  @ViewBuilder private func number(_ most: CGFloat, _ room: CGFloat) -> some View {
    let bad = lead.tone == "bad"
    if lead.text == true {
      sentence(value, bad: bad, words, room, below: said(most, room))
    } else if !value.isEmpty {
      let one = step(most, room), words = one < 20 && value.contains(" "), points = words ? 20 : one
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text(value).tracking(points * grown * -0.025).foregroundStyle(bad ? paint.bad : paint.ink).set(points, .bold).lineLimit(words ? 3 : 1).contentTransition(.numericText())
        if let unit = lead.unit, taken(most, room) <= room { Text(unit).set(Scale.note).foregroundStyle(paint.soft).lineLimit(1) }
      }
      .frame(height: words ? nil : Scale.high[one]! * grown).padding(.leading, one < 34 ? 0 : -1) // A large digit has room at its left.
    }
  }
  private func step(_ most: CGFloat, _ room: CGFloat) -> CGFloat {
    Scale.steps.first { $0 <= most && measure(value, $0, .bold) - $0 * grown * 0.025 * CGFloat(value.count) <= room } ?? Scale.row
  }
  // The width of the number with its unit.
  private func taken(_ most: CGFloat, _ room: CGFloat) -> CGFloat { measure(value, step(most, room), .bold) + (lead.unit.map { 4 + measure($0, Scale.note, .regular) } ?? 0) }

  // Bad news of the main number has its place in each size, before the bars and the other numbers.
  private var news: Bool { warned || lead.delta.map { $0.up != true } == true }
  private var warned: Bool { lead.note_tone == "bad" && lead.note?.isEmpty == false }

  // How the number changed and since when, or a note, or that a list is empty. The unit comes first when it has no room beside the number.
  // Then the next words start a line when they have no room beside the unit, so no dot ends a line. The change stands alone when all of
  // it does not fit in the one line that it has there or in a small widget.
  private func said(_ most: CGFloat, _ room: CGFloat, short: Bool = false) -> AnyView? {
    let unit = lead.unit.flatMap { $0.isEmpty || lead.text == true || taken(most, room) <= room ? nil : $0 }, empty = alone ? tiles.first { $0.kind == "list" }.map { $0.none("Nothing yet") } : nil
    let note = lead.note ?? empty, before = unit.map { measure($0 + " · ", Scale.note, .regular) } ?? 0
    var words = note.map { told($0, lead.note_tone) }, breaks = before + measure(String(note?.prefix { $0 != " " } ?? ""), Scale.note, .semibold) > room
    if let delta = lead.delta, delta.up != true || !warned {
      let up = delta.up ?? false, change = "\(delta.rise ?? up ? "↑" : "↓")\u{a0}\(delta.text)", against = delta.label.map { " " + $0 } ?? ""
      let first = measure(change, Scale.note, .semibold), all = first + measure(against, Scale.note, .regular)
      words = Text(change).font(size(Scale.note, .semibold)).foregroundStyle(up ? paint.ink : paint.bad)
      breaks = before + first > room
      if !small && !short && !breaks || (breaks ? 0 : before) + all <= room { words = words! + Text(against).font(size(Scale.note)).foregroundStyle(paint.soft) }
    }
    if let unit { words = Text(words == nil ? unit : unit + (breaks ? "\n" : " · ")).font(size(Scale.note)).foregroundStyle(paint.soft) + (words ?? Text("")) }
    return words.map { AnyView($0.set(Scale.note).lineLimit(2)) }
  }
  private func told(_ note: String, _ tone: String?) -> Text {
    let color = tone == "good" ? paint.good : tone == "bad" ? paint.bad : nil
    return Text(note).font(size(Scale.note, color == nil ? .regular : .semibold)).foregroundStyle(color ?? paint.soft)
  }

  // The letters of the days, when each bar is one day and the last one is the day of the update.
  private var days: AnyView? {
    guard let bars, let count = lead.periods != nil ? periods.first(where: { $0.label == entry.turn.period }) ?? periods.first : nil,
          let number = count.label.wholeMatch(of: /(\d+) days?/).flatMap({ Int($0.1) }), number == bars.count, number > 2, let at = Shelf.date(item.at) else { return nil }
    let calendar = Calendar.current
    func day(_ back: Int) -> Date { calendar.date(byAdding: .day, value: -back, to: at)! }
    let row = HStack(spacing: number > 14 ? 0 : 5) {
      if number <= 14 {
        ForEach(0..<number, id: \.self) { i in
          Text(day(number - 1 - i).formatted(.dateTime.weekday(.narrow))).fontWeight(i == number - 1 ? .bold : .regular).foregroundStyle(i == number - 1 ? paint.strong : paint.soft).frame(maxWidth: .infinity)
        }
      } else {
        Text(day(number - 1).formatted(.dateTime.month(.abbreviated).day())).foregroundStyle(paint.soft)
        Spacer(minLength: 0)
        Text(day(0).formatted(.dateTime.month(.abbreviated).day())).fontWeight(.bold).foregroundStyle(paint.strong)
      }
    }
    return AnyView(row.font(size(11)).lineLimit(1).frame(height: 13 * grown).accessibilityHidden(true))
  }

  // A percentage from 1 to 100 has a meter too, when nothing else stands beside it. Less than that shows nothing in a meter.
  private var level: Double? {
    lead.level.map { min(1, max(0, $0)) } ?? (bars == nil && parts == nil && lead.squares == nil ? value.wholeMatch(of: /(\d+(?:\.\d+)?)%/).flatMap { Double($0.1) }.flatMap { (1...100).contains($0) ? $0 / 100 : nil } : nil)
  }

  private var rule: some View { Rectangle().fill(paint.line).frame(height: 1) }
  private func size(_ points: CGFloat, _ weight: Font.Weight = .regular, most: CGFloat = 9) -> Font { .system(size: points * min(most, grown), weight: weight) }
  // The width in the text size of the person.
  private func measure(_ text: String, _ points: CGFloat, _ weight: UIFont.Weight) -> CGFloat {
    ceil((text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: points * grown, weight: weight)]).width)
  }
  @ViewBuilder private func link(_ row: Tile.Row, @ViewBuilder _ words: () -> some View) -> some View {
    if !small, let url = row.url.flatMap({ URL(string: $0) }) { Link(destination: url) { words().contentShape(Rectangle()) } } else { words() }
  }
}

extension Tile.Row {
  // When not all of them fit, the urgent ones get a place first. Those that are shown keep their order.
  static func chosen(_ rows: [Tile.Row], _ most: Int) -> [Tile.Row] {
    let urgent = rows.indices.filter { rows[$0].urgent == true }, rest = rows.indices.filter { rows[$0].urgent != true }
    return (urgent + rest).prefix(most).sorted().map { rows[$0] }
  }
}

extension Tile {
  // What a list with no rows says.
  func none(_ words: String) -> String { empty.flatMap { $0.isEmpty ? nil : $0 } ?? words }

  // The tile with the values of one of its periods, the first when none has this name.
  func at(_ period: String?) -> Tile {
    guard let one = periods?.first(where: { $0.label == period }) ?? periods?.first else { return self }
    var tile = self
    (tile.value, tile.unit, tile.note, tile.note_tone, tile.delta, tile.bars) = (one.value, one.unit, one.note, one.note_tone, one.delta, one.bars)
    tile.before = nil
    return tile
  }

  // "Sales, 7 days", or only "Sales" beside the buttons that say the period. A label can name the first period already.
  func name(with period: Bool) -> String {
    guard let first = periods?.first?.label, !first.isEmpty else { return label }
    let short = label.hasSuffix(first) ? label.dropLast(first.count).trimmingCharacters(in: CharacterSet(charactersIn: " ,·:-–")) : label
    return !period ? short.isEmpty ? label : short : short.isEmpty ? first : "\(short), \(first)"
  }
}

extension View {
  // `contentTransition(.opacity)` looks the same, but in the simulator of iOS 27 the widget then shows the entry before the last one.
  // The words of another task never move over the old ones: the old ones go first, and the new ones come in the same place.
  func fades(_ id: some Hashable) -> some View {
    self.id(id).transition(.asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.2).delay(0.1)), removal: .opacity.animation(.easeOut(duration: 0.1))))
  }

  // One text size of the scale with the height of its lines, both in the text size of the person. Before iOS 26 a line keeps the height of
  // the system. So it does with `close`, when only that leaves room for all the words.
  func set(_ points: CGFloat, _ weight: Font.Weight = .regular, close: Bool = false) -> some View { modifier(Typed(points: points, weight: weight, close: close)) }
}

private struct Typed: ViewModifier {
  let points: CGFloat
  let weight: Font.Weight
  let close: Bool
  @ScaledMetric(relativeTo: .footnote) private var percent = 100.0

  func body(content: Content) -> some View {
    let text = content.font(.system(size: points * percent / 100, weight: weight))
    if #available(iOS 26.0, *), !close { text.lineHeight(.exact(points: Scale.high[points]! * percent / 100)) } else { text }
  }
}

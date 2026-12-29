package expo.modules.coconutwidgets

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.SpannableStringBuilder
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// The text as TextView draws it: the size in whole pixels and the way to break lines are the same.
internal fun layoutOf(text: CharSequence, pixels: Float, inside: Int, bold: Boolean = false, spacing: Int = 0): StaticLayout {
  val paint = TextPaint().apply { textSize = pixels.roundToInt().toFloat(); if (bold) typeface = Typeface.DEFAULT_BOLD }
  return StaticLayout.Builder.obtain(text, 0, text.length, paint, max(1, inside))
    .setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY).setIncludePad(false).setLineSpacing(spacing.toFloat(), 1f)
    .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setUseLineSpacingFromFallbacks(true) }.build()
}

// The same choice as `partsIn` and `rowsIn` of lib/data.ts: a fault is never what is left out. Rows then keep their order.
private fun rank(row: Row) = when (row.state) { "bad" -> 0; "now" -> 1; "todo" -> 2; "done" -> 4; else -> 3 }

private const val WIDE = Int.MAX_VALUE / 2

// How the rows of one widget look: the height of a bar in dp (0: no bars), if the detail stands beside the title and not
// below it, if a row is a number with its name above it, if it is the only one and so the main thing of its column, the width of the days of tasks,
// and `little`: the state of a part has the size of a detail.
private class Look(val bar: Int = 0, val beside: Boolean = false, val pair: Boolean = false, val only: Boolean = false, val days: Int = 0, var little: Boolean = false)

// The figure at the end of what a row says, such as "6 days", as in `partsOf` of lib/tiles.tsx. Below a large number it stands on the right.
private val FIGURE = Regex("^(?:(.+) · )?([$€£+−-]?\\d[\\d.,]*[%a-z]?(?: [a-z]{1,7})?)$", RegexOption.IGNORE_CASE)

// Draws the tiles of a widget of `width` x `height` dp. Everything is measured here, as a launcher cuts what does not fit:
// the main text takes more lines, then words, rows and the chart go, and it takes the next size of the scale. With less space
// between things less goes. `times`: the last line, from the most words to the fewest. The numbers of dp are those of res/layout.
internal fun tileOf(context: Context, item: Item, size: String, width: Int, height: Int, times: List<String>) =
  listOf(false, true).map { TileViews(context, item, size, width, height, times, it).apply { draw() } }.minBy { it.lost }.views

private class TileViews(private val context: Context, private val item: Item, private val size: String, width: Int, height: Int, private val times: List<String>, tight: Boolean) {
  private val screen = context.resources.displayMetrics
  private val small = size == "small"
  private val medium = size == "medium"
  private val large = size == "large"
  private val face = faceOf(context, item, small)
  private val hue = face.hue
  // The type scale. The main text starts at the size for its place, and takes the next one when it does not fit.
  private val detail = context.resources.getDimension(R.dimen.coconut_widget_detail)
  private val rowText = context.resources.getDimension(R.dimen.coconut_widget_row)
  private val sizes = listOf(sp(48), sp(34), sp(28), sp(20), rowText)
  private val detailSpace = context.resources.getDimensionPixelSize(R.dimen.coconut_widget_detail_space)
  private val rowSpace = context.resources.getDimensionPixelSize(R.dimen.coconut_widget_row_space)
  private val time = times.firstOrNull { layoutOf(it, detail, dp(width - 32).toInt()).lineCount == 1 } ?: times.last()
  private val full = dp(width - 32).toInt()
  private val space = if (tight) 4 else 8 // Above a chart and the last line.
  private val body = dp(height - 32) - high(time, detail, space, full)
  // A wide widget has two columns: the number, and beside it its bars, its parts, all its squares, or the next numbers or list.
  private val gutter = dp((if (tight) 4 else 16) * if (full < dp(248)) 1 else 3)
  private val half = ((full - gutter) / if (tight) 1.8f else 2f).toInt() // The second one.
  private val groups = if (medium && face.rows.isEmpty() && face.squares.size > 1) lanes(half)?.takeIf { it.height <= body } else null
  private val aside = medium && face.main.isNotEmpty() && face.kind != Kind.TASK && (groups != null || face.bars.isNotEmpty() || face.rows.isNotEmpty())
  private val inside = if (aside) (full - gutter).toInt() - half else full
  private val bare = tight && aside && face.kind == Kind.LIST // Two titles alone, where a detail leaves room for only one.

  private fun sp(points: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, points.toFloat(), screen)
  private fun dp(points: Int) = points * screen.density
  private fun high(text: CharSequence, pixels: Float, above: Int, room: Int = inside) =
    if (text.isEmpty()) 0f else (if (pixels == rowText) rowSpace else detailSpace).let { layoutOf(text, pixels, room, spacing = it).height + it + ceil(dp(above)) }
  private fun wide(text: CharSequence, pixels: Float, bold: Boolean = false) = if (text.isEmpty()) 0f else ceil(layoutOf(text, pixels, WIDE, bold).getLineWidth(0))

  // No word breaks in two.
  private fun fits(text: String, pixels: Float, lines: Int, room: Float) = layoutOf(text, pixels, inside, true).let { drawn ->
    drawn.lineCount <= lines && drawn.height <= room && text.split(' ').all { wide(it, pixels, true) <= inside }
  }
  private fun largest(text: String, from: Float, to: Float, lines: Int, room: Float) =
    sizes.firstOrNull { it in to..from && fits(text, it, lines, room) }

  val views = RemoteViews(context.packageName, R.layout.coconut_widget_tile)
  var lost = 0 // How many things have no room.

  // From Android 12 the launcher reads the color, so a switch to dark or light needs no new drawing.
  private fun RemoteViews.paint(view: Int, method: String, color: Int) =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setColor(view, method, color) else setInt(view, method, context.getColor(color))

  private fun RemoteViews.show(view: Int, text: CharSequence, color: Int, size: Float = detail) {
    setTextViewText(view, text)
    setTextViewTextSize(view, TypedValue.COMPLEX_UNIT_PX, max(1f, size).roundToInt().toFloat())
    setViewVisibility(view, if (text.isEmpty()) View.GONE else View.VISIBLE)
    paint(view, "setTextColor", color)
  }

  private fun RemoteViews.picture(view: Int, picture: Bitmap, color: Int) {
    setImageViewBitmap(view, picture)
    paint(view, "setColorFilter", color)
  }

  private fun RemoteViews.chart(place: Int, drawing: Drawing?, strong: Int, rest: Int, names: CharSequence? = null) {
    removeAllViews(place) // The launcher can draw on the views that it has.
    setViewVisibility(place, if (drawing == null) View.GONE else View.VISIBLE)
    if (drawing == null) return
    if (names != null) return addView(place, RemoteViews(context.packageName, R.layout.coconut_widget_lanes).apply {
      show(R.id.coconut_widget_lanes_names, names, hue.ink)
      chart(R.id.coconut_widget_lanes_squares, drawing, strong, rest)
    })
    addView(place, RemoteViews(context.packageName, R.layout.coconut_widget_drawing).apply {
      picture(R.id.coconut_widget_drawing_rest, drawing.rest, rest)
      picture(R.id.coconut_widget_drawing_strong, drawing.strong, strong)
    })
  }

  fun draw() {
    val column = if (medium && gutter > dp(16) && face.count.isNotEmpty() && wide(face.label, detail, true) + dp(8) <= full - half) half else 0
    val count = if (face.count.isEmpty()) 0 else (max(column.toFloat(), wide(face.count, detail)) + dp(8)).toInt()
    // A label that is too long for two lines loses its last part, such as a time.
    fun label(text: String) = layoutOf(text, detail, inside - count, true, detailSpace)
    val name = if (label(face.label).lineCount > 2) face.label.replace(Regex(" · [^·]*$"), "") else face.label
    val meter = if (face.level == null) 0 else dp(8).toInt()
    var under = detail // The size of the line below the main text.
    // What is left for the main text and what is below it, under a label of so many lines.
    fun room(names: Int, lines: Pair<String, CharSequence> = "" to "") = body - (if (name.isEmpty() || names == 0) 0 else label(name).run { getLineTop(minOf(names, lineCount)) } + detailSpace) -
      (if (face.main.isEmpty()) 0f else ceil(dp(4))) - high(lines.first, rowText, 8) - high(lines.second, under, 4)

    // Squares with no name are only for the number itself. The groups have their names when there is room.
    val single = if (face.counted && groups == null) oneGroup() else null
    val squares = if (groups != null || (small || aside) && single != null || face.squares.size < 2) single else lanes(inside)?.takeIf { it.height + dp(space) <= room(1) - sp(30) } ?: single

    // In a small widget the line under a meter is the first part that has a state, else the note.
    val parts = face.rows.filter { it.state.isNotEmpty() }
    val one = if (!small || face.level == null) null
      else parts.minByOrNull(::rank) ?: face.lines[0].second.takeIf { it.isNotEmpty() }?.let { Row("$it", state = if (face.lineColor == R.color.coconut_widget_words_bad) "note bad" else "note") }
    // Only a large widget has rows below a task.
    val rows = if (one != null) listOf(one) else if (!large && face.kind == Kind.TASK || small && face.kind == Kind.LIST && face.main.isNotEmpty()) emptyList() else face.rows
    // A date that is wider than the widget in bold is regular, so that it does not break.
    var lines = if (small && (one != null || face.parted)) listOf("" to "") else face.lines.map { (question, line) -> question to if (line.split(' ').all { wide(it, detail, true) <= inside }) line else "$line" }

    // The main text has the size that it can have beside a small chart, meter or row.
    val meterHigh = if (meter == 0) 0f else meter + dp(space)
    val more = when {
      squares != null -> squares.height + dp(space)
      aside -> 0f
      face.bars.isNotEmpty() -> dp(if (large) 100 else 44)
      rows.isNotEmpty() && face.main.isNotEmpty() && (small || large) -> sp(if (one == null) 40 else 24) + dp(6)
      else -> 0f
    }
    val number = face.number && (!face.main.contains(' ') || fits(face.main, sp(20), 1, room(1)))
    val alone = !small && !number && !aside && meter == 0 && more == 0f // Words that have the whole widget are larger.
    if (alone) under = rowText
    val most = sp(if (number) (if (large) 48 else 34) else if (alone) (if (large) 34 else 28) else if (large) 28 else 20)
    val high = if (number) 1 else 5
    val least = sp(20) // Below this size the main text is no larger than a row, so the chart goes.
    // Bad news about the number comes before the chart and the other numbers, but not before the number.
    val urgent = lines.size > 1 && face.lineColor == R.color.coconut_widget_words_bad &&
      (face.main.isEmpty() || largest(face.main, most, rowText, high, room(1, lines[lines.size - 2])) != null)
    if (urgent) lines = lines.dropLast(1)
    var kept = 0f
    var best = 0f
    if (face.main.isNotEmpty()) for ((keep, smallest) in listOf(meterHigh + more to least, meterHigh to least, 0f to rowText)) {
      kept = keep
      best = largest(face.main, most, smallest, high, room(1, if (urgent) lines.last() else "" to "") - keep) ?: continue
      break
    }
    if (best == 0f) best = rowText
    // The unit stands beside the number when it fits there, else in the line below, but it takes no place from bad news.
    val unit = wide(face.unit, detail)
    val beside = unit > 0 && number && wide(face.main, best, true) + dp(4) + unit <= inside
    val below = if (beside || face.unit.isEmpty()) lines else lines.map { (question, line) ->
      question to if (line.isEmpty()) face.unit else if (face.lineColor == R.color.coconut_widget_words_bad) line else SpannableStringBuilder(face.unit).append(" · ").append(line)
    } + if (urgent) lines.last() else "" to ""
    // Other words have a place only while the main text stays near the size that it has alone.
    var names = 2
    // Bars with no number leave the words only what they do not need.
    var words = if (face.main.isNotEmpty()) below[0] else below.firstOrNull { room(2, it) >= if (urgent) 0f else dp(44) } ?: ("" to "")
    var pixels = 0f
    if (face.main.isNotEmpty()) {
      search@ for (tried in 2 downTo 1) for (some in below) {
        names = tried
        words = some
        pixels = largest(face.main, best, best * 0.7f, high, room(tried, some) - kept) ?: continue
        break@search
      }
      if (pixels == 0f) {
        // Nothing fits well. The fewest words stay, or more of them that are no higher.
        words = below.first { room(names, it) >= room(names, below.last()) }
        pixels = largest(face.main, best, 0f, high, room(names, words) - kept) ?: 0f
      }
      if (pixels == 0f) {
        names = 0 // The label goes last.
        // A number with its end cut is wrong, so there the text setting of the person no longer counts.
        pixels = largest(face.main, best, 0f, high, room(0, words) - kept) ?: if (number) min(dp(15), rowText) else rowText
      }
    }
    val main = layoutOf(face.main, pixels, inside, true)
    val limit = (1..if (number) 1 else main.lineCount).lastOrNull { main.getLineTop(it) <= room(names, words) } ?: 1
    var left = room(names, words) - (if (face.main.isEmpty()) 0 else main.getLineTop(limit))
    lost += below.indexOf(words) + (if (label(name).lineCount > names) 1 else 0) + (if (main.lineCount > limit) 1 else 0)

    views.paint(R.id.coconut_widget_root, "setBackgroundColor", hue.ground)
    views.show(R.id.coconut_widget_title, if (names == 0) "" else name, hue.strong)
    views.setInt(R.id.coconut_widget_title, "setMaxLines", names)
    views.show(R.id.coconut_widget_count, face.count, hue.soft)
    views.setInt(R.id.coconut_widget_count, "setMinWidth", column)
    views.show(R.id.coconut_widget_question, words.first, hue.soft, rowText)
    views.setViewVisibility(R.id.coconut_widget_value, if (face.main.isEmpty()) View.GONE else View.VISIBLE)
    views.setViewPadding(R.id.coconut_widget_value, if (number && pixels >= sp(28)) 0 else dp(1).roundToInt(), 0, 0, 0) // A large digit has room on its left.
    views.show(R.id.coconut_widget_main, face.main, face.mainColor, pixels)
    views.setInt(R.id.coconut_widget_main, "setMaxLines", limit)
    views.show(R.id.coconut_widget_unit, if (beside) face.unit else "", hue.soft)
    views.show(R.id.coconut_widget_line, words.second, if (words.second == face.unit) hue.soft else face.lineColor, under)
    views.show(R.id.coconut_widget_time, time, hue.soft)
    views.setViewPadding(R.id.coconut_widget_time, 0, dp(space).toInt(), 0, detailSpace)

    val level = face.level?.takeIf { left >= meterHigh }?.let { meterOf(it, inside, meter, screen.density) }
    views.chart(R.id.coconut_widget_meter, level, if (face.alarm) R.color.coconut_widget_words_bad else hue.strong, hue.line)
    if (level != null) left -= meterHigh
    views.setViewVisibility(R.id.coconut_widget_space, if (face.kind == Kind.TASK || face.kind == Kind.LIST && face.main.isEmpty() || large && rows.isNotEmpty()) View.GONE else View.VISIBLE)
    views.setViewVisibility(R.id.coconut_widget_side, if (aside) View.VISIBLE else View.GONE)
    val each = (full + dp(48).roundToInt()) / 2 // The columns of the layout lie 48 over each other.
    views.setViewPadding(R.id.coconut_widget_first, 0, 0, if (aside) each - inside else 0, 0)
    views.setViewPadding(R.id.coconut_widget_side, each - half, if (groups == null) 0 else (body - groups.height).toInt(), 0, 0)
    views.removeAllViews(R.id.coconut_widget_side)
    views.removeAllViews(R.id.coconut_widget_rows)
    var chart: Drawing? = null
    if (face.bars.isNotEmpty() && !aside) {
      // In a large widget the rows below take what the chart can miss.
      if (large) left -= rows(R.id.coconut_widget_rows, rows, full, left - dp(100 + space), 3)
      val tall = (left - dp(space + 4)).toInt()
      if (tall >= dp(16)) chart = barsOf(if (small) face.bars.takeLast(14) else face.bars, if (small) face.before.takeLast(14) else face.before, inside, tall, screen.density)
    }
    if (squares != null && left >= squares.height + dp(space)) {
      left -= squares.height + dp(space)
      chart = squares.drawing
    }
    views.chart(R.id.coconut_widget_chart, chart, hue.strong, hue.rest, squares?.names)
    for (place in listOf(R.id.coconut_widget_meter, R.id.coconut_widget_chart)) views.setViewPadding(place, 0, dp(space).toInt(), 0, 0)
    if (chart == null && (squares != null || face.bars.isNotEmpty() && !aside) || level == null && meter > 0) lost++
    val bars = rows.any { it.level != null }
    when {
      aside && face.bars.isNotEmpty() -> views.chart(R.id.coconut_widget_side, barsOf(face.bars, face.before, half, body.toInt(), screen.density), hue.strong, hue.rest)
      groups != null -> views.chart(R.id.coconut_widget_side, groups.drawing, hue.strong, hue.rest, groups.names)
      face.bars.isNotEmpty() || rows.isEmpty() -> Unit
      aside -> {
        val high = rows(R.id.coconut_widget_side, rows, half, body, if (bare) 2 else if (bars) 3 else 4)
        // The words below the number stand on the line of those below the only row beside it.
        if (face.kind == Kind.LIST && high == body && chart == null && level == null) views.setViewPadding(R.id.coconut_widget_line, 0, left.toInt(), 0, detailSpace)
      }
      else -> if (rows(R.id.coconut_widget_rows, rows, full, left, if (small) (if (face.kind == Kind.LIST) 2 else 3) else if (face.main.isEmpty() && !large) 4 else if (large && !bars) 8 else 6) == 0f && face.main.isEmpty()) squeezed(rows.minByOrNull(::rank)!!, room(1) - dp(4), room(2) - dp(4))
    }
    views.setContentDescription(R.id.coconut_widget_root, spoken())
  }

  // With very large text not one row of a list fits in a small widget. Its first title is then the main text.
  private fun squeezed(row: Row, room: Float, less: Float) {
    views.setViewVisibility(R.id.coconut_widget_value, View.VISIBLE)
    views.show(R.id.coconut_widget_main, row.title, colorOf(row), rowText)
    val title = layoutOf(row.title, rowText, inside, true)
    views.setInt(R.id.coconut_widget_title, "setMaxLines", if (title.height <= less) 2 else 1)
    views.setInt(R.id.coconut_widget_main, "setMaxLines", (1..title.lineCount).lastOrNull { title.getLineTop(it) <= room } ?: 1)
    said += row.title
  }

  // The squares with their height, and the names of the groups when each has a line of its own.
  private class Squares(val drawing: Drawing, val height: Int, val names: CharSequence? = null)

  // The squares of the first group, in two lines when there are many.
  private fun oneGroup(): Squares {
    val count = face.squares[0].second
    val lines = if (count > 12) 2 else 1
    val across = max(1, (count + lines - 1) / lines)
    val gap = dp(3)
    val side = min(dp(if (large) 24 else if (medium) 12 else 16), (inside + gap) / across - gap)
    val high = ceil(lines * side + (lines - 1) * gap).toInt()
    val all = (0 until lines).map { Line(side / 2 + it * (side + gap), min(across, count - it * across), true) }
    return Squares(squaresOf(all, side, gap, inside, high, screen.density), high)
  }

  // Nothing when the names leave too little room for squares that a person can count.
  private fun lanes(room: Int): Squares? {
    val names = SpannableStringBuilder()
    face.squares.forEachIndexed { at, (name, count) ->
      if (at > 0) names.append("\n")
      // A group of none has no square, so its words say it.
      names.append(if (count == 0) "$name 0" else name, StyleSpan(if (at == 0) Typeface.BOLD else Typeface.NORMAL), 0)
    }
    val text = layoutOf(names, detail, WIDE, spacing = dp(5).roundToInt())
    val width = room - dp(8) - (0 until text.lineCount).maxOf { ceil(text.getLineWidth(it)) }
    if (width < room / 2) return null
    val most = max(1, face.squares.maxOf { it.second })
    val gap = dp(if (most > 10) 2 else 3)
    val side = min(dp(14), (width + gap) / most - gap)
    if (side < dp(4)) return null
    val lines = face.squares.mapIndexed { at, group -> Line(text.getLineBaseline(at) - detail * 0.36f, group.second, at == 0) }
    return Squares(squaresOf(lines, side, gap, width.toInt(), text.height, screen.density), text.height, names)
  }

  // A row with its texts measured, or a line such as "3 more". `size`: that of its title. `column`: the width of a value that
  // starts at the second column.
  private class Drawn(val row: Row, val title: CharSequence, val size: Float, val height: Float, val value: CharSequence = "", val below: CharSequence = "",
    val column: Int = 0)
  private fun line(text: CharSequence, size: Float, width: Int) = Drawn(Row(""), text, size, layoutOf(text, size, width, spacing = rowSpace).height + rowSpace.toFloat())

  private fun strongOf(row: Row) = face.kind != Kind.PART || row.state == "now" || row.state == "note bad" || row.bad && face.parted

  // The state of a part, which stands on the right when it has no value.
  private fun wordOf(row: Row) = if (face.kind == Kind.PART && face.parted) STATES[row.state]?.let(context::getString) else null

  private fun drawn(row: Row, look: Look, width: Int): Drawn {
    if (look.pair) return line(row.title, detail, width).let { Drawn(row, it.title, detail, it.height + high(bold(row.value), rowText, 0, width), below = bold(row.value)) }
    val part = face.kind == Kind.PART
    val strong = strongOf(row)
    val title = if (strong) bold(row.title) else row.title
    val size = if (row.state.startsWith("note")) detail else if (look.only) sizes.first { it <= rowText || it <= sp(20) && fits(row.title, it, 3, body * 0.6f) } else rowText
    val word = wordOf(row)
    val room = width - (if (look.days == 0) 0f else look.days + dp(8))
    fun taken(text: CharSequence) = if (text.isEmpty()) 0f else wide(text, if (look.beside || look.little) detail else size) + dp(8)
    val figure = if (large && face.kind == Kind.LIST && face.main.isNotEmpty()) FIGURE.matchEntire(row.detail) else null
    var value: CharSequence = if (part && row.value.isNotEmpty()) bold(row.value) else if (look.beside) row.detail else figure?.run { groupValues[2] }.orEmpty()
    var below: CharSequence = if (look.beside || bare) "" else if (look.days == 0 && row.due != null) row.due.words else figure?.run { groupValues[1] } ?: row.detail
    val alone = wide(title, size)
    // The value starts at the second column. When the title or the value needs more, the value stands on the right, if both fit.
    val column = if (look.beside && gutter > dp(16) && alone + dp(8) <= width - half && taken(value) - dp(8) <= half) half else 0
    // The title comes first: a long detail goes, the value of a state gives its place to the shorter word, and a value that would break a word moves below.
    if (word != null) value = listOf(row.value, word).filter { it.isNotEmpty() }.map { if (strong) bold(it) else it }.firstOrNull { taken(it) + alone <= room } ?: ""
    else if (look.beside && column == 0 && taken(value) + alone > room) value = ""
    val longest = row.title.split(' ').maxOf { wide(it, size, strong) }
    if (longest > room) lost++
    if (value.isNotEmpty() && longest > room - taken(value)) { below = value; value = "" }
    val text = layoutOf(title, size, (room - if (column > 0) column + dp(8) else taken(value)).toInt(), spacing = rowSpace)
    val words = text.height + rowSpace + if (look.days == 0) high(below, detail, 0, room.toInt()) else high("1", detail, 0)
    return Drawn(row, title, size, words + if (look.bar > 0 && row.level != null) ceil(dp(4 + look.bar)) else 0f, value, below, column)
  }

  // Draws as many of the rows as fit in `room`, `most` lines at the most, and gives the height that they take.
  private fun rows(place: Int, rows: List<Row>, width: Int, room: Float, most: Int): Float {
    if (rows.isEmpty()) return 0f
    val bars = !small && rows.any { it.level != null }
    val part = face.kind == Kind.PART
    // A few parts with bars fill a large widget.
    val few = large && bars && rows.size <= 4 && face.level == null && face.bars.isEmpty()
    val days = (detail * 48 / 13).toInt() // "No date" on one line. With very large text the days have no column of their own.
    val look = when {
      small -> Look()
      few -> Look(16)
      large -> Look(if (bars) 8 else 0, days = if (face.kind == Kind.TASK && days <= full / 4) days else 0)
      else -> Look(if (bars) 4 else 0, beside = face.main.isEmpty(), pair = part && !face.parted && rows.size * (high("1", detail, 0) + high("1", rowText, 4)) <= room + dp(4))
    }
    val rule = large && face.main.isNotEmpty() && !face.parted
    val head = if (face.head.isEmpty()) null else line(bold(face.head), detail, width)
    val top = if (aside) 0f else dp(12) // Above the name of a list. The second column starts at the top.
    val least = dp(if (face.kind == Kind.TASK) 12 else if (rule) space else if (part && small) 1 else 4)
    val widest = if (few) WIDE.toFloat() else dp(if (rule || large && !part || part && aside) 24 else if (small) 8 else 16)
    val order = rows.indices.sortedBy { rank(rows[it]) }
    // When a state has no room, all of them get smaller, and the names keep their size.
    look.little = order.take(if (rows.size > most) max(1, most - 1) else most).map { rows[it] }.any { row -> wordOf(row)?.let { word ->
      wide(row.title, rowText, strongOf(row)) + dp(8) + wide(row.value.ifEmpty { word }, rowText, strongOf(row)) > width
    } ?: false }
    val measured = rows.map { drawn(it, look, width) }
    // The last tries are one row with no "3 more", and then its title alone, so that a fault shows in the smallest widget too.
    for (tried in min(most, rows.size) downTo -1) {
      val count = max(1, tried)
      val only = aside && !part && count == 1
      val hidden = if (tried < 1) 0 else (if (part) rows.size else face.total) - count
      // The words "3 more" take the place of a part. In a small list they come after the rows, when there is room.
      var more = if (hidden > 0 && (part || small)) line(context.getString(R.string.coconut_widget_more, hidden), detail, width) else null
      val shown = if (tried < 0 || only) listOf(rows[order[0]].let { drawn(if (tried < 0) Row(it.title, state = it.state) else it, if (only) Look(only = true) else look, width) }) else order.take(count).let { if (part && count < rows.size) it else it.sorted() }.map { measured[it] }
      // In a small list a long title leaves the other rows to "3 more".
      if (small && !part && count > 1 && shown.any { wide(it.title, it.size) > width }) continue
      val texts = shown.map { it.height }.sum() + (if (head == null) 0f else head.height + top)
      if (!part && more != null && texts + more.height + (count + 1) * least > room) more = null
      val high = texts + (more?.height ?: 0f)
      val lines = if (more == null) count else count + 1
      val gaps = if (aside && head == null) lines - 1 else if (few) lines + 1 else lines
      if ((if (part) lines else count) > most || high + gaps * least > room) continue
      val gap = if (only) dp(4) else min(widest, (room - high) / max(1, gaps))
      lost += rows.size - count + (if (tried < 0) 1 else 0)
      if (head != null) add(place, head, Look(), top, false, hue.strong)
      shown.forEachIndexed { at, one -> add(place, one, look, if (at == 0 && aside && head == null) 0f else gap, rule, colorOf(one.row), if (only) room - high - gap else 0f) }
      if (more != null) add(place, more, Look(), gap, false, hue.soft)
      if (!part) said += shown.map { listOf(it.title, if (it.row.bad) context.getString(R.string.coconut_widget_urgent) else "", it.row.due?.words.orEmpty(), it.row.detail).filter { text -> text.isNotEmpty() }.joinToString(", ") }
      return if (only) room else high + gaps * gap
    }
    lost += rows.size + 1
    return 0f
  }

  private fun colorOf(row: Row) = when (row.state) { "bad", "note bad" -> R.color.coconut_widget_words_bad; "note" -> hue.soft; else -> hue.ink }

  private fun add(place: Int, one: Drawn, look: Look, gap: Float, rule: Boolean, color: Int, push: Float = 0f) {
    val row = RemoteViews(context.packageName, R.layout.coconut_widget_row)
    val above = (if (rule) gap / 2 else gap).toInt()
    row.setViewPadding(R.id.coconut_widget_row, 0, above, 0, 0)
    row.setViewPadding(R.id.coconut_widget_row_words, 0, if (rule) (gap - above - dp(1)).toInt() else 0, 0, 0)
    row.setViewVisibility(R.id.coconut_widget_row_rule, if (rule) View.VISIBLE else View.GONE)
    row.paint(R.id.coconut_widget_row_rule, "setBackgroundColor", hue.line)
    val due = if (look.days == 0) null else one.row.due
    row.setViewVisibility(R.id.coconut_widget_row_date, if (due == null) View.GONE else View.VISIBLE)
    if (due != null) {
      row.show(R.id.coconut_widget_row_day, bold(due.number), hue.ink, rowText)
      row.show(R.id.coconut_widget_row_below, due.below, hue.soft)
      row.setInt(R.id.coconut_widget_row_below, "setMinWidth", look.days)
      row.setInt(R.id.coconut_widget_row_detail, "setMaxLines", 1)
    }
    val fact = one.row.bad && face.kind == Kind.PART && !face.parted // Another number: only its value has the color.
    row.show(R.id.coconut_widget_row_title, one.title, if (look.pair) hue.soft else if (fact) hue.ink else color, one.size)
    row.show(R.id.coconut_widget_row_value, one.value, if (look.beside || face.parted && one.row.state in QUIET) hue.soft else if (one.row.bad && face.kind == Kind.PART) color else hue.ink, if (look.beside || look.little) detail else rowText)
    row.show(R.id.coconut_widget_row_detail, one.below, if (look.pair) color else hue.soft, if (look.pair) rowText else detail)
    row.setViewPadding(R.id.coconut_widget_row_detail, 0, push.toInt(), 0, detailSpace) // The bottom line of the column.
    row.setInt(R.id.coconut_widget_row_value, "setMinWidth", one.column)
    row.chart(R.id.coconut_widget_row_bar, one.row.level?.takeIf { look.bar > 0 }?.let { meterOf(it, if (place == R.id.coconut_widget_side) half else full, dp(look.bar).toInt(), screen.density) }, hue.strong, hue.line)
    views.addView(place, row)
  }

  private val said = mutableListOf<String>()

  // TalkBack reads the widget as one thing, with its name and with the words and the parts that had no room.
  private fun spoken(): String {
    val parts = if (face.kind != Kind.PART) emptyList() else face.rows.map { row ->
      row.title + listOf(STATES[row.state]?.let(context::getString).orEmpty(), row.value).filter { it.isNotEmpty() }.distinct().joinToString(", ", ": ").removeSuffix(": ")
    }
    return (listOf(item.title, "${face.label} ${face.count}".trim(), face.lines[0].first, "${face.main} ${face.unit}".trim(), face.lines[0].second) + face.spoken + parts + said + times[1])
      .filter { it.isNotEmpty() }.joinToString(", ")
  }
}

private val STATES = mapOf("good" to R.string.coconut_widget_state_good, "bad" to R.string.coconut_widget_state_bad, "done" to R.string.coconut_widget_state_done,
  "now" to R.string.coconut_widget_state_now, "todo" to R.string.coconut_widget_state_todo)
private val QUIET = setOf("good", "done", "todo")

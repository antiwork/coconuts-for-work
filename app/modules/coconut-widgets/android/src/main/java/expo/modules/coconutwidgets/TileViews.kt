package expo.modules.coconutwidgets

import android.content.Context
import android.content.res.Configuration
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
// below it, if a row is a number with its name above it, if it is the only one and so the main thing of its column,
// `little`: the state of a part has the size of a detail, and `less`: its name too. `high`: the height of each row of a table.
private class Look(val bar: Int = 0, val beside: Boolean = false, val pair: Boolean = false, val only: Boolean = false, var little: Boolean = false, var less: Boolean = false, var high: Float = 0f)

// The figure at the end of what a row says, such as "6 days", as in `partsOf` of lib/tiles.tsx. Below a large number it stands on the right.
private val FIGURE = Regex("^(?:(.+) · )?([$€£+−-]?\\d[\\d.,]*[%a-z]?(?: [a-z]{1,7})?)$", RegexOption.IGNORE_CASE)

// Draws the tiles of a widget of `width` x `height` dp. Everything is measured here, as a launcher cuts what does not fit:
// the main text takes more lines, then words, rows and the chart go, and it takes the next size of the scale. The space between two
// things is 12, and less only when less goes then, but at least 8 in a large widget with no very large text. `times`: the last line, from the most words to the fewest. The numbers of dp are
// those of res/layout.
internal fun tileOf(context: Context, item: Item, size: String, width: Int, height: Int, times: List<String>): RemoteViews {
  val scale = context.resources.configuration.fontScale
  val spaces = if (size == "large" && scale <= 1.3f) listOf(12, 10, 8) else listOf(12, 8, 4)
  fun drawn(apart: Int) = TileViews(context, item, size, width, height, times, apart).apply { draw() }
  var best = drawn(spaces.first())
  for (apart in spaces.drop(1)) if (best.lost > 0) drawn(apart).let { if (it.lost < best.lost) best = it }
  // In a very small widget large text would lose half a line, so there the text is smaller than the person chose.
  if (!best.cut || scale <= 1) return best.views
  val less = context.createConfigurationContext(Configuration(context.resources.configuration).apply { fontScale = if (scale > 1.5f) 1.5f else 1f })
  return tileOf(less, item, size, width, height, times)
}

private class TileViews(private val context: Context, private val item: Item, private val size: String, width: Int, height: Int, private val times: List<String>, private val apart: Int) {
  private val screen = context.resources.displayMetrics
  private val small = size == "small"
  private val medium = size == "medium"
  private val large = size == "large"
  private val face = faceOf(context, item, small)
  private val hue = face.hue
  // The type scale. 13: a name above, a question, a note, a unit, a time. 15: the title of a row, a date, a further number and its
  // name. The main text starts at the size for its place, and takes the next one when it does not fit.
  private val detail = context.resources.getDimension(R.dimen.coconut_widget_detail)
  private val rowText = context.resources.getDimension(R.dimen.coconut_widget_row)
  private val sizes = listOf(sp(48), sp(34), sp(28), sp(20), rowText)
  private val detailSpace = context.resources.getDimensionPixelSize(R.dimen.coconut_widget_detail_space)
  private val rowSpace = context.resources.getDimensionPixelSize(R.dimen.coconut_widget_row_space)
  private val time = times.firstOrNull { layoutOf(it, detail, dp(width - 32).toInt()).lineCount == 1 } ?: times.last()
  private val full = dp(width - 32).toInt()
  private val tight = apart == 4
  // The mark of the main task: nothing comes nearer to it than 8. It is smaller in a small widget with little room.
  private val dueWord = face.due?.word.orEmpty()
  private val marking = if (small && (height - 32 < 124 || marked(dueWord, rowText) + dp(8) > full)) detail else rowText
  private val foot = if (dueWord.isEmpty()) min(apart, 8) else 8 // Above the last line.
  private val body = dp(height - 32) - high(time, detail, foot, full)
  // A wide widget has two columns: the number, and beside it its bars, its parts, all its squares, or the next numbers or list.
  private val gutter = dp((if (tight) 4 else 16) * if (full < dp(248)) 1 else 3)
  private val across = (full + dp(48).roundToInt()) / 2 // The columns of the layout lie 48 over each other.
  private val even = ((full - gutter) / if (tight) 1.8f else 2f).toInt()
  private val groups = if (medium && face.rows.isEmpty() && face.squares.size > 1) lanes(even)?.takeIf { it.height <= body } else null
  private val aside = medium && face.main.isNotEmpty() && face.kind != Kind.TASK && (groups != null || face.bars.isNotEmpty() || face.rows.isNotEmpty())
  // A number in a high medium widget, such as those of some phones, has the size that it has in a large one.
  private val most = sp(if (face.number) (if (large || medium && height >= 220) 48 else 34) else if (small || aside) 20 else 28)
  // The second one. It has half of the width, and only when its words have no room there, it also takes what those of the first one leave free.
  private val between = min(gutter, dp(24))
  private val half = if (!aside || !face.number || groups != null || face.bars.isNotEmpty()) even else {
    val first = (face.lines.map { (_, line) -> wide(line, detail) } + wide(face.label, detail, true) + (wide(face.main, most, true) + dp(4) + wide(face.unit, detail))).max()
    val free = min(across.toFloat(), full - between - min(even.toFloat(), first))
    wanted().firstOrNull { it <= free }?.let { max(even, ceil(it).toInt()) } ?: even
  }
  private val inside = if (aside) (full - if (half > even) between else gutter).toInt() - half else full
  // The details of a medium list stand at the second column, or all at the right edge when one title or detail is too long for that.
  private val split = medium && face.main.isEmpty() && gutter > dp(16) && face.rows.sortedBy(::rank).take(4).all { row ->
    (if (face.kind == Kind.PART) row.worth else row.detail).let { it.isEmpty() || wide(row.title, rowText, strongOf(row)) + dp(8) <= full - half && wide(it, detail) <= half }
  }
  private val bare = apart < 12 && aside && face.kind == Kind.LIST // Two titles alone, where a detail leaves room for only one.

  private fun sp(points: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, points.toFloat(), screen)
  private fun dp(points: Int) = points * screen.density
  private fun high(text: CharSequence, pixels: Float, above: Int, room: Int = inside) =
    if (text.isEmpty()) 0f else (if (pixels == rowText) rowSpace else detailSpace).let { layoutOf(text, pixels, room, spacing = it).height + it + ceil(dp(above)) }
  private val grown = max(1f, rowText / dp(15))
  private fun tall(two: Boolean) = dp(if (two) 48 else 44) * grown // The least height of a row of a large widget: a finger hits it. `two`: if a title of its list has two lines.
  private val tallest = dp(1) * min(72f, max(56f, height * 0.15f)) * grown // What it can grow to, so that its words stand clear of the next row: a few rows fill a high widget.
  private fun wide(text: CharSequence, pixels: Float, bold: Boolean = false) = if (text.isEmpty()) 0f else ceil(layoutOf(text, pixels, WIDE, bold).getLineWidth(0))

  // The width of a mark.
  private fun marked(word: String, pixels: Float) = wide(word, pixels, true) + dp(if (pixels == rowText) 16 else 12)

  // The width of the days of a task list: "No date" on one line. With very large text the days have no column of their own.
  private val days = (detail * 48 / 13).toInt().takeIf { !small && face.kind == Kind.TASK && it <= full / 4 } ?: 0
  private fun beside(row: Row, width: Int) = width - (if (days == 0) 0f else days + dp(8)) - (row.due?.word.orEmpty().let { if (it.isEmpty()) 0f else marked(it, detail) + dp(12) })

  // The widths that the words of the second column need, from the best to the least.
  private fun wanted(): List<Float> {
    val rows = face.rows.sortedBy(::rank).take(4)
    return if (face.kind == Kind.LIST) listOf(rows.maxOf { max(wide(it.title, rowText, true), wide(it.detail, detail)) })
      else if (face.parted) listOf(rowText to rowText, rowText to detail, detail to detail).map { (name, value) -> rows.maxOf { wide(it.title, name, strongOf(it)) + dp(8) + wide(it.value.ifEmpty { wordOf(it) ?: "" }, value, true) } }
      else listOf(rows.maxOf { if (paired(body)) max(wide(it.title, detail), wide(it.worth, rowText)) else wide(it.title, rowText) + dp(8) + wide(it.worth, rowText) })
  }
  // The other numbers of a medium widget have their names above them, when all of them have room for that.
  private fun paired(room: Float) = medium && face.kind == Kind.PART && !face.parted && face.rows.size * (high("1", detail, 0, WIDE) + high("1", rowText, 4, WIDE)) <= room + dp(4)

  // No word breaks in two.
  private fun fits(text: String, pixels: Float, lines: Int, room: Float) = layoutOf(text, pixels, inside, true).let { drawn ->
    drawn.lineCount <= lines && drawn.height <= room && text.split(' ').all { wide(it, pixels, true) <= inside }
  }
  private fun largest(text: String, from: Float, to: Float, lines: Int, room: Float) =
    sizes.firstOrNull { it in to..from && fits(text, it, lines, room) }

  val views = RemoteViews(context.packageName, R.layout.coconut_widget_tile)
  var lost = 0 // How many things have no room.
  var cut = false // If a line has no room, or the mark.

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
    val column = if (split && face.count.isNotEmpty() && wide(face.label, detail, true) + dp(8) <= full - half) half else 0
    val count = if (face.count.isEmpty()) 0 else (max(column.toFloat(), wide(face.count, detail)) + dp(8)).toInt()
    // A label that is too long for two lines loses its last part, such as a time.
    fun label(text: String) = layoutOf(text, detail, inside - count, true, detailSpace)
    val name = if (label(face.label).lineCount > 2) face.label.replace(Regex(" · [^·]*$"), "") else face.label
    val meter = if (face.level == null) 0 else dp(8).toInt()
    val task = face.kind == Kind.TASK
    val under = if (task) rowText else detail // The size of the line below the main text.
    val close = if (dueWord.isEmpty()) 4 else 8 // Below the main words.
    // What is left for the main text and what is below it, under a label of so many lines.
    fun room(names: Int, lines: Pair<String, CharSequence> = "" to "") = body - (if (name.isEmpty() || names == 0) 0 else label(name).run { getLineTop(minOf(names, lineCount)) } + detailSpace) -
      (if (face.main.isEmpty() || face.number) 0f else ceil(dp(close))) - (if (task && names > 0 && lines.first.isEmpty()) dp(apart - 4) else high(lines.first, detail, apart)) -
      (if (dueWord.isEmpty()) high(lines.second, under, 4) else high("1", marking, 9)) // A mark is 4 higher than its line.

    // Squares with no name are only for the number itself. The groups have their names when there is room.
    val single = if (face.counted && groups == null) oneGroup() else null
    val squares = if (groups != null || (small || aside) && single != null || face.squares.size < 2) single else lanes(inside)?.takeIf { it.height + dp(apart) <= room(1) - sp(30) } ?: single

    // In a small widget the line under a meter is the first part that has a state, else the note.
    val parts = face.rows.filter { it.state.isNotEmpty() }
    val one = if (!small || face.level == null) null
      else parts.minByOrNull(::rank) ?: face.lines[0].second.takeIf { it.isNotEmpty() }?.let { Row("$it", state = if (face.lineColor == R.color.coconut_widget_words_bad) "note bad" else "note") }
    // A small widget has no rows below a task. Below other words, or below a number, it has the first row of the list when that needs no place of theirs.
    val after = if (small && one == null && face.kind == Kind.LIST && face.main.isNotEmpty() && face.bars.isEmpty() && face.squares.isEmpty()) face.rows.minByOrNull(::rank) else null
    val rows = if (one != null) listOf(one) else if (small && (task || face.kind == Kind.LIST && face.main.isNotEmpty())) emptyList() else face.rows
    // The longest date that fits beside the mark, or none.
    val date = face.due?.let { due ->
      val free = if (dueWord.isEmpty()) inside.toFloat() else inside - marked(dueWord, marking) - dp(8)
      (due.dates.firstOrNull { wide(it, under, true) <= free } ?: if (dueWord.isEmpty()) due.dates.last() else "").let { if (due.number.isEmpty()) it else bold(it) }
    }
    var lines = if (small && (one != null || face.parted)) listOf("" to "") else face.lines.map { (question, line) -> question to (date ?: line) }

    // The main text has the size that it can have beside a small chart, meter or row.
    val meterHigh = if (meter == 0) 0f else meter + dp(apart)
    val each = tall(task && rows.any { layoutOf(bold(it.title), rowText, beside(it, full).toInt()).lineCount > 1 })
    val more = when {
      squares != null -> squares.height + dp(apart)
      aside -> 0f
      face.bars.isNotEmpty() -> dp(if (large) 100 else 44)
      // The rows that have room below a task of two lines. A longer one gets smaller. In a medium widget they come after all the words of the task.
      task && rows.isNotEmpty() -> ((room(1, lines[0]) - (if (large) layoutOf("1\n1", sp(28), WIDE, true) else layoutOf(face.main, sp(20), inside, true)).height - dp(apart)) / each).toInt()
        .coerceIn(if (large) 1 else 0, rows.size).let { if (it == 0) 0f else dp(apart) + each * it }
      rows.isNotEmpty() && face.main.isNotEmpty() && (small || large) -> sp(if (one == null) 40 else 24) + dp(6)
      else -> 0f
    }
    val number = face.number && (!face.main.contains(' ') || fits(face.main, sp(20), 1, room(1)))
    val most = if (number || !face.number) most else sp(if (small || aside) 20 else 28)
    val high = if (number) 1 else 5
    // Below this size the main text is no larger than a row, so the chart goes. In a small widget a number gets smaller for its width only.
    val least = if (small && number) largest(face.main, most, 0f, 1, WIDE.toFloat()) ?: rowText else sp(20)
    val low = if (small && face.bars.isNotEmpty() && label(name).lineCount == 1) dp(20 + apart) else more // A lower chart comes before no chart, but after the label.
    // Bad news about the number comes before the chart and the other numbers, but not before the number.
    val urgent = lines.size > 1 && face.lineColor == R.color.coconut_widget_words_bad &&
      (face.main.isEmpty() || largest(face.main, most, rowText, high, room(1, lines[lines.size - 2])) != null)
    if (urgent) lines = lines.dropLast(1)
    var kept = 0f
    var best = 0f
    if (face.main.isNotEmpty()) for ((keep, smallest) in listOf(meterHigh + more to least, meterHigh + low to least, meterHigh to least, 0f to rowText)) {
      kept = keep
      best = largest(face.main, most, smallest, high, room(1, if (urgent) lines.last() else "" to "") - keep) ?: continue
      break
    }
    if (best == 0f) best = rowText
    // The unit stands beside the number when it fits there, else in the line below, but it takes no place from bad news.
    val unit = wide(face.unit, detail)
    val beside = unit > 0 && number && wide(face.main, best, true) + dp(4) + unit <= inside
    // Words with no room beside the unit start a line, so no dot ends one.
    fun joint(line: CharSequence) = if (wide("${face.unit} · ", detail) + wide(line.toString().substringBefore(' '), detail, true) > inside) "\n" else " · "
    val below = if (beside || face.unit.isEmpty()) lines else lines.map { (question, line) ->
      question to if (line.isEmpty()) face.unit else if (face.lineColor == R.color.coconut_widget_words_bad) line else SpannableStringBuilder(face.unit).append(joint(line)).append(line)
    } + if (urgent) lines.last() else "" to ""
    // Other words have a place only while a number keeps the size that it has alone, and while a main text stays near it.
    var names = 2
    // Bars with no number leave the words only what they do not need.
    var words = if (face.main.isNotEmpty()) below[0] else below.firstOrNull { room(2, it) >= if (urgent) 0f else dp(44) } ?: ("" to "")
    var pixels = 0f
    if (face.main.isNotEmpty()) {
      search@ for (tried in 2 downTo 1) for (some in below) {
        names = tried
        words = some
        pixels = largest(face.main, best, if (number) best else best * 0.7f, high, room(tried, some) - kept) ?: continue
        break@search
      }
      if (pixels == 0f) {
        // Nothing fits well. The fewest words stay, or more of them that are no higher.
        words = below.first { room(names, it) >= room(names, below.last()) }
        pixels = largest(face.main, best, 0f, high, room(names, words) - kept) ?: 0f
      }
      if (pixels == 0f && task && room(1, words) >= layoutOf("1\n1", rowText, WIDE, true).height) {
        names = 1
        pixels = rowText // The end of a very long task goes, and not how many tasks there are.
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
    cut = left < 0 || dueWord.isNotEmpty() && marked(dueWord, marking) + dp(8) > inside
    lost += below.indexOf(words) + (if (label(name).lineCount > names) 1 else 0) + (if (main.lineCount > limit) 1 else 0) +
      if (small) max(0, sizes.indexOf(pixels) - sizes.indexOf(most)) else 0

    views.paint(R.id.coconut_widget_root, "setBackgroundColor", hue.ground)
    views.show(R.id.coconut_widget_title, if (names == 0) "" else name, hue.strong)
    views.setInt(R.id.coconut_widget_title, "setMaxLines", names)
    views.show(R.id.coconut_widget_count, face.count, hue.soft)
    views.setInt(R.id.coconut_widget_count, "setMinWidth", column)
    views.show(R.id.coconut_widget_question, words.first, hue.soft)
    views.setViewPadding(R.id.coconut_widget_question, 0, dp(apart).toInt(), 0, detailSpace)
    views.setViewVisibility(R.id.coconut_widget_value, if (face.main.isEmpty()) View.GONE else View.VISIBLE)
    views.setViewPadding(R.id.coconut_widget_value, if (number && pixels >= sp(28)) 0 else dp(1).roundToInt(), if (task && names > 0 && words.first.isEmpty()) dp(apart - 4).toInt() else 0, 0, if (face.number) 0 else dp(close).toInt()) // A digit has room on its left and below it.
    views.show(R.id.coconut_widget_main, face.main, face.mainColor, pixels)
    views.setInt(R.id.coconut_widget_main, "setMaxLines", limit)
    views.show(R.id.coconut_widget_unit, if (beside) face.unit else "", hue.soft)
    views.show(R.id.coconut_widget_mark, bold(dueWord), R.color.coconut_widget_marked, marking)
    // A launcher can draw on the view that it has, so each size sets its own room.
    val (ends, upper, lower) = if (marking == rowText) Triple(8f, 3.4f, 3f) else Triple(6f, 2.6f, 2.2f)
    views.setViewPadding(R.id.coconut_widget_mark, (ends * screen.density).toInt(), (upper * screen.density).roundToInt(), (ends * screen.density).toInt(), (lower * screen.density).roundToInt())
    views.show(R.id.coconut_widget_line, words.second, if (words.second == face.unit) hue.soft else face.lineColor, under)
    views.setViewPadding(R.id.coconut_widget_line, 0, 0, 0, detailSpace)
    views.show(R.id.coconut_widget_time, time, hue.soft)
    views.setViewPadding(R.id.coconut_widget_time, 0, dp(foot).toInt(), 0, detailSpace)

    val level = face.level?.takeIf { left >= meterHigh }?.let { meterOf(it, inside, meter, screen.density) }
    views.chart(R.id.coconut_widget_meter, level, if (face.alarm) R.color.coconut_widget_words_bad else hue.strong, hue.line)
    if (level != null) left -= meterHigh
    views.setViewVisibility(R.id.coconut_widget_space, if (large || task || face.kind == Kind.LIST && face.main.isEmpty()) View.GONE else View.VISIBLE)
    views.setViewVisibility(R.id.coconut_widget_side, if (aside) View.VISIBLE else View.GONE)
    views.setViewPadding(R.id.coconut_widget_first, 0, 0, if (aside) across - inside else 0, 0)
    views.setViewPadding(R.id.coconut_widget_side, across - half, if (groups == null) 0 else (body - groups.height).toInt(), 0, 0)
    views.removeAllViews(R.id.coconut_widget_side)
    views.removeAllViews(R.id.coconut_widget_rows)
    var chart: Drawing? = null
    if (face.bars.isNotEmpty() && !aside) {
      // In a large widget the rows below take what the chart can miss.
      if (large) left -= rows(R.id.coconut_widget_rows, rows, full, left - dp(58 + apart), 3)
      val tall = (left - dp(apart + 1)).toInt()
      if (tall >= dp(16)) chart = barsOf(if (small) face.bars.takeLast(14) else face.bars, if (small) face.before.takeLast(14) else face.before, inside, tall, screen.density)
    }
    if (squares != null && left >= squares.height + dp(apart)) {
      left -= squares.height + dp(apart)
      chart = squares.drawing
    }
    views.chart(R.id.coconut_widget_chart, chart, hue.strong, hue.rest, squares?.names)
    for (place in listOf(R.id.coconut_widget_meter, R.id.coconut_widget_chart)) views.setViewPadding(place, 0, dp(apart).toInt(), 0, 0)
    if (chart == null && (squares != null || face.bars.isNotEmpty() && !aside) || level == null && meter > 0) lost++
    val bars = rows.any { it.level != null }
    when {
      after != null -> lost.let { rows(R.id.coconut_widget_rows, listOf(after), full, left, 1); lost = it }
      aside && face.bars.isNotEmpty() -> views.chart(R.id.coconut_widget_side, barsOf(face.bars, face.before, half, body.toInt(), screen.density), hue.strong, hue.rest)
      groups != null -> views.chart(R.id.coconut_widget_side, groups.drawing, hue.strong, hue.rest, groups.names)
      face.bars.isNotEmpty() || rows.isEmpty() -> Unit
      aside -> {
        val high = rows(R.id.coconut_widget_side, rows, half, body, if (bare) 2 else if (bars) 3 else 4)
        // The words below the number stand on the line of those below the only row beside it.
        if (face.kind == Kind.LIST && high == body && chart == null && level == null) views.setViewPadding(R.id.coconut_widget_line, 0, left.toInt(), 0, detailSpace)
      }
      else -> if (rows(R.id.coconut_widget_rows, rows, full, left, if (small) (if (face.kind == Kind.LIST) 2 else 3) else if (face.main.isEmpty() && !large) 4 else if (large) 20 else 6) == 0f && face.main.isEmpty()) squeezed(rows.minByOrNull(::rank)!!, room(1) - dp(4), room(2) - dp(4))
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

  // A list, the other numbers and, when all of them have room, the parts with no bars of a large widget are a table: a line above each row, and all the rows
  // have one height. So are the tasks below the first one.
  private var ruled = large && !face.parted || medium && face.kind == Kind.TASK

  // A row with its texts measured, or a line such as "3 more". `size`: that of its title. `column`: the width of a value that
  // starts at the second column. `mark`: "Late" or "Due soon", at the end of the row.
  // `lines`: how many the title can have.
  private class Drawn(val row: Row, val title: CharSequence, val size: Float, val height: Float, val value: CharSequence = "", val below: CharSequence = "",
    val column: Int = 0, val mark: String = "", val lines: Int = WIDE)
  private fun line(text: CharSequence, width: Int) = Drawn(Row(""), text, detail, layoutOf(text, detail, width, spacing = rowSpace).height + detailSpace.toFloat())

  private fun strongOf(row: Row) = face.kind != Kind.PART || row.state == "now" || row.state == "note bad" || row.bad && face.parted

  // The state of a part, which stands on the right when it has no value.
  private fun wordOf(row: Row) = if (face.kind == Kind.PART && face.parted) STATES[row.state]?.let(context::getString) else null

  private fun drawn(row: Row, look: Look, width: Int): Drawn {
    if (look.pair) return line(row.title, width).let { Drawn(row, it.title, detail, it.height + high(row.worth, rowText, 0, width), below = row.worth) }
    val part = face.kind == Kind.PART
    val strong = strongOf(row)
    val title = if (strong) bold(row.title) else row.title
    val size = if (row.state.startsWith("note") || look.less) detail else if (look.only) sizes.first { it <= rowText || it <= sp(20) && fits(row.title, it, 3, body * 0.6f) } else rowText
    val word = wordOf(row)
    val mark = row.due?.word.orEmpty()
    val room = beside(row, width)
    fun taken(text: CharSequence) = if (text.isEmpty()) 0f else wide(text, if (look.beside || look.little) detail else size) + dp(8)
    val figure = if (large && face.kind == Kind.LIST && face.main.isNotEmpty()) FIGURE.matchEntire(row.detail) else null
    var value: CharSequence = if (part) row.worth else if (look.beside) row.detail else figure?.run { groupValues[2] }.orEmpty()
    var below: CharSequence = if (look.beside || bare) "" else if (days == 0 && row.due != null) row.due.dates.run { firstOrNull { wide(it, detail) <= room } ?: last() } else figure?.run { groupValues[1] } ?: row.detail
    val alone = wide(title, size)
    // A value on the right goes when there is no room for it.
    val column = if (look.beside && split && value.isNotEmpty()) half else 0
    // The title comes first: a long detail goes, the value of a state gives its place to the shorter word, and a value that would break a word moves below.
    // Words keep their own meaning: "Failed" does not stand for "Needs you".
    if (word != null) value = listOf(row.value, if (row.value.isEmpty() || row.value.any(Char::isDigit)) word else "").filter { it.isNotEmpty() }.map { if (strong) bold(it) else it }.firstOrNull { taken(it) + alone <= room } ?: ""
    else if (look.beside && column == 0 && taken(value) + alone > room) value = ""
    val longest = row.title.split(' ').maxOf { wide(it, size, strong) }
    if (longest > room) lost++
    val moved = value.isNotEmpty() && longest > room - taken(value)
    if (moved) { below = value; value = "" }
    val text = layoutOf(title, size, (room - if (column > 0) column + dp(8) else taken(value)).toInt(), spacing = rowSpace)
    if (ruled) {
      // Only a high row has room for a detail below a title of two lines. A date that stands there always stays.
      val lines = if (text.lineCount > 1 && !moved && (days > 0 || row.due == null)) 2 else 1
      if (lines == 2 && look.high < dp(64) * grown) below = ""
      val words = high("1", rowText, 0) * lines + if (below.isEmpty()) 0f else high("1", detail, 0)
      val day = if (days == 0) 0f else high(row.due?.number.orEmpty(), rowText, 0) + high("1", detail, 0)
      return Drawn(row, title, size, max(words, day), value, below, column, mark, lines)
    }
    val words = text.height + (if (size == detail) detailSpace else rowSpace) + high(below, detail, 0, room.toInt())
    return Drawn(row, title, size, words + if (look.bar > 0 && row.level != null) ceil(dp(4 + look.bar)) else 0f, value, below, column)
  }

  // Draws as many of the rows as fit in `room`, `most` lines at the most, and gives the height that they take.
  private fun rows(place: Int, all: List<Row>, width: Int, room: Float, most: Int): Float {
    if (all.isEmpty()) return 0f
    val part = face.kind == Kind.PART
    val pair = paired(room)
    // The other numbers all have their unit, or none of them when one has no room for it.
    val rows = if (!part || face.parted || pair || all.all { row -> row.title.split(' ').maxOf { wide(it, rowText) } + dp(8) + wide(row.worth, rowText) <= width }) all
      else all.map { Row(it.title, it.value, state = it.state) }
    val bars = !small && rows.any { it.level != null }
    if (large && face.parted) ruled = !bars && all.size * tall(true) + dp(12) <= room
    // In the second column a detail stands beside its title when there is no room for all of them below the titles.
    val flat = aside && !part && all.size > 1 && all.size * (high("1", rowText, 4) + high("1", detail, 0)) + high("1", detail, 4) > room &&
      all.all { it.detail.isNotEmpty() && wide(it.title, rowText, true) + dp(8) + wide(it.detail, detail) <= width }
    // A few parts have thick bars in a large widget.
    val few = large && bars && rows.size <= 4 && face.level == null && face.bars.isEmpty()
    val look = when {
      small -> Look()
      few -> Look(16)
      large -> Look(if (bars) 8 else 0)
      else -> Look(if (bars) 4 else 0, beside = face.main.isEmpty() || flat, pair = pair)
    }
    val head = if (small || face.head.isEmpty() || aside && face.head == face.label) null else line(bold(face.head), width) // The name of the number is not there twice.
    val top = if (aside) 0f else dp(apart) // Above the name of a list. The second column starts at the top.
    val start = if (head != null) dp(4) else if (ruled) dp(if (dueWord.isEmpty()) apart else 12) else 0f // Above the first row, where it is not the same as between two rows.
    // In a small widget the parts belong to the number, but another number is another thing.
    val least = if (ruled) 0f else dp(if (small && part) (if (face.parted || face.level != null) 1 else 12) else 4)
    val widest = if (ruled) 0f else dp(if (small && face.level != null) 8 else if (small && face.parted) 4 else if (aside || large && bars && face.bars.isEmpty()) 24 else 12) // The second column has its full height.
    val order = rows.indices.sortedBy { rank(rows[it]) }
    // When a state has no room, all of them get smaller, and then the names too.
    fun lack(name: Float, value: Float) = order.take(if (rows.size > most) max(1, most - 1) else most).map { rows[it] }.any { row -> wordOf(row)?.let { word ->
      wide(row.title, name, strongOf(row)) + dp(8) + wide(row.value.ifEmpty { word }, value, strongOf(row)) > width
    } ?: false }
    look.little = lack(rowText, rowText)
    look.less = look.little && lack(rowText, detail) && !lack(detail, detail)
    val measured = rows.map { drawn(it, look, width) }
    val two = measured.any { it.lines == 2 }
    // The last tries are one row with no "3 more", and then its title alone, so that a fault shows in the smallest widget too.
    for (tried in min(most, rows.size) downTo -1) {
      val count = max(1, tried)
      val only = aside && !part && count == 1
      val hidden = if (tried < 1) 0 else (if (part) rows.size else face.total) - count
      // The words "3 more" take the place of a part. In a small list they come after the rows, when there is room.
      var more = if (hidden > 0 && (if (small) !part || face.parted else part)) line(context.getString(R.string.coconut_widget_more, hidden), width) else null
      val shown = if (tried < 0 || only) listOf(rows[order[0]].let { drawn(if (tried < 0) Row(it.title, state = it.state, due = it.due) else it, if (only) Look(only = true) else look, width) }) else order.take(count).let { if (part && count < rows.size) it else it.sorted() }.map { measured[it] }
      // In a small list a long title leaves the other rows to "3 more".
      if (small && !part && count > 1 && shown.any { wide(it.title, it.size) > width }) continue
      val texts = (if (ruled) tall(two) * count else shown.map { it.height }.sum()) + start + if (head == null) 0f else head.height + top
      if (!part && more != null && texts + more.height + (count + 1) * least > room) more = null
      val high = texts + (more?.height ?: 0f)
      val lines = if (more == null) count else count + 1
      val gaps = if (aside || head != null) lines - 1 else lines
      if ((if (part) lines else count) > most || high + gaps * least > room) continue
      val gap = min(widest, (room - high) / max(1, gaps))
      lost += rows.size - count + if (tried < 0) 1 else 0
      // The rows of a table share the free height.
      if (ruled) look.high = min(tallest, tall(two) + (room - high) / count)
      if (head != null) add(place, head, Look(), top, hue.strong)
      shown.map { if (ruled) drawn(it.row, look, width) else it }.forEachIndexed { at, one -> add(place, one, look, if (at == 0 && (aside || head != null || ruled)) start else gap, colorOf(one.row), if (only) room - high else 0f) }
      if (more != null) add(place, more, Look(), gap, hue.soft)
      if (!part) said += shown.map { listOf(it.title, if (it.row.bad) context.getString(R.string.coconut_widget_urgent) else "", it.row.due?.words.orEmpty(), it.row.detail).filter { text -> text.isNotEmpty() }.joinToString(", ") }
      return if (only) room else high + gaps * gap + if (ruled) (look.high - tall(two)) * count else 0f
    }
    lost += rows.size + 1
    return 0f
  }

  private fun colorOf(row: Row) = when (row.state) { "bad", "note bad" -> R.color.coconut_widget_words_bad; "note" -> hue.soft; else -> hue.ink }

  private fun add(place: Int, one: Drawn, look: Look, gap: Float, color: Int, push: Float = 0f) {
    val row = RemoteViews(context.packageName, R.layout.coconut_widget_row)
    row.setViewPadding(R.id.coconut_widget_row, 0, gap.toInt(), 0, 0)
    val rule = look.high > 0
    val spare = if (rule) (look.high - dp(1) - one.height).toInt() else 0
    row.setViewPadding(R.id.coconut_widget_row_words, 0, spare / 2, 0, spare - spare / 2)
    row.setViewVisibility(R.id.coconut_widget_row_rule, if (rule) View.VISIBLE else View.GONE)
    row.paint(R.id.coconut_widget_row_rule, "setBackgroundColor", hue.line)
    val due = if (days == 0) null else one.row.due
    row.setViewVisibility(R.id.coconut_widget_row_date, if (due == null) View.GONE else View.VISIBLE)
    if (due != null) {
      // "No date" stands on the line of the title.
      if (due.number.isEmpty()) row.setViewPadding(R.id.coconut_widget_row_date, 0, listOf(rowText, detail).map { layoutOf("1", it, WIDE).getLineBaseline(0) }.let { it[0] - it[1] }, 0, 0)
      row.show(R.id.coconut_widget_row_day, bold(due.number), hue.ink, rowText)
      row.show(R.id.coconut_widget_row_below, due.below, hue.soft)
      row.setInt(R.id.coconut_widget_row_below, "setMinWidth", days)
    }
    if (rule) row.setInt(R.id.coconut_widget_row_detail, "setMaxLines", 1)
    row.setInt(R.id.coconut_widget_row_title, "setMaxLines", one.lines)
    if (one.size == detail) row.setViewPadding(R.id.coconut_widget_row_title, 0, 0, 0, detailSpace)
    row.show(R.id.coconut_widget_row_mark, bold(one.mark), R.color.coconut_widget_marked)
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
      row.title + listOf(STATES[row.state]?.let(context::getString).orEmpty(), "${row.value} ${row.unit}".trim()).filter { it.isNotEmpty() }.distinct().joinToString(", ", ": ").removeSuffix(": ")
    }
    return (listOf(item.title, "${face.label} ${face.count}".trim(), face.lines[0].first, "${face.main} ${face.unit}".trim(), face.lines[0].second) + face.spoken + parts + said + times[1])
      .filter { it.isNotEmpty() }.joinToString(", ")
  }
}

private val STATES = mapOf("good" to R.string.coconut_widget_state_good, "bad" to R.string.coconut_widget_state_bad, "done" to R.string.coconut_widget_state_done,
  "now" to R.string.coconut_widget_state_now, "todo" to R.string.coconut_widget_state_todo)
private val QUIET = setOf("good", "done", "todo")

package expo.modules.coconutwidgets

import android.content.Context
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.format.DateUtils
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import org.json.JSONObject
import java.text.NumberFormat
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

// What a widget shows of its tiles (contract of `lib/home-screen.ts`), with no layout. TileViews.kt draws it.

// The ground, the main text, the other text, the label and the newest bar, the ground of a meter, and the other bars.
// The values are in res/values and res/values-night.
internal class Hue(val ground: Int, val ink: Int, val soft: Int, val strong: Int, val line: Int, val rest: Int)

private val HUES = mapOf(
  "green" to Hue(R.color.coconut_widget_green_ground, R.color.coconut_widget_green_ink, R.color.coconut_widget_green_soft, R.color.coconut_widget_green_strong,
    R.color.coconut_widget_green_line, R.color.coconut_widget_green_rest),
  "teal" to Hue(R.color.coconut_widget_teal_ground, R.color.coconut_widget_teal_ink, R.color.coconut_widget_teal_soft, R.color.coconut_widget_teal_strong,
    R.color.coconut_widget_teal_line, R.color.coconut_widget_teal_rest),
  "blue" to Hue(R.color.coconut_widget_blue_ground, R.color.coconut_widget_blue_ink, R.color.coconut_widget_blue_soft, R.color.coconut_widget_blue_strong,
    R.color.coconut_widget_blue_line, R.color.coconut_widget_blue_rest),
  "violet" to Hue(R.color.coconut_widget_violet_ground, R.color.coconut_widget_violet_ink, R.color.coconut_widget_violet_soft, R.color.coconut_widget_violet_strong,
    R.color.coconut_widget_violet_line, R.color.coconut_widget_violet_rest),
  "pink" to Hue(R.color.coconut_widget_pink_ground, R.color.coconut_widget_pink_ink, R.color.coconut_widget_pink_soft, R.color.coconut_widget_pink_strong,
    R.color.coconut_widget_pink_line, R.color.coconut_widget_pink_rest),
  "orange" to Hue(R.color.coconut_widget_orange_ground, R.color.coconut_widget_orange_ink, R.color.coconut_widget_orange_soft, R.color.coconut_widget_orange_strong,
    R.color.coconut_widget_orange_line, R.color.coconut_widget_orange_rest),
)
private val GRAY = Hue(R.color.coconut_widget_gray_ground, R.color.coconut_widget_gray_ink, R.color.coconut_widget_gray_soft, R.color.coconut_widget_gray_strong,
  R.color.coconut_widget_gray_line, R.color.coconut_widget_gray_rest)
private val STEADY = listOf("blue", "orange", "violet", "teal", "pink")

// The same choice as `colorOf` of lib/data.ts, so a widget has one color in the app and on the Home Screen.
private fun hueOf(item: Item) = HUES[item.accent] ?: HUES.getValue(STEADY[item.id.fold(7) { sum, letter -> (sum * 31 + letter.code) % 9973 } % STEADY.size])

internal enum class Kind { PART, LIST, TASK }

// The day of a task. `word`: "Late" or "Due soon", or nothing. `dates`: from the longest to the shortest, for a narrow place.
// With no day, the date and `below` say so.
internal class Due(val word: String, val dates: List<String>, val number: String, val below: String) {
  val words = listOf(word, dates[0]).filter(String::isNotEmpty).joinToString(" · ")
}

// A part of a number, a row of a list or a task. `state`: "good", "bad", "done", "now" or "todo".
internal class Row(val title: String, val value: String = "", val unit: String = "", val detail: String = "", val level: Double? = null, val state: String = "", val due: Due? = null) {
  val bad get() = state == "bad"
  // The number with its unit, which has the size of a note.
  val worth: CharSequence get() = if (value.isEmpty()) "" else bold(value).apply { if (unit.isNotEmpty()) append(" $unit", RelativeSizeSpan(13 / 15f), 0) }
}

// `lines`: the question above the main text and the words below it, from the most words to the fewest, as the first that
// fits shows. `number`: the main text is a number, which can have a unit. `total`: how many rows there are in all.
// `counted`: the first group of squares is the number. `parted`: the rows are parts of the number and not other numbers.
internal class Face(
  val hue: Hue, val label: String, val main: String, val number: Boolean, val lines: List<Pair<String, CharSequence>>,
  val mainColor: Int = hue.ink, val lineColor: Int = hue.soft, val unit: String = "", val count: String = "",
  val bars: List<Double> = emptyList(), val before: List<Double> = emptyList(), val squares: List<Pair<String, Int>> = emptyList(),
  val counted: Boolean = false, val parted: Boolean = false, val level: Double? = null, val alarm: Boolean = false,
  val kind: Kind = Kind.PART, val due: Due? = null, val rows: List<Row> = emptyList(), val total: Int = rows.size, val head: String = "", val spoken: List<String> = emptyList(),
)

internal fun faceOf(context: Context, item: Item, small: Boolean): Face {
  val lead = item.tiles[0]
  return when {
    lead.optBoolean("tasks") -> tasksOf(context, lead, small)
    lead.text("kind") == "list" -> feedOf(context, item, lead)
    else -> numberOf(context, item, lead)
  }
}

internal fun bold(text: String) = SpannableStringBuilder().append(text, StyleSpan(Typeface.BOLD), 0)

// A task list: the first act, its date, and the acts after it.
private fun tasksOf(context: Context, tile: JSONObject, small: Boolean): Face {
  val rows = tile.objects("rows")
  val count = tile.optInt("count", rows.size) // The file can have fewer rows than the list.
  val act = rows.firstOrNull() ?: return Face(GRAY, tile.text("label"), tile.text("empty").ifEmpty { context.getString(R.string.coconut_widget_nothing_to_do) }, false, listOf("" to ""))
  val due = dueOf(context, act.text("due"))
  return Face(
    GRAY,
    if (small) context.getString(R.string.coconut_widget_open, count) else context.resources.getQuantityString(R.plurals.coconut_widget_need_you, count, count),
    act.text("title"), false,
    listOf((if (small) "" else act.text("detail")) to due.words, "" to due.words),
    lineColor = if (due.number.isEmpty()) GRAY.soft else GRAY.ink, kind = Kind.TASK, due = due,
    rows = rows.drop(1).map { Row(it.text("title"), detail = it.text("detail"), due = dueOf(context, it.text("due"))) },
  )
}

// The same choice as `dueOf` of lib/data.ts, on the day of the phone. Below the number stands the month when the weekday alone
// could mean another day.
private fun dueOf(context: Context, due: String): Due {
  val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
  val date = try { format.parse(due) } catch (_: ParseException) { null } ?: return context.getString(R.string.coconut_widget_no_date).let { Due("", listOf(it), "", it) }
  fun day(more: Int) = DateUtils.formatDateTime(context, date.time, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_ABBREV_ALL or DateUtils.FORMAT_NO_YEAR or more).replace(' ', '\u00A0')
  val now = Calendar.getInstance()
  val today = format.format(now.time)
  fun later(days: Int) = format.format((now.clone() as Calendar).apply { add(Calendar.DATE, days) }.time)
  val word = when {
    due < today -> context.getString(R.string.coconut_widget_late)
    due <= later(1) -> context.getString(R.string.coconut_widget_due_soon)
    else -> ""
  }
  fun part(pattern: String) = SimpleDateFormat(pattern, Locale.getDefault()).format(date)
  // The weekday alone is only for a day that is near.
  return Due(word, listOf(day(DateUtils.FORMAT_SHOW_WEEKDAY), day(0)) + if (due < today || due > later(6)) emptyList() else listOf(part("EEE")), part("d"), part(if (due < today || due > later(27)) "MMM" else "EEE"))
}

private fun rowsOf(context: Context, tile: JSONObject) = tile.objects("rows").map { row ->
  val due = row.text("due").let { if (it.isEmpty()) "" else dueOf(context, it).words }
  Row(row.text("title"), detail = listOf(row.text("detail"), due).filter { it.isNotEmpty() }.joinToString(" · "), state = if (row.optBoolean("urgent")) "bad" else "")
}

private fun nextList(item: Item) = item.tiles.drop(1).firstOrNull { it.text("kind") == "list" && it.objects("rows").isNotEmpty() }

// A list has no main text: its rows are the message.
private fun feedOf(context: Context, item: Item, tile: JSONObject): Face {
  val rows = rowsOf(context, tile)
  val count = tile.optInt("count", rows.size)
  // An empty list says so under its own name. The next list then follows with its name.
  val next = nextList(item)
  return if (rows.isEmpty()) Face(hueOf(item), tile.text("label"), tile.text("empty").ifEmpty { context.getString(R.string.coconut_widget_nothing_yet) }, false, listOf("" to ""),
    kind = Kind.LIST, rows = next?.let { rowsOf(context, it) }.orEmpty(), head = next?.text("label").orEmpty())
    else Face(hueOf(item), tile.text("label"), "", false, listOf("" to ""), count = "$count", kind = Kind.LIST, rows = rows, total = count)
}

private fun numberOf(context: Context, item: Item, tile: JSONObject): Face {
  val hue = hueOf(item)
  val bad = tile.text("tone") == "bad"
  // There are no buttons for the periods here, so the label names the one that the number is of.
  val period = tile.objects("periods").firstOrNull()?.text("label").orEmpty()
  val label = tile.text("label").let { if (period.isEmpty() || it.contains(period, true)) it else if (it.isEmpty()) period else "$it, $period" }
  val parts = tile.objects("parts").map { Row(it.text("label"), it.text("value"), level = it.level(), state = it.text("state")) }
  // Below a number that has no parts there is room for the next list, or for the other numbers. When these have no place, the first one is the note.
  val list = nextList(item)
  val others = item.tiles.drop(1).filter { it.text("kind") != "list" && it.text("value").isNotEmpty() }
    .map { Row(it.text("label"), it.text("value"), it.text("unit"), state = if (it.text("tone") == "bad") "bad" else "") }
  val next = if (parts.isEmpty() && list == null) null else others.firstOrNull()?.run { SpannableStringBuilder("$title ").append(bold(value)).append(" $unit".trimEnd()) }
  val delta = tile.optJSONObject("delta")
  val tone: String
  val words: List<CharSequence>
  if (delta != null) {
    val up = delta.optBoolean("up")
    tone = if (up) "up" else "bad"
    val change = "${if (delta.optBoolean("rise", up)) "↑" else "↓"}\u00A0${delta.text("text")}"
    words = listOf(bold(change).append(" ${delta.text("label")}".trimEnd()), bold(change))
  } else {
    val note = tile.text("note")
    tone = if (note.isEmpty()) "" else tile.text("note_tone")
    words = listOf(if (note.isEmpty()) next ?: "" else if (tone.isEmpty()) note else bold(note))
  }
  val squares = tile.objects("squares").map { it.text("label") to it.optInt("value").coerceIn(0, 30) }
  val bars = if (squares.isNotEmpty()) emptyList() else tile.numbers("bars").takeIf { all -> all.any { it != 0.0 } }.orEmpty()
  val before = tile.numbers("before").takeIf { it.size == bars.size }.orEmpty()
  val value = tile.text("value").ifEmpty { if (bars.isEmpty()) "—" else "" }
  // A share has a meter in the app too, also when the tile gives no level. Less than 1% shows nothing in a meter.
  val level = tile.level() ?: if (bars.isEmpty() && squares.isEmpty()) Regex("""(\d+(?:\.\d+)?)%""").matchEntire(value)?.run { groupValues[1].toDouble() / 100 }?.takeIf { it in 0.01..1.0 } else null
  val number = NumberFormat.getInstance()
  return Face(
    hue, label, value, !tile.optBoolean("text"), (words + "").map { "" to it },
    if (bad) R.color.coconut_widget_words_bad else hue.ink,
    when (tone) { "up" -> hue.ink; "good" -> R.color.coconut_widget_words_good; "bad" -> R.color.coconut_widget_words_bad; else -> hue.soft },
    if (value.isEmpty()) "" else tile.text("unit"), bars = bars, before = before, squares = squares, counted = squares.size == 1 || squares.isNotEmpty() && value.filter(Char::isDigit) == "${squares[0].second}",
    parted = parts.isNotEmpty(), level = level, alarm = bad || tile.text("note_tone") == "bad",
    kind = if (parts.isEmpty() && list != null) Kind.LIST else Kind.PART, rows = parts.ifEmpty { list?.let { rowsOf(context, it) } ?: others },
    head = if (parts.isEmpty()) list?.text("label").orEmpty() else "",
    spoken = squares.map { "${it.first}: ${it.second}" } +
      if (bars.isEmpty()) emptyList() else listOf(context.getString(R.string.coconut_widget_chart, bars.size, number.format(bars.last()), number.format(bars.max()), number.format(bars.min()))),
  )
}

private fun JSONObject.level() = optDouble("level").takeIf { it.isFinite() }?.coerceIn(0.0, 1.0)

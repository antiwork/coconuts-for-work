package expo.modules.coconutwidgets

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

// The charts. A widget has no view for them, so they are pictures. A picture keeps only where there is color and not which
// one: the launcher gives it the color, and it takes one byte for each pixel in place of four, for light and dark together.
// `strong`: what has the strong color. `rest`: the other bars or squares, or the ground of a meter. All sizes are pixels.
internal class Drawing(val strong: Bitmap, val rest: Bitmap)

private fun mask(width: Int, height: Int, density: Float, draw: Canvas.(Paint) -> Unit): Bitmap =
  Bitmap.createBitmap(max(1, width), max(1, height), Bitmap.Config.ALPHA_8).also {
    it.density = (density * 160).toInt()
    Canvas(it).draw(Paint(Paint.ANTI_ALIAS_FLAG))
  }

// The bars stand on a line at zero, and one below zero hangs from it. The newest is the strong one. With `before`, each
// bar stands beside the paler one of the period before. In a narrow place the space between the bars gets smaller, then
// `before` goes, and then the oldest bars.
internal fun barsOf(bars: List<Double>, before: List<Double>, width: Int, height: Int, density: Float): Drawing {
  fun slot(gap: Float) = (width - gap * (bars.size - 1)) / bars.size
  val gap = (if (bars.size > 16) listOf(2, 1) else listOf(3, 2, 1)).map { it * density }.firstOrNull { slot(it) >= density * if (before.isEmpty()) 2 else 3 }
    ?: if (before.isNotEmpty()) return barsOf(bars, emptyList(), width, height, density)
    else if (bars.size > 1) return barsOf(bars.takeLast(((width / density + 1) / 3).toInt().coerceIn(1, bars.size - 1)), before, width, height, density)
    else 0f
  val all = bars + before
  val top = if (all.all { it == 0.0 }) 1.0 else max(all.max(), 0.0) // With only zeros, the line stands at the bottom.
  val scale = (height - density) / (top - min(all.min(), 0.0))
  val zero = (top * scale).toFloat()
  val slot = slot(gap)
  val one = if (before.isEmpty()) slot else (slot - density) / 2
  fun Canvas.bar(at: Int, value: Double, shift: Float, paint: Paint) {
    val high = max(abs(value * scale).toFloat(), 2 * density)
    val left = at * (slot + gap) + shift
    if (value < 0) drawRect(left, zero, left + one, min(zero + high, height.toFloat()), paint) else drawRect(left, max(zero - high, 0f), left + one, zero, paint)
  }
  val strong = { at: Int -> before.isNotEmpty() || at == bars.lastIndex }
  return Drawing(
    mask(width, height, density) { paint -> bars.forEachIndexed { at, bar -> if (strong(at)) bar(at, bar, slot - one, paint) } },
    mask(width, height, density) { paint ->
      bars.forEachIndexed { at, bar -> if (!strong(at)) bar(at, bar, 0f, paint) }
      before.forEachIndexed { at, bar -> bar(at, bar, 0f, paint) }
      drawRect(0f, zero, width.toFloat(), zero + density, paint)
    },
  )
}

internal fun meterOf(level: Double, width: Int, height: Int, density: Float): Drawing {
  // A small level is still a square, and zero is empty.
  val full = if (level <= 0) 0f else max(height.toFloat(), (width * min(level, 1.0)).toFloat())
  return Drawing(
    mask(width, height, density) { drawRect(0f, 0f, full, height.toFloat(), it) },
    mask(width, height, density) { drawRect(0f, 0f, width.toFloat(), height.toFloat(), it) },
  )
}

// One square is one thing. A line of squares: its middle, how many there are, and if they have the strong color.
internal class Line(val middle: Float, val count: Int, val strong: Boolean)

internal fun squaresOf(lines: List<Line>, side: Float, gap: Float, width: Int, height: Int, density: Float): Drawing {
  fun draw(strong: Boolean) = mask(width, height, density) { paint ->
    for (line in lines) if (line.strong == strong) repeat(line.count) { at ->
      val left = at * (side + gap)
      drawRect(left, line.middle - side / 2, left + side, line.middle + side / 2, paint)
    }
  }
  return Drawing(draw(true), draw(false))
}

// The shape of a state on 16 x 16, the same as `Sign` of lib/tiles.tsx: its lines are 2 wide, and each mark stands on the center
// of its circle. The shape says it, and the color only helps. "todo" has only the empty place, so that the names stay below each other.
internal fun markOf(state: String, size: Int, density: Float): Bitmap = mask(size, size, density) { paint ->
  scale(size / 16f, size / 16f)
  translate(8f, 8f)
  val hole = Paint(paint).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR) }
  // Two sides of a box that is `half` high and turned. Its middle is not the middle of the two sides, so it moves up.
  fun check(half: Float, with: Paint) {
    translate(0f, (2 - half) * 0.35f)
    rotate(-45f)
    drawPath(Path().apply {
      moveTo(-half, -half / 2); lineTo(2 - half, -half / 2); lineTo(2 - half, half / 2 - 2); lineTo(half, half / 2 - 2); lineTo(half, half / 2); lineTo(-half, half / 2)
    }, with)
  }
  if (state == "bad" || state == "done") drawCircle(0f, 0f, 8f, paint)
  when (state) {
    "good" -> check(6f, paint)
    "done" -> check(4f, hole)
    "bad" -> repeat(2) { rotate(45f + 45f * it); drawRect(-4f, -1f, 4f, 1f, hole) }
    "now" -> {
      drawCircle(0f, 0f, 3f, paint)
      drawCircle(0f, 0f, 7f, Paint(paint).apply { style = Paint.Style.STROKE; strokeWidth = 2f })
    }
  }
}

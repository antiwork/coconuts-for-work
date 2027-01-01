package expo.modules.coconutwidgets

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.format.DateUtils
import android.view.View
import android.widget.RemoteViews
import java.io.File
import java.text.DateFormat
import java.time.Instant
import java.util.Calendar
import kotlin.math.max
import kotlin.math.sqrt

class CoconutWidgetProvider : AppWidgetProvider() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == DAY) return drawAll(context)
    if (intent.action != PIN) return super.onReceive(context, intent)
    val manager = AppWidgetManager.getInstance(context)
    val widget = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val id = intent.getStringExtra("session") ?: return
    if (widget !in widgets(context, manager) || Shelf.stock(context).items.none { it.id == id }) return
    Shelf.choose(context, widget, id)
    draw(context, manager, widget)
  }

  override fun onUpdate(context: Context, manager: AppWidgetManager, widgets: IntArray) {
    for (widget in widgets) draw(context, manager, widget)
  }

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, widget: Int, options: Bundle) {
    draw(context, manager, widget)
  }

  override fun onDeleted(context: Context, widgets: IntArray) {
    for (widget in widgets) Shelf.choose(context, widget, null)
  }

  companion object {
    private const val PIN = "expo.modules.coconutwidgets.PIN"
    private const val DAY = "expo.modules.coconutwidgets.DAY"
    // About the size of the preview in the sheet of the launcher, in dp. The launcher does not say it.
    private const val PREVIEW_WIDTH = 160
    private const val PREVIEW_HEIGHT = 180
    private const val SMALLEST = 110 // `minWidth` and `minHeight` of res/xml/coconut_widget_info.xml.

    fun pin(context: Context, id: String): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
      val manager = AppWidgetManager.getInstance(context)
      if (!manager.isRequestPinAppWidgetSupported) return false
      val provider = ComponentName(context, CoconutWidgetProvider::class.java)
      val intent = Intent(PIN).setComponent(provider).putExtra("session", id)
      val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
      val done = PendingIntent.getBroadcast(context, id.hashCode(), intent,
        PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_CANCEL_CURRENT or mutable)
      // Without a preview the Samsung launcher says "Couldn't add widget." in its sheet.
      val item = Shelf.stock(context).items.firstOrNull { it.id == id }
      val preview = item?.let { Bundle().apply { putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, viewsOf(context, it, "small", PREVIEW_WIDTH, PREVIEW_HEIGHT)) } }
      return manager.requestPinAppWidget(provider, preview, done)
    }

    fun widgets(context: Context, manager: AppWidgetManager) =
      manager.getAppWidgetIds(ComponentName(context, CoconutWidgetProvider::class.java))

    fun drawAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      for (widget in widgets(context, manager)) draw(context, manager, widget)
    }

    fun draw(context: Context, manager: AppWidgetManager, widget: Int) {
      val (items, emptyMessage) = Shelf.stock(context)
      val chosen = Shelf.chosen(context, widget)
      val item = items.firstOrNull { chosen == null || it.id == chosen }
      if (item == null) {
        val views = RemoteViews(context.packageName, R.layout.coconut_widget)
        views.setTextViewText(R.id.coconut_widget_title, "")
        views.setTextViewText(R.id.coconut_widget_line, context.getString(if (items.isEmpty()) emptyMessage else R.string.coconut_widget_gone))
        views.setTextViewText(R.id.coconut_widget_time, "")
        views.setViewVisibility(R.id.coconut_widget_picture, View.GONE)
        views.setViewVisibility(R.id.coconut_widget_words, View.VISIBLE)
        views.setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, "coconut://"))
        manager.updateAppWidget(widget, views)
        return
      }
      wakeAtMidnight(context)
      val options = manager.getAppWidgetOptions(widget)
      fun views(width: String, height: String): RemoteViews {
        val wide = options.getInt(width)
        val high = options.getInt(height)
        return viewsOf(context, item, sizeOf(wide, high).ifEmpty { item.size }, wide, high)
          .apply { setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, item.url)) }
      }
      val upright = views(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
      // The text of a tile is measured for one shape, so a launcher that turns needs the other shape too.
      manager.updateAppWidget(widget, if (upright.layoutId != R.layout.coconut_widget_tile) upright
        else RemoteViews(views(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT), upright))
    }

    // When the day changes, a task becomes "Due soon" or "Late", and the time of the update gets its date. A manifest gets
    // no broadcast for that. This alarm needs no permission and does not wake the phone. All widgets share it. After a
    // restart the system draws them, which sets it again.
    private fun wakeAtMidnight(context: Context) {
      val midnight = Calendar.getInstance().apply { add(Calendar.DATE, 1); set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 1) }
      val day = PendingIntent.getBroadcast(context, 0, Intent(DAY).setComponent(ComponentName(context, CoconutWidgetProvider::class.java)),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      context.getSystemService(AlarmManager::class.java).setWindow(AlarmManager.RTC, midnight.timeInMillis, 10 * DateUtils.MINUTE_IN_MILLIS, day)
    }

    private fun viewsOf(context: Context, item: Item, size: String, width: Int, height: Int): RemoteViews {
      val light = pictureOf(context, item, size, "light")
      val dark = pictureOf(context, item, size, "dark")
      if (item.tiles.isNotEmpty() && light == null && dark == null) {
        // A launcher that does not say the size gets the text for the smallest one.
        val known = width > 0 && height > 0
        return tileOf(context, item, if (known) size else "small", if (known) width else SMALLEST, if (known) height else SMALLEST, timesOf(context, item, size))
      }
      val views = RemoteViews(context.packageName, R.layout.coconut_widget)
      views.setViewVisibility(R.id.coconut_widget_picture, View.GONE)
      views.setViewVisibility(R.id.coconut_widget_words, View.VISIBLE)
      views.setTextViewText(R.id.coconut_widget_title, item.title)
      views.setTextViewText(R.id.coconut_widget_line, item.line)
      val footer = listOf(item.caption, updated(context, timeOf(item))).filter { it.isNotEmpty() }.joinToString("\n")
      if (width > 0 && height > 0) views.setInt(R.id.coconut_widget_line, "setMaxLines", linesOf(context, item, footer, width, height))
      for (view in listOf(R.id.coconut_widget_time, R.id.coconut_widget_chip)) views.setTextViewText(view, footer)
      if (light != null || dark != null) {
        views.setImageViewBitmap(R.id.coconut_widget_picture_light, light ?: dark)
        views.setImageViewBitmap(R.id.coconut_widget_picture_dark, dark ?: light)
        views.setViewVisibility(R.id.coconut_widget_picture, View.VISIBLE)
        views.setViewVisibility(R.id.coconut_widget_words, View.GONE)
      }
      return views
    }

    // The lines of text that fit below the title of a widget of this size in dp. Without a limit TextView cuts the
    // last line in half and shows no "…". The text itself is measured, as a line in Japanese or Arabic is
    // higher than one in English. The numbers are those of res/layout/coconut_widget.xml.
    private fun linesOf(context: Context, item: Item, footer: String, width: Int, height: Int): Int {
      val density = context.resources.displayMetrics.density
      fun size(id: Int) = context.resources.getDimensionPixelSize(id)
      val space = size(R.dimen.coconut_widget_detail_space)
      fun layout(text: String, size: Int, space: Int, bold: Boolean = false) = layoutOf(text, size(size).toFloat(), ((width - 32) * density).toInt(), bold, space)
      val heading = layout(item.title, R.dimen.coconut_widget_row, size(R.dimen.coconut_widget_row_space), true)
      val text = layout(item.line, R.dimen.coconut_widget_detail, space)
      val font = text.paint.fontMetricsInt
      val left = ((height - 32 - 4 - 8) * density).toInt() - heading.getLineTop(minOf(3, heading.lineCount)) - size(R.dimen.coconut_widget_row_space) -
        layout(footer, R.dimen.coconut_widget_detail, space).height - 2 * space
      val fit = (0 until text.lineCount).count { text.getLineBottom(it) <= left }
      // Below a text that fits whole there is room for more lines, if the launcher breaks it at other words.
      val spare = if (fit < text.lineCount) 0 else (left - text.height) / (font.descent - font.ascent + space)
      return max(1, fit + spare)
    }

    // The size of the picture that fits the widget best, from its size in dp: as wide as it is high is `small`,
    // wider than high `medium`, else `large` (lib/home-screen.ts, backend SIZES).
    fun sizeOf(options: Bundle): String =
      sizeOf(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT))

    private fun sizeOf(width: Int, height: Int): String {
      if (width == 0 || height == 0) return ""
      return when {
        width < 200 -> "small"
        height < width * 0.75 -> "medium"
        else -> "large"
      }
    }

    private fun pictureOf(context: Context, item: Item, size: String, appearance: String): Bitmap? {
      val picture = item.pictures["$size-$appearance"]
        ?.let { File(Shelf.folder(context), it) }?.takeIf { it.exists() }
        ?.let { BitmapFactory.decodeFile(it.path) } ?: return null
      val screen = context.resources.displayMetrics
      val most = screen.widthPixels.toLong() * screen.heightPixels * 4 * 3 / 2 / 3
      if (picture.byteCount <= most) return picture
      val ratio = sqrt(most.toDouble() / picture.byteCount)
      return Bitmap.createScaledBitmap(picture, max(1, (picture.width * ratio).toInt()), max(1, (picture.height * ratio).toInt()), true)
    }

    // The last line of a tile, from the most words to the fewest. That a refresh failed comes before the time. A name that stands above it already goes.
    private fun timesOf(context: Context, item: Item, size: String): List<String> {
      val time = timeOf(item)
      val updated = updated(context, time)
      val failed = item.caption.takeIf { it.isNotEmpty() && it != "Refreshing…" }
      val named = size == "small" || item.tiles[0].let { "${it.text("label")} ".startsWith("${item.title} ") && !it.optBoolean("tasks") }
      return listOf(listOf(if (named) "" else item.title, item.caption, updated), listOf(item.caption, updated), listOf(failed ?: updated), listOf(failed ?: time))
        .map { words -> words.filter { it.isNotEmpty() }.joinToString(" · ") }
    }

    private fun updated(context: Context, time: String) = if (time.isEmpty()) "" else context.getString(R.string.coconut_widget_updated, time)

    private fun timeOf(item: Item): String {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return "" // java.time is there from Android 8
      val at = try { Instant.parse(item.at).toEpochMilli() } catch (_: Exception) { return "" }
      return DateUtils.formatSameDayTime(at, System.currentTimeMillis(), DateFormat.SHORT, DateFormat.SHORT).toString()
    }

    private fun open(context: Context, widget: Int, url: String): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return PendingIntent.getActivity(context, widget, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
  }
}

package expo.modules.coconutwidgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.format.DateUtils
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.io.File
import java.text.DateFormat
import java.time.Instant
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

class CoconutWidgetProvider : AppWidgetProvider() {
  override fun onReceive(context: Context, intent: Intent) {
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
    // About the size of the preview in the sheet of the launcher, in dp. The launcher does not say it.
    private const val PREVIEW_WIDTH = 160
    private const val PREVIEW_HEIGHT = 180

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
      val options = manager.getAppWidgetOptions(widget)
      val size = sizeOf(options).ifEmpty { item.size }
      val views = viewsOf(context, item, size, options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
        options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT))
      views.setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, item.url))
      manager.updateAppWidget(widget, views)
    }

    private fun viewsOf(context: Context, item: Item, size: String, width: Int, height: Int): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.coconut_widget)
      views.setViewVisibility(R.id.coconut_widget_picture, View.GONE)
      views.setViewVisibility(R.id.coconut_widget_words, View.VISIBLE)
      views.setTextViewText(R.id.coconut_widget_title, item.title)
      views.setTextViewText(R.id.coconut_widget_line, item.line)
      if (width > 0 && height > 0) views.setInt(R.id.coconut_widget_line, "setMaxLines", linesOf(context, item, width, height))
      val footer = listOf(item.caption, timeOf(context, item)).filter { it.isNotEmpty() }.joinToString("\n")
      views.setTextViewText(R.id.coconut_widget_time, footer)
      val light = pictureOf(context, item, size, "light")
      val dark = pictureOf(context, item, size, "dark")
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
    private fun linesOf(context: Context, item: Item, width: Int, height: Int): Int {
      val screen = context.resources.displayMetrics
      val inside = max(1, ((width - 32) * screen.density).toInt())
      // The size in whole pixels and the way to break lines are those of TextView.
      fun paint(sp: Float) = TextPaint().apply { textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, sp, screen).roundToInt().toFloat() }
      fun layout(text: String, paint: TextPaint) = StaticLayout.Builder.obtain(text, 0, text.length, paint, inside)
        .setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY)
        .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setUseLineSpacingFromFallbacks(true) }.build()
      val heading = layout(item.title, paint(16f).apply { typeface = Typeface.DEFAULT_BOLD })
      val small = paint(14f)
      val font = small.fontMetricsInt
      val left = ((height - 32 - 4 - 24) * screen.density).toInt() - heading.getLineTop(minOf(3, heading.lineCount)) - (font.bottom - font.descent)
      val text = layout(item.line, small)
      val fit = (0 until text.lineCount).count { text.getLineBottom(it) <= left }
      // Below a text that fits whole there is room for more lines, if the launcher breaks it at other words.
      val spare = if (fit < text.lineCount) 0 else (left - text.height) / (font.descent - font.ascent)
      return max(1, fit + spare)
    }

    // The size of the picture that fits the widget best, from its size in dp: as wide as it is high is `small`,
    // wider than high `medium`, else `large` (lib/home-screen.ts, backend SIZES).
    fun sizeOf(options: Bundle): String {
      val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
      val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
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

    private fun timeOf(context: Context, item: Item): String {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return "" // java.time is there from Android 8
      val at = try { Instant.parse(item.at).toEpochMilli() } catch (_: Exception) { return "" }
      return context.getString(R.string.coconut_widget_updated, DateUtils.formatSameDayTime(at, System.currentTimeMillis(), DateFormat.SHORT, DateFormat.SHORT))
    }

    private fun open(context: Context, widget: Int, url: String): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return PendingIntent.getActivity(context, widget, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
  }
}

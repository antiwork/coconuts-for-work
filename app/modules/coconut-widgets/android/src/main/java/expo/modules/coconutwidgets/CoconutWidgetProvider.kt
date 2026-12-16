package expo.modules.coconutwidgets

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
import kotlin.math.max
import kotlin.math.sqrt

// The Home Screen widget of the Android app (docs/app.md, Home Screen widgets): one thing of the bento of the member,
// which the person picks when adding it (CoconutWidgetConfigure). A page of any HTML shows as the picture that the Mac
// drew for the size and the appearance; anything else as its title and line. A tap opens the thing in the app.
class CoconutWidgetProvider : AppWidgetProvider() {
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
    fun widgets(context: Context, manager: AppWidgetManager) =
      manager.getAppWidgetIds(ComponentName(context, CoconutWidgetProvider::class.java))

    fun drawAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      for (widget in widgets(context, manager)) draw(context, manager, widget)
    }

    fun draw(context: Context, manager: AppWidgetManager, widget: Int) {
      val views = RemoteViews(context.packageName, R.layout.coconut_widget)
      val items = Shelf.items(context)
      val chosen = Shelf.chosen(context, widget)
      val item = items?.let { list -> if (chosen == null) list.firstOrNull() else list.firstOrNull { it.id == chosen } }
      views.setViewVisibility(R.id.coconut_widget_picture, View.GONE)
      views.setViewVisibility(R.id.coconut_widget_words, View.VISIBLE)
      if (item == null) {
        views.setTextViewText(R.id.coconut_widget_title, "")
        views.setTextViewText(R.id.coconut_widget_line, context.getString(if (items == null) R.string.coconut_widget_empty else R.string.coconut_widget_gone))
        views.setTextViewText(R.id.coconut_widget_time, "")
        views.setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, "coconut://"))
        manager.updateAppWidget(widget, views)
        return
      }
      views.setTextViewText(R.id.coconut_widget_title, item.title)
      views.setTextViewText(R.id.coconut_widget_line, item.line)
      views.setTextViewText(R.id.coconut_widget_time, timeOf(context, item))
      val size = sizeOf(manager.getAppWidgetOptions(widget))
      val light = pictureOf(context, item, size, "light")
      val dark = pictureOf(context, item, size, "dark")
      if (light != null || dark != null) {
        views.setImageViewBitmap(R.id.coconut_widget_picture_light, light ?: dark)
        views.setImageViewBitmap(R.id.coconut_widget_picture_dark, dark ?: light)
        views.setViewVisibility(R.id.coconut_widget_picture, View.VISIBLE)
        views.setViewVisibility(R.id.coconut_widget_words, View.GONE)
      }
      views.setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, item.url))
      manager.updateAppWidget(widget, views)
    }

    // The size of the picture that fits the widget best, from its size in dp: as wide as it is high is `small`,
    // wider than high `medium`, else `large` (lib/home-screen.ts, backend SIZES).
    fun sizeOf(options: Bundle): String {
      val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
      val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
      if (width == 0 || height == 0) return "medium"
      return when {
        width < 200 -> "small"
        height < width * 0.75 -> "medium"
        else -> "large"
      }
    }

    // A picture of the page, made smaller when needed: the system refuses a widget update whose bitmaps pass
    // 1.5 times the bytes of the screen, and both appearances go in each update, so each gets at most a third.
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

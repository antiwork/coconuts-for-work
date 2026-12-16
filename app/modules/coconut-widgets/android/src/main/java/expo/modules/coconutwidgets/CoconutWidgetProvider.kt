package expo.modules.coconutwidgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.text.format.DateUtils
import android.view.View
import android.widget.RemoteViews
import java.io.File
import java.text.DateFormat
import java.time.Instant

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
    fun drawAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      for (widget in manager.getAppWidgetIds(ComponentName(context, CoconutWidgetProvider::class.java))) draw(context, manager, widget)
    }

    fun draw(context: Context, manager: AppWidgetManager, widget: Int) {
      val views = RemoteViews(context.packageName, R.layout.coconut_widget)
      val items = Shelf.items(context)
      val chosen = Shelf.chosen(context, widget)
      val item = items?.let { list -> if (chosen == null) list.firstOrNull() else list.firstOrNull { it.id == chosen } }
      views.setViewVisibility(R.id.coconut_widget_picture, View.GONE)
      views.setViewVisibility(R.id.coconut_widget_words, View.VISIBLE)
      views.setInt(R.id.coconut_widget_time, "setBackgroundColor", 0)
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
      val picture = item.pictures["${sizeOf(manager.getAppWidgetOptions(widget))}-${if (dark(context)) "dark" else "light"}"]
        ?.let { File(Shelf.folder(context), it) }?.takeIf { it.exists() }
        ?.let { BitmapFactory.decodeFile(it.path) }
      if (picture != null) {
        views.setImageViewBitmap(R.id.coconut_widget_picture, picture)
        views.setViewVisibility(R.id.coconut_widget_picture, View.VISIBLE)
        views.setViewVisibility(R.id.coconut_widget_words, View.GONE)
        views.setInt(R.id.coconut_widget_time, "setBackgroundColor", context.getColor(R.color.coconut_widget_background) and 0x00FFFFFF or (0xD9 shl 24))
      }
      views.setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, item.url))
      manager.updateAppWidget(widget, views)
    }

    // The size of the picture that fits the widget best, from its size in dp: as wide as it is high is `small`,
    // wider than high `medium`, else `large` (lib/home-screen.ts, backend SIZES).
    private fun sizeOf(options: Bundle): String {
      val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
      val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
      if (width == 0 || height == 0) return "medium"
      return when {
        width < 200 -> "small"
        height < width * 0.75 -> "medium"
        else -> "large"
      }
    }

    private fun dark(context: Context): Boolean =
      context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    private fun timeOf(context: Context, item: Item): String {
      if (item.kind == "running") return context.getString(R.string.coconut_widget_now)
      val at = try { Instant.parse(item.at).toEpochMilli() } catch (_: Exception) { return "" }
      return DateUtils.formatSameDayTime(at, System.currentTimeMillis(), DateFormat.SHORT, DateFormat.SHORT).toString()
    }

    private fun open(context: Context, widget: Int, url: String): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return PendingIntent.getActivity(context, widget, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
  }
}

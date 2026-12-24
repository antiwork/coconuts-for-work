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
      val preview = item?.let { Bundle().apply { putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, viewsOf(context, it, "small")) } }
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
      val size = sizeOf(manager.getAppWidgetOptions(widget)).ifEmpty { item.size }
      val views = viewsOf(context, item, size)
      views.setOnClickPendingIntent(R.id.coconut_widget_root, open(context, widget, item.url))
      manager.updateAppWidget(widget, views)
    }

    private fun viewsOf(context: Context, item: Item, size: String): RemoteViews {
      val views = RemoteViews(context.packageName, R.layout.coconut_widget)
      views.setViewVisibility(R.id.coconut_widget_picture, View.GONE)
      views.setViewVisibility(R.id.coconut_widget_words, View.VISIBLE)
      views.setTextViewText(R.id.coconut_widget_title, item.title)
      views.setTextViewText(R.id.coconut_widget_line, item.line)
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

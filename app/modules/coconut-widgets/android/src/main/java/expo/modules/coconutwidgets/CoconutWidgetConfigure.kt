package expo.modules.coconutwidgets

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.ListView
import android.widget.TextView

// Where the person picks the thing of the bento that a new widget shows, and again on a long press of the widget
// ("reconfigurable"). With nothing kept yet, it says to open the app once.
class CoconutWidgetConfigure : Activity() {
  override fun onCreate(saved: Bundle?) {
    super.onCreate(saved)
    val widget = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
    setResult(RESULT_CANCELED, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget))
    if (widget == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()

    val items = Shelf.items(this).orEmpty()
    if (items.isEmpty()) {
      setContentView(TextView(this).apply {
        text = getString(R.string.coconut_widget_empty)
        textSize = 17f
        setPadding(48, 48, 48, 48)
      })
      return
    }
    setContentView(ListView(this).apply {
      adapter = ArrayAdapter(this@CoconutWidgetConfigure, android.R.layout.simple_list_item_1, items.map { it.title.ifBlank { it.line } })
      setOnItemClickListener { _, _, position, _ ->
        Shelf.choose(this@CoconutWidgetConfigure, widget, items[position].id)
        CoconutWidgetProvider.draw(this@CoconutWidgetConfigure, AppWidgetManager.getInstance(this@CoconutWidgetConfigure), widget)
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget))
        finish()
      }
    })
  }
}

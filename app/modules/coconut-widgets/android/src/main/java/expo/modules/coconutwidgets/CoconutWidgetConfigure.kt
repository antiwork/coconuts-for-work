package expo.modules.coconutwidgets

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.Window
import android.view.WindowInsets
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView

// Where the person picks the thing of the bento that a new widget shows, and again on a long press of the widget
// ("reconfigurable"). With nothing kept yet, it says to open the app once.
//
// The screen draws its own title and keeps clear of the system bars: from Android 15 an app is drawn edge to edge, and
// with the action bar of the theme the first rows of the list sat under the bar, where no one could tap them.
class CoconutWidgetConfigure : Activity() {
  override fun onCreate(saved: Bundle?) {
    requestWindowFeature(Window.FEATURE_NO_TITLE)
    super.onCreate(saved)
    val widget = intent?.extras?.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
    setResult(RESULT_CANCELED, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget))
    if (widget == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()

    val (items, emptyMessage) = Shelf.stock(this)
    val screen = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    screen.addView(TextView(this).apply {
      text = getString(R.string.coconut_widget_choose)
      textSize = 22f
      setPadding(48, 48, 48, 24)
    })
    if (items.isEmpty()) {
      screen.addView(TextView(this).apply {
        text = getString(emptyMessage)
        textSize = 17f
        setPadding(48, 24, 48, 48)
      })
    } else {
      screen.addView(ListView(this).apply {
        adapter = ArrayAdapter(this@CoconutWidgetConfigure, android.R.layout.simple_list_item_1,
          listOf(getString(R.string.coconut_widget_first)) + items.map { it.title.ifBlank { it.line } })
        setOnItemClickListener { _, _, position, _ ->
          Shelf.choose(this@CoconutWidgetConfigure, widget, items.getOrNull(position - 1)?.id)
          CoconutWidgetProvider.draw(this@CoconutWidgetConfigure, AppWidgetManager.getInstance(this@CoconutWidgetConfigure), widget)
          setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget))
          finish()
        }
      }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    }
    screen.setOnApplyWindowInsetsListener { view: View, insets: WindowInsets ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      } else {
        @Suppress("DEPRECATION")
        view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
      }
      insets
    }
    setContentView(screen)
  }
}

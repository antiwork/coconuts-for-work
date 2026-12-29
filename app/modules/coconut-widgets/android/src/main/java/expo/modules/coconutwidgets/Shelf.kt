package expo.modules.coconutwidgets

import android.content.Context
import org.json.JSONObject
import java.io.File

// What the Home Screen widgets show, as the app kept it (lib/home-screen.ts): `widgets/widgets.json` and the pictures
// beside it, in the files of the app. Which thing each widget shows is in the preferences `coconut-widgets`.
data class Item(val id: String, val size: String, val kind: String, val title: String, val line: String, val at: String, val caption: String, val url: String, val pictures: Map<String, String>,
  val accent: String, val tiles: List<JSONObject>) // Face.kt says what a widget shows of its tiles.

data class Stock(val items: List<Item>, val emptyMessage: Int)

internal fun JSONObject.text(name: String) = if (isNull(name)) "" else optString(name)
internal fun JSONObject.objects(name: String) = optJSONArray(name)?.let { list -> (0 until list.length()).mapNotNull { list.optJSONObject(it) } }.orEmpty()
internal fun JSONObject.numbers(name: String) = optJSONArray(name)?.let { list -> (0 until list.length()).map { list.optDouble(it) } }.orEmpty().filter { it.isFinite() }

object Shelf {
  private const val CHOSEN = "coconut-widgets"
  private val SAFE = Regex("^[A-Za-z0-9_-][A-Za-z0-9_.-]*$")

  fun folder(context: Context): File = File(context.filesDir, "widgets")

  fun safe(name: String): Boolean = SAFE.matches(name)

  fun stock(context: Context): Stock = try {
    stockOf(File(folder(context), "widgets.json").readText())
  } catch (_: Exception) {
    Stock(emptyList(), R.string.coconut_widget_empty)
  }

  fun stockOf(json: String): Stock {
    val snapshot = JSONObject(json)
    if (snapshot.getString("company").isEmpty()) return Stock(emptyList(), R.string.coconut_widget_unpaired)
    val list = snapshot.getJSONArray("items")
    val items = (0 until list.length()).map { index ->
      val item = list.getJSONObject(index)
      val pictures = item.optJSONObject("pictures")
      Item(
        id = item.getString("id"), size = item.optString("size", "medium"), kind = item.optString("kind"), title = item.optString("title"), line = item.optString("line"),
        at = item.optString("at"), caption = item.optString("caption"), url = item.optString("url"),
        pictures = pictures?.keys()?.asSequence()?.associateWith { pictures.getString(it) } ?: emptyMap(),
        accent = item.optString("accent"), tiles = item.objects("tiles"),
      )
    }
    return Stock(items, R.string.coconut_widget_empty)
  }

  fun chosen(context: Context, widget: Int): String? = context.getSharedPreferences(CHOSEN, Context.MODE_PRIVATE).getString(widget.toString(), null)

  fun choose(context: Context, widget: Int, id: String?) {
    val edit = context.getSharedPreferences(CHOSEN, Context.MODE_PRIVATE).edit()
    if (id == null) edit.remove(widget.toString()) else edit.putString(widget.toString(), id)
    edit.apply()
  }
}

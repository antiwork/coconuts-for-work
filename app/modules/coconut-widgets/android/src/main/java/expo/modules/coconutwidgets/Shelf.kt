package expo.modules.coconutwidgets

import android.content.Context
import org.json.JSONObject
import java.io.File

// What the Home Screen widgets show, as the app kept it (lib/home-screen.ts): `widgets/widgets.json` and the pictures
// beside it, in the files of the app. Which thing each widget shows is in the preferences `coconut-widgets`.
data class Item(val id: String, val kind: String, val title: String, val line: String, val at: String, val url: String, val pictures: Map<String, String>)

object Shelf {
  private const val CHOSEN = "coconut-widgets"
  private val SAFE = Regex("^[A-Za-z0-9_-][A-Za-z0-9_.-]*$")

  fun folder(context: Context): File = File(context.filesDir, "widgets")

  fun safe(name: String): Boolean = SAFE.matches(name)

  fun items(context: Context): List<Item>? {
    val file = File(folder(context), "widgets.json")
    if (!file.exists()) return null
    return try {
      itemsOf(file.readText()).takeIf { it.isNotEmpty() }
    } catch (_: Exception) {
      null
    }
  }

  fun itemsOf(json: String): List<Item> {
    val list = JSONObject(json).getJSONArray("items")
    return (0 until list.length()).map { index ->
      val item = list.getJSONObject(index)
      val pictures = item.optJSONObject("pictures")
      Item(
        id = item.getString("id"), kind = item.optString("kind"), title = item.optString("title"), line = item.optString("line"),
        at = item.optString("at"), url = item.optString("url"),
        pictures = pictures?.keys()?.asSequence()?.associateWith { pictures.getString(it) } ?: emptyMap(),
      )
    }
  }

  fun chosen(context: Context, widget: Int): String? = context.getSharedPreferences(CHOSEN, Context.MODE_PRIVATE).getString(widget.toString(), null)

  fun choose(context: Context, widget: Int, id: String?) {
    val edit = context.getSharedPreferences(CHOSEN, Context.MODE_PRIVATE).edit()
    if (id == null) edit.remove(widget.toString()) else edit.putString(widget.toString(), id)
    edit.apply()
  }
}

package expo.modules.coconutwidgets

import android.appwidget.AppWidgetManager
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// Keeps what the Home Screen widgets show in the files of the app and draws the widgets again (lib/home-screen.ts).
class CoconutWidgetsModule : Module() {
  private val context get() = appContext.reactContext ?: throw CodedException("This app has no context.")

  override fun definition() = ModuleDefinition {
    Name("CoconutWidgets")

    AsyncFunction("pin") { id: String -> CoconutWidgetProvider.pin(context, id) }

    AsyncFunction("configured") {
      val manager = AppWidgetManager.getInstance(context)
      CoconutWidgetProvider.widgets(context, manager).map { widget ->
        mapOf("id" to Shelf.chosen(context, widget).orEmpty(), "size" to CoconutWidgetProvider.sizeOf(manager.getAppWidgetOptions(widget)))
      }
    }

    Function("has") { name: String ->
      Shelf.safe(name) && File(Shelf.folder(context), name).exists()
    }

    AsyncFunction("save") { json: String, pictures: Map<String, String> ->
      val folder = Shelf.folder(context)
      folder.mkdirs()
      for ((name, base64) in pictures) {
        if (!Shelf.safe(name)) continue
        write(File(folder, name), Base64.decode(base64, Base64.DEFAULT))
      }
      write(File(folder, "widgets.json"), json.toByteArray())
      val named = Shelf.stockOf(json).items.flatMap { it.pictures.values }.toSet()
      folder.listFiles()?.filter { it.name.endsWith(".png") && it.name !in named }?.forEach { it.delete() }
      CoconutWidgetProvider.drawAll(context)
    }
  }

  private fun write(file: File, bytes: ByteArray) {
    val next = File(file.parentFile, "${file.name}.next")
    next.writeBytes(bytes)
    if (!next.renameTo(file)) throw CodedException("The widgets could not be kept.")
  }
}

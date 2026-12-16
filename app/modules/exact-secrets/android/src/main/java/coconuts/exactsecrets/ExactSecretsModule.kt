package coconuts.exactsecrets

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.nio.ByteBuffer
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// The Exact app kept each secret in <files>/data/exact/<app id>/secrets-encrypted/<name>, sealed under an
// Android Keystore key of the same app (Exact host/android Secrets.kt, host/painted secret_files.rs). The Expo
// build under the same package id has the same files and the same Keystore, so it opens them.
class ExactSecretsModule : Module() {
  private fun roots(): List<String> {
    val files = appContext.reactContext?.filesDir?.absolutePath ?: return emptyList()
    return File("$files/data/exact").listFiles()?.filter { it.isDirectory }?.map { it.path } ?: emptyList()
  }

  override fun definition() = ModuleDefinition {
    Name("ExactSecrets")

    Function("read") { name: String ->
      if (!ExactEnvelope.validName(name)) return@Function null
      for (root in roots()) {
        val file = File("$root/secrets-encrypted/$name")
        if (!file.isFile) continue
        val opened = try { ExactEnvelope.open(root, name, file.readText(Charsets.UTF_8)) } catch (_: Exception) { null }
        if (opened != null) return@Function opened
      }
      null
    }

    Function("forget") { name: String ->
      if (!ExactEnvelope.validName(name)) return@Function Unit
      for (root in roots()) File("$root/secrets-encrypted/$name").delete()
    }

    Function("attestationKeys") { null as String? }
  }
}

internal object ExactEnvelope {
  private const val ALIAS = "exact.secrets.v1"
  private const val AAD_PREFIX = "exact.secrets.v1\u0000"

  fun validName(name: String): Boolean = Regex("[a-z0-9._-]{1,64}").matches(name) && name != "." && name != ".."

  // The wrapping key of one store root: its alias carries the SHA-256 of the root (Secrets.key).
  private fun key(root: String): SecretKey? {
    val digest = MessageDigest.getInstance("SHA-256").digest(root.toByteArray(Charsets.UTF_8))
    val alias = ALIAS + "." + digest.joinToString("") { "%02x".format(it) }
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    return store.getKey(alias, null) as? SecretKey
  }

  private fun decrypt(key: SecretKey, aad: ByteArray, bytes: ByteArray): ByteArray {
    require(bytes.size >= 28)
    return Cipher.getInstance("AES/GCM/NoPadding").run {
      init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
      updateAAD(aad)
      doFinal(bytes, 12, bytes.size - 12)
    }
  }

  // Version 1, the wrapped data key (12-byte IV + 32-byte key + 16-byte tag), then the sealed UTF-8 value; both
  // seals authenticate "<root>/<name>" (SecretEnvelope.open).
  fun open(root: String, name: String, sealed: String, wrapping: SecretKey? = key(root)): String? {
    wrapping ?: return null
    val bytes = Base64.getDecoder().decode(sealed.trim())
    if (bytes.size < 89 || bytes[0] != 1.toByte()) return null
    val aad = (AAD_PREFIX + "$root/$name").toByteArray(Charsets.UTF_8)
    val data = decrypt(wrapping, aad, bytes.copyOfRange(1, 61))
    try {
      if (data.size != 32) return null
      val plain = decrypt(SecretKeySpec(data, "AES"), aad, bytes.copyOfRange(61, bytes.size))
      try { return Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(plain)).toString() } finally { plain.fill(0) }
    } finally { data.fill(0) }
  }
}

package expo.modules.coconutattest

import android.util.Base64
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityManager.PrepareIntegrityTokenRequest
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenProvider
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenRequest
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.tasks.await
import java.security.MessageDigest

// A Standard Play Integrity request for the relay (relay/src/fcm.js, verifyAndroid). The request hash is the base64url
// SHA-256 of `clientData`, without padding, as the relay computes it. The provider is prepared once per project number.
class CoconutAttestModule : Module() {
  private var provider: Pair<Long, StandardIntegrityTokenProvider>? = null

  override fun definition() = ModuleDefinition {
    Name("CoconutAttest")

    AsyncFunction("attest").SuspendBody { clientData: String, _: String, cloudProjectNumber: String? ->
      val project = cloudProjectNumber?.toLongOrNull() ?: throw CodedException("NoProject", "The relay gave no project number", null)
      val context = appContext.reactContext ?: throw CodedException("NoContext", "The app is not running", null)
      val ready = provider?.takeIf { it.first == project }?.second
        ?: IntegrityManagerFactory.createStandard(context)
          .prepareIntegrityToken(PrepareIntegrityTokenRequest.builder().setCloudProjectNumber(project).build())
          .await()
          .also { provider = project to it }
      val hash = MessageDigest.getInstance("SHA-256").digest(clientData.toByteArray(Charsets.UTF_8))
      val requestHash = Base64.encodeToString(hash, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
      val token = try {
        ready.request(StandardIntegrityTokenRequest.builder().setRequestHash(requestHash).build()).await().token()
      } catch (error: Exception) {
        provider = null
        throw error
      }
      mapOf("format" to "play-integrity", "token" to token, "keyId" to null)
    }

    AsyncFunction("reset") { _: String -> }
  }
}

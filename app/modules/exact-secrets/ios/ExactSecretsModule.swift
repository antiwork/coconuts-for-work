import ExpoModulesCore
import Foundation
import Security

// The Exact app kept each secret as a generic password: the service is the bundle id, the account the name
// (ibex2 secrets/darwin_keychain.mm). An Expo build under the same bundle id and team reads the same items.
public class ExactSecretsModule: Module {
  private var service: String { Bundle.main.bundleIdentifier ?? "" }

  public func definition() -> ModuleDefinition {
    Name("ExactSecrets")

    Function("read") { (name: String) -> String? in
      let query: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword, kSecAttrService: self.service, kSecAttrAccount: name,
        kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne,
      ]
      var item: CFTypeRef?
      guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
      return String(data: data, encoding: .utf8)
    }

    Function("forget") { (name: String) in
      let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: self.service, kSecAttrAccount: name]
      _ = SecItemDelete(query as CFDictionary)
    }

    // The App Attest key ids of the Exact app (packages/attestation, Keys): reused when notifications come to this app.
    Function("attestationKeys") { () -> String? in
      guard let support = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
      else { return nil }
      let file = support.appendingPathComponent(self.service, isDirectory: true).appendingPathComponent("exact-attestation-keys.json")
      guard let data = try? Data(contentsOf: file) else { return nil }
      return String(data: data, encoding: .utf8)
    }
  }
}

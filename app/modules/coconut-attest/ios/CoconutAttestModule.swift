import CryptoKit
import DeviceCheck
import ExpoModulesCore

// App Attest for the relay (relay/src/attest.js). One key for each account (the routing key of lib/push.ts): the first
// call makes the key and attests it, every later call asserts with it. The id of the key and whether it was attested
// stay in the user defaults of the app, under the account; `reset` forgets them, and the next call starts again.
public class CoconutAttestModule: Module {
  private let defaults = UserDefaults.standard
  private func name(_ account: String) -> String { "coconut-attest-" + account }

  public func definition() -> ModuleDefinition {
    Name("CoconutAttest")

    AsyncFunction("attest") { (clientData: String, account: String, _: String?) async throws -> [String: Any?] in
      let service = DCAppAttestService.shared
      guard service.isSupported else { throw AttestException("App Attest is not supported on this device") }
      let hash = Data(SHA256.hash(data: Data(clientData.utf8)))
      if let keyId = self.defaults.string(forKey: self.name(account)), self.defaults.bool(forKey: self.name(account) + "-attested") {
        let assertion = try await service.generateAssertion(keyId, clientDataHash: hash)
        return ["format": "apple-appattest-assertion", "token": assertion.base64EncodedString(), "keyId": keyId]
      }
      let keyId = try await service.generateKey()
      self.defaults.set(keyId, forKey: self.name(account))
      let attestation = try await service.attestKey(keyId, clientDataHash: hash)
      self.defaults.set(true, forKey: self.name(account) + "-attested")
      return ["format": "apple-appattest", "token": attestation.base64EncodedString(), "keyId": keyId]
    }

    AsyncFunction("reset") { (account: String) in
      self.defaults.removeObject(forKey: self.name(account))
      self.defaults.removeObject(forKey: self.name(account) + "-attested")
    }
  }
}

final class AttestException: GenericException<String> {
  override var reason: String { param }
}

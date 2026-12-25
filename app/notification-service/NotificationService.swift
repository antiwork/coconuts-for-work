import CryptoKit
import Foundation
import Security
import UserNotifications

// The notification service of the app (docs/app.md, Notifications). The relay sends a fixed text with the payload that
// the company sealed for this iPhone (app/connector/phones.ts, relay/src/apns.js). This opens the payload and shows its
// title and text; the payload's `navigate` is what the app opens on a tap (lib/notify.ts). The key is the item that the
// app keeps as `coconut-push` (lib/push.ts, lib/notify.ts), which it erases when the phone unpairs. Without the item,
// or when a check fails, the notification keeps the relay's text. A port of exact/notification-service/.
final class NotificationService: UNNotificationServiceExtension {
    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content); return
        }
        if let payload = opened(request.content.userInfo) { NotificationContent.apply(payload, to: content) }
        contentHandler(content)
    }

    /// What lib/push.ts keeps: the phone's X25519 key, the Mac's sender key and the device ID, the keys in standard base64.
    private struct Kept: Decodable {
        let privateKey: Data
        let sender: Data
        let deviceId: String
    }

    private func opened(_ info: [AnyHashable: Any]) -> [String: Any]? {
        // JSONSerialization raises an exception, not an error, for a value that is not JSON. That stops the extension.
        guard let value = info["coconut_encrypted"], JSONSerialization.isValidJSONObject(value),
              let json = try? JSONSerialization.data(withJSONObject: value),
              let envelope = try? JSONDecoder().decode(PushEnvelope.self, from: json),
              let kept = kept(),
              let key = try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: kept.privateKey),
              let sender = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: kept.sender),
              let data = try? envelope.open(recipient: key, sender: sender),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (payload["coconut"] as? [String: Any])?["device_id"] as? String == kept.deviceId else { return nil }
        return payload
    }

    /// expo-secure-store keeps an item as a generic password: the service is its `keychainService` with `:no-auth`
    /// after it, the account the UTF-8 of the key. The app and this extension share the Keychain group of the app
    /// (plugins/notification-service.js), so the query needs no group.
    private func kept() -> Kept? {
        let account = Data("coconut-push".utf8)
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "coconut-push:no-auth", kSecAttrAccount as String: account,
            kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Kept.self, from: data)
    }
}

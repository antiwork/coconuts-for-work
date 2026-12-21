import CryptoKit
import Foundation

public struct PairingCode: Equatable {
    static let alphabet = Array("abcdefghijklmnopqrstuvwxyz234567")

    public let bytes: Data

    /// Read a code. Capital letters are accepted, because a chat app can change them. Return nil for anything else.
    public init?(_ text: String) {
        let characters = Array(text.lowercased())
        guard characters.count == 26 else { return nil }
        var bits = 0, count = 0
        var bytes = Data()
        for character in characters {
            guard let value = Self.alphabet.firstIndex(of: character) else { return nil }
            bits = ((bits << 5) | value) & 0xffff
            count += 5
            if count >= 8 {
                count -= 8
                bytes.append(UInt8(truncatingIfNeeded: bits >> count))
            }
        }
        // 26 characters hold 130 bits. The last 2 bits must be zero, so each code has one spelling.
        guard bits & ((1 << count) - 1) == 0 else { return nil }
        self.bytes = bytes
    }

    private func derive(_ label: String) -> Data {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: bytes), salt: Data(), info: Data(label.utf8),
                               outputByteCount: 32).withUnsafeBytes { Data($0) }
    }

    /// The 32 bytes of the box ID. The relay route uses them in lowercase hex.
    public var boxID: Data { derive("coconut rendezvous id") }
    public var boxIDHex: String { boxID.map { String(format: "%02x", $0) }.joined() }

    /// Seal a version 2 setup for the box: nonce, ciphertext and tag, with the box ID as additional data.
    public func seal(_ setup: Data) throws -> Data {
        try ChaChaPoly.seal(setup, using: SymmetricKey(data: derive("coconut rendezvous key")), authenticating: boxID).combined
    }
}

/// Sends a sealed setup to the rendezvous box of a pairing code on the relay.
public enum Rendezvous {
    public static func check(install: Install, code: PairingCode) async throws {
        let route = ProcessFiles.jsonObject(at: install.tunnel.appendingPathComponent("route.json"))
        let saved = route?["relay"] as? String
        guard saved != nil || !Company.current.isExample,
              let relay = URL(string: saved ?? Company.current.relay) else { return }
        _ = try await send(relay: relay, code: code, setup: nil)
    }

    public static func send(relay: URL, code: PairingCode, setup: Data?) async throws -> Int? {
        var request = URLRequest(url: relay.appendingPathComponent("v1/rendezvous/\(code.boxIDHex)/message"))
        request.httpMethod = setup == nil ? "HEAD" : "POST"
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.httpBody = try setup.map(code.seal)
        request.timeoutInterval = 30
        let response: URLResponse
        do { (_, response) = try await URLSession.shared.data(for: request) }
        catch { throw TeamFailure("Coconuts could not reach the relay. Check your connection and try again.") }
        let reply = response as? HTTPURLResponse
        switch reply?.statusCode ?? 0 {
        case 200..<300: return reply?.value(forHTTPHeaderField: "X-Coconuts-Expires").flatMap(Int.init)
        case 404: throw TeamFailure("The pairing code is wrong or expired. Older relays keep it for only 10 minutes. Send the current message from Coconuts.")
        case 409: throw TeamFailure("The pairing code was already used. Open Coconuts on the phone and check coconuts member.")
        case 429: throw TeamFailure("Too many pairing attempts. Try again later.")
        case 405 where setup == nil, 501 where setup == nil: return nil
        case let status: throw TeamFailure("The relay refused the setup with status \(status).")
        }
    }
}

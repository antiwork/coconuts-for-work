import Foundation

public struct AgentTool: Sendable {
    let transport: TeamTransport

    public init(transport: TeamTransport) {
        self.transport = transport
    }

    func call(_ method: String, _ path: String, _ body: [String: Any]? = nil) async throws -> Data {
        do {
            return try await TeamTool(transport: transport).call(method, path, body)
        } catch let failure as TeamFailure where failure == .oldService {
            throw TeamFailure("The Coconuts service on this Mac does not take agent commands. Run coconuts update, then "
                              + "coconuts status, then try again.")
        }
    }

    static func text(_ data: Data) throws -> String {
        let answer = try JSONSerialization.jsonObject(with: data)
        let text = try JSONSerialization.data(withJSONObject: answer, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        return String(decoding: text, as: UTF8.self)
    }
}

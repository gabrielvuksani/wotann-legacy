import Foundation

// One Server-Sent Events frame from the daemon's /events channel. It carries the raw JSON
// payload as a String so the frame stays Sendable (a [String: Any] would not be), and decodes
// it lazily on whichever thread reads `data`.
struct SSEFrame: Sendable {
    let event: String
    let payloadJSON: String
    /// The daemon stamps every published frame's data with a monotonically increasing per-session
    /// `seq` (turns.ts `withSeq`); it is parsed once here at receipt so the reconnect logic can track
    /// where it is and resume from there. Nil for frames the daemon sends without one (the `ready`
    /// handshake and heartbeat comments).
    let seq: Int?

    var data: [String: Any] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(payloadJSON.utf8)) else { return [:] }
        return obj as? [String: Any] ?? [:]
    }
}

enum DaemonError: Error {
    case http(Int)
    case rpc(String)
    case badResponse
}

// The Stay-available state (#172): whether this Mac holds a sleep-prevention assertion so the
// paired phone can always reach the daemon. `active` means the assertion child is running now;
// the OS only honors it while on AC power, so the mode can never drain a battery.
struct MacPowerStatus: Sendable {
    let available: Bool
    let enabled: Bool
    let active: Bool

    init(json: [String: Any]) {
        available = json["available"] as? Bool ?? false
        enabled = json["enabled"] as? Bool ?? false
        active = json["active"] as? Bool ?? false
    }
}

// The result of chat.send. A small Sendable value (not the raw [String: Any]) so it can cross
// from the client actor back to the main actor.
struct SendResult: Sendable {
    let turnId: String?
    let accepted: Bool
    let queued: Bool
    let reason: String?
}

// The result of starting a sign-in (auth.login). `needsCli` means the sign-in helper isn't installed
// yet, so the wizard offers to install it. A small Sendable value, so it can cross actors.
struct SignInStart: Sendable {
    let started: Bool
    let needsCli: Bool
    let reason: String?
}

struct AutomationPermissionItem: Identifiable, Sendable {
    let id: String
    let name: String
    let status: String

    init(json: [String: Any]) {
        id = json["id"] as? String ?? UUID().uuidString
        name = json["name"] as? String ?? id
        status = json["status"] as? String ?? "failed"
    }

    var ready: Bool { status == "allowed" }
    var label: String {
        switch status {
        case "allowed": return "Allowed"
        case "not_checked": return "Ready to ask"
        case "denied": return "Denied"
        case "timed_out": return "Timed out"
        default: return "Needs review"
        }
    }
}

struct AutomationPermissionResult: Sendable {
    let available: Bool
    let trusted: Bool
    let prompted: Bool
    let items: [AutomationPermissionItem]
}

struct MemoryScanResult: Sendable {
    let capturedCount: Int
    let suggestedCount: Int
    let scannedSessions: Int
    let skippedRunningCount: Int
    let skippedReason: String?

    init(json: [String: Any]) {
        capturedCount = json["capturedCount"] as? Int ?? 0
        suggestedCount = json["suggestedCount"] as? Int ?? 0
        scannedSessions = json["scannedSessions"] as? Int ?? 0
        skippedRunningCount = json["skippedRunningCount"] as? Int ?? 0
        skippedReason = json["skippedReason"] as? String
    }

    var label: String {
        if skippedReason == "learning_paused" { return "Memory paused" }
        if skippedReason == "capture_kinds_empty" { return "Auto-capture off" }
        if capturedCount > 0 { return "Saved \(capturedCount) \(capturedCount == 1 ? "memory" : "memories")" }
        if suggestedCount > 0 { return "\(suggestedCount) for review" }
        if scannedSessions > 1 { return "Scanned \(scannedSessions) chats, nothing new" }
        if skippedRunningCount > 0 { return "Skipped active chat" }
        return "Nothing new"
    }
}

// One past event from a session's log. Sendable so it can cross from the client actor to the main
// actor: a raw decoded data dictionary cannot, so the data is carried as JSON text and decoded lazily
// on the main actor (the same idiom as SSEFrame). This lets a reopened thread rebuild its full
// work-step feed - thinking, tool calls and results, memory - not just the answer text.
struct HistoryEvent: Sendable {
    let seq: Int?
    let kind: String
    let dataJSON: String
    var data: [String: Any] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(dataJSON.utf8)) else { return [:] }
        return obj as? [String: Any] ?? [:]
    }
}

// Where to find a locally running daemon and its token. The token file is written by the
// daemon (32 bytes as 64 hex chars); a client reads the same file. Defaults match the
// daemon's own config: 127.0.0.1:7777 and <workspace>/.agent/token.
enum DaemonConfig {
    static let defaultBaseURL = URL(string: "http://127.0.0.1:7777")!

    static func loadToken(at path: String) -> String? {
        guard let raw = try? String(contentsOfFile: path, encoding: .utf8) else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let isHex = trimmed.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
        return isHex ? trimmed : nil
    }
}

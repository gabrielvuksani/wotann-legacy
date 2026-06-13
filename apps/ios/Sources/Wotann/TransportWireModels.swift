import Foundation

// One Server-Sent Events frame, as the daemon sends it and the bridge forwards it raw. The payload
// stays a String so the frame is Sendable; it decodes lazily on whichever actor reads `data`.
struct SSEFrame: Sendable {
    let event: String
    let payloadJSON: String
    // The daemon stamps each published frame's data with a monotonic per-session `seq`; parsed once
    // here so a reconnect can resume from it. Nil on the ready handshake and heartbeat comments.
    let seq: Int?

    var data: [String: Any] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(payloadJSON.utf8)) else { return [:] }
        return obj as? [String: Any] ?? [:]
    }

    // Parse one raw SSE frame ("event: x\ndata: {json}"), the form the bridge forwards verbatim.
    // Returns nil for an empty or comment-only frame (a heartbeat), which the client ignores.
    static func parse(_ raw: String) -> SSEFrame? {
        var event = "message"
        var payload = ""
        var sawData = false
        for line in raw.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("event: ") { event = String(line.dropFirst("event: ".count)) }
            else if line.hasPrefix("data: ") { payload = String(line.dropFirst("data: ".count)); sawData = true }
        }
        guard sawData else { return nil } // a ": keep-alive" comment carries no data line
        return SSEFrame(event: event, payloadJSON: payload, seq: seqOf(payload))
    }

    private static func seqOf(_ payload: String) -> Int? {
        guard !payload.isEmpty,
              let obj = try? JSONSerialization.jsonObject(with: Data(payload.utf8)) as? [String: Any]
        else { return nil }
        return obj["seq"] as? Int
    }
}

// Whether the paired Mac is signed in and ready to run a model-backed turn. The phone reads this over
// the same daemon RPC as macOS so pairing never masquerades as product readiness.
struct AuthStatus: Sendable, Equatable {
    let ready: Bool
    let provider: String?
    let model: String?
    let label: String
    let detail: String
    let phase: String

    init(json: [String: Any]) {
        self.ready = json["ready"] as? Bool ?? false
        self.provider = json["provider"] as? String
        self.model = json["model"] as? String
        self.label = json["label"] as? String ?? "Unknown"
        self.detail = json["detail"] as? String ?? ""
        self.phase = json["phase"] as? String ?? (self.ready ? "ready" : "idle")
    }
}

// One provider configured in the Mac daemon's store (from auth.providers) - non-secret: keys never
// cross the link. `active` marks the one serving turns; the rest are saved for one-tap switching.
struct ConfiguredProvider: Identifiable, Sendable, Equatable {
    let kind: String
    let model: String?
    let baseUrl: String?
    let active: Bool

    var id: String { kind }

    /// The provider's display name for list rows. Mirrors the macOS app.
    var displayName: String {
        switch kind {
        case "chatgpt-subscription": return "ChatGPT plan"
        case "openai-compatible": return "OpenAI key"
        case "gemini": return "Google key"
        case "nvidia": return "NVIDIA key"
        case "lmstudio": return "LM Studio"
        case "ollama": return "Ollama"
        default: return kind
        }
    }

    /// The plan's credentials are the codex sign-in on the Mac, not a stored key - not removable here.
    var removable: Bool { kind != "chatgpt-subscription" }

    init?(json: [String: Any]) {
        guard let kind = json["kind"] as? String, !kind.isEmpty else { return nil }
        self.kind = kind
        self.model = json["model"] as? String
        self.baseUrl = json["baseUrl"] as? String
        self.active = json["active"] as? Bool ?? false
    }
}

struct SignInStart: Sendable, Equatable {
    let started: Bool
    let needsCli: Bool
    let reason: String?

    init(json: [String: Any]) {
        self.started = json["started"] as? Bool ?? false
        self.needsCli = json["needsCli"] as? Bool ?? false
        self.reason = json["reason"] as? String
    }
}

struct ChatImportPreview: Sendable, Equatable {
    let source: String
    let originalId: String?
    let sessionId: String
    let messageCount: Int
    let userMessageCount: Int
    let assistantMessageCount: Int
    let firstUserText: String?
    let lastMessageText: String?
    let lastActivity: String?

    init?(json: [String: Any]) {
        guard let source = json["source"] as? String,
              let sessionId = json["sessionId"] as? String else { return nil }
        self.source = source
        self.originalId = json["originalId"] as? String
        self.sessionId = sessionId
        self.messageCount = json["messageCount"] as? Int ?? 0
        self.userMessageCount = json["userMessageCount"] as? Int ?? 0
        self.assistantMessageCount = json["assistantMessageCount"] as? Int ?? 0
        self.firstUserText = json["firstUserText"] as? String
        self.lastMessageText = json["lastMessageText"] as? String
        self.lastActivity = json["lastActivity"] as? String
    }

    var sourceTitle: String {
        switch source {
        case "codex": return "Codex"
        case "claude": return "Claude Code"
        case "openclaw": return "OpenClaw"
        case "hermes": return "Hermes Agent"
        default: return "Generic JSONL"
        }
    }

    var countTitle: String {
        "\(messageCount) \(messageCount == 1 ? "message" : "messages")"
    }

    var detailTitle: String {
        if messageCount == 0 { return "No messages" }
        return "\(userMessageCount) user / \(assistantMessageCount) assistant"
    }

    var statusTitle: String {
        messageCount == 0 ? "No messages" : "\(sourceTitle) · \(countTitle)"
    }

    var firstPromptPreview: String {
        let clean = (firstUserText ?? lastMessageText ?? "")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.isEmpty { return "No readable user prompt." }
        return clean.count > 280 ? String(clean.prefix(280)) + "..." : clean
    }
}

struct ChatImportResult: Sendable {
    let preview: ChatImportPreview
    let imported: Bool
    let skippedReason: String?

    init?(json: [String: Any]) {
        guard let preview = ChatImportPreview(json: json) else { return nil }
        self.preview = preview
        self.imported = json["imported"] as? Bool ?? false
        self.skippedReason = json["skippedReason"] as? String
    }

    var statusTitle: String {
        if imported { return "Imported" }
        if skippedReason == "already_imported" { return "Already imported" }
        if skippedReason == "no_messages" { return "No messages found" }
        return "Import skipped"
    }
}

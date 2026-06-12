import Foundation

// The shapes the daemon fills over the wire. The phone is a thin client: these mirror what the
// daemon already emits (the same RPC results and SSE frames the Mac app consumes), parsed from the
// JSON the bridge forwards. Plain Sendable values so they cross from the transport to the main actor.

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

// One element of the agent's accessibility-tree perception, the unit the Work Stage re-renders as a
// native row (role + name, indented by depth, the acted-on one flagged). Mirrors src/browser/stage.ts.
struct StageElement: Identifiable, Sendable, Hashable {
    let id: String
    let role: String
    let name: String
    let depth: Int
    let isTarget: Bool

    init(role: String, name: String, depth: Int, isTarget: Bool, ordinal: Int = 0) {
        self.id = Self.stableId(role: role, name: name, depth: depth, isTarget: isTarget, ordinal: ordinal)
        self.role = role
        self.name = name
        self.depth = depth
        self.isTarget = isTarget
    }

    init?(json: [String: Any], ordinal: Int = 0) {
        guard let role = json["role"] as? String else { return nil }
        self.role = role
        self.name = json["name"] as? String ?? ""
        self.depth = json["depth"] as? Int ?? 0
        self.isTarget = json["target"] as? Bool ?? false
        self.id = Self.stableId(role: self.role, name: self.name, depth: self.depth, isTarget: self.isTarget, ordinal: ordinal)
    }

    // Worth drawing as a row? The accessibility tree is full of structural scaffolding (separators,
    // unnamed groups, decorative images) that means nothing to a watching person. Keep the acted-on
    // target, anything with a real name, and the interactive controls; drop the rest so the Work Stage
    // reads as the page's actual content, not its skeleton. (#143)
    var isMeaningful: Bool {
        if isTarget { return true }
        let r = role.lowercased()
        if r.contains("separator") || r.contains("splitter") || r == "unknown" || r == "axunknown" { return false }
        if !name.isEmpty { return true }
        return StageElement.interactiveRoles.contains(r)
    }

    private static let interactiveRoles: Set<String> = [
        "button", "axbutton", "link", "axlink", "textfield", "axtextfield", "securetextfield",
        "checkbox", "axcheckbox", "radiobutton", "axradiobutton", "menuitem", "axmenuitem",
        "menubutton", "popupbutton", "axpopupbutton", "tab", "axtab", "combobox", "searchfield", "slider",
    ]

    private static func stableId(role: String, name: String, depth: Int, isTarget: Bool, ordinal: Int) -> String {
        "\(ordinal)|\(depth)|\(role)|\(name)|\(isTarget ? "target" : "row")"
    }
}

// A pixel cursor point carried by a Stage frame when the agent targets a visual coordinate rather than an
// accessibility row. x/y are normalized by width/height for display, never used as authority by the client.
struct StageCursorPoint: Sendable, Hashable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let space: String
    let label: String

    init?(json: [String: Any]) {
        guard let x = Self.double(json["x"]),
              let y = Self.double(json["y"]),
              let width = Self.double(json["width"]),
              let height = Self.double(json["height"])
        else { return nil }
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.space = json["space"] as? String ?? "screenshot"
        self.label = json["label"] as? String ?? "visual point"
    }

    var normalizedX: CGFloat { CGFloat(width > 0 ? min(max(x / width, 0), 1) : 0.5) }
    var normalizedY: CGFloat { CGFloat(height > 0 ? min(max(y / height, 0), 1) : 0.5) }
    var coordinateLabel: String { "\(Int(x.rounded())), \(Int(y.rounded()))" }

    private static func double(_ value: Any?) -> Double? {
        if let value = value as? Double { return value }
        if let value = value as? Int { return Double(value) }
        if let value = value as? NSNumber { return value.doubleValue }
        return nil
    }
}

// A compact browser-egress receipt carried by a live Stage frame. It intentionally contains only host,
// count, and a coarse reason; full URLs stay in explicit browser receipts/review surfaces.
struct StageBlockedHost: Sendable, Hashable, Identifiable {
    var id: String { host }
    let host: String
    let count: Int
    let reason: String?

    init?(json: [String: Any]) {
        guard let host = json["host"] as? String, !host.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        self.host = host
        self.count = max(1, json["count"] as? Int ?? 1)
        self.reason = json["reason"] as? String
    }
}

// One frame of the Work Stage: the page the agent is on, what it is doing, in plain language, and the
// elements it perceives with the acted-on target marked. A semantic re-render, never a screenshot.
struct StageFrame: Sendable, Hashable {
    let url: String
    let title: String
    let verb: String       // "read" | "click" | "type" | ...
    let intent: String     // a plain-language line: "Opening the nonstop"
    let elements: [StageElement]
    let targetRole: String?
    let targetName: String?
    let cursor: StageCursorPoint?
    let blockedHosts: [StageBlockedHost]

    init?(json: [String: Any]) {
        guard let url = json["url"] as? String else { return nil }
        self.url = url
        self.title = json["title"] as? String ?? ""
        self.verb = json["verb"] as? String ?? "read"
        self.intent = json["intent"] as? String ?? ""
        // Drop the accessibility tree's structural noise at parse time so the Work Stage only ever holds
        // rows worth drawing (the target, named elements, interactive controls). (#143)
        self.elements = (json["elements"] as? [[String: Any]] ?? [])
            .enumerated()
            .compactMap { StageElement(json: $0.element, ordinal: $0.offset) }
            .filter { $0.isMeaningful }
        let target = json["target"] as? [String: Any]
        self.targetRole = target?["role"] as? String
        self.targetName = target?["name"] as? String
        self.cursor = (json["cursor"] as? [String: Any]).flatMap { StageCursorPoint(json: $0) }
        self.blockedHosts = (json["blockedHosts"] as? [[String: Any]] ?? [])
            .compactMap { StageBlockedHost(json: $0) }
    }

    // The host shown in the Stage's address bar (the bare domain), from the full url.
    var host: String {
        guard let comps = URLComponents(string: url), let host = comps.host else {
            return url.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
        }
        return host
    }

    var blockedRequestCount: Int { blockedHosts.reduce(0) { $0 + $1.count } }
}

// A past or running conversation, from sessions.list. On Mission Control a running one is a live tile;
// a settled one is a recent ledger page.
struct SessionSummary: Identifiable, Sendable {
    let id: String
    let title: String
    let preview: String
    let messageCount: Int
    let lastActivity: String
    let accessLevel: String
    let model: String?
    let effort: String?
    let provider: String?   // the conversation's pinned provider kind, or nil for the active one
    let running: Bool   // a turn is in flight right now (the agent kept working after you closed it)
    let projectId: String?  // the context this chat is filed under, or nil for loose work
    let lastClient: SessionClientOrigin?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        let rawTitle = json["title"] as? String ?? ""
        let rawPreview = json["preview"] as? String ?? ""
        if isPlaceholderSessionTitle(rawTitle), rawPreview.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return nil
        }
        self.preview = rawPreview
        self.title = repairedSessionTitle(rawTitle, preview: self.preview)
        self.messageCount = json["messageCount"] as? Int ?? 0
        self.lastActivity = json["lastActivity"] as? String ?? ""
        self.accessLevel = json["accessLevel"] as? String ?? "ask"
        self.model = json["model"] as? String
        self.effort = json["effort"] as? String
        self.provider = json["provider"] as? String
        self.running = json["running"] as? Bool ?? false
        self.projectId = json["projectId"] as? String
        self.lastClient = SessionClientOrigin(json: json["lastClient"] as? [String: Any])
    }
}

struct SessionClientOrigin: Sendable {
    let surface: String
    let deviceName: String?

    init?(json: [String: Any]?) {
        guard let surface = (json?["surface"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !surface.isEmpty else { return nil }
        let rawName = (json?["deviceName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.surface = surface
        self.deviceName = rawName.flatMap { $0.isEmpty ? nil : $0 }
    }

    var pickupLabel: String {
        switch surface {
        case "ios": return "From iPhone"
        case "macos": return "From Mac"
        case "web": return "From Web"
        case "cli": return "From CLI"
        default: return deviceName.map { "From \($0)" } ?? "From another device"
        }
    }

    func isFrom(surface currentSurface: String) -> Bool {
        surface.caseInsensitiveCompare(currentSurface) == .orderedSame
    }
}

private func isPlaceholderSessionTitle(_ rawTitle: String) -> Bool {
    let trimmed = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return trimmed.isEmpty || trimmed == "untitled" || trimmed == "(untitled)"
}

private func repairedSessionTitle(_ rawTitle: String, preview: String) -> String {
    let trimmed = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    if !isPlaceholderSessionTitle(trimmed) {
        return trimmed
    }
    let fallback = shortTitle(preview)
    return fallback == "New" ? "Conversation" : fallback
}

// A project (a context) as projects.list returns it: a name and a distinguishing color. The phone uses it
// for the home's project chip (which switches context) and to color a chat's filing; full project editing
// lives on the Mac. Mirrors the macOS Project, trimmed to what the phone shows. Color stays a hex string
// so this is a plain Foundation value; the view turns it into a SwiftUI Color where it draws it.
struct Project: Identifiable, Sendable {
    let id: String
    let name: String
    let colorHex: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let name = json["name"] as? String else { return nil }
        self.id = id
        self.name = name
        self.colorHex = json["color"] as? String ?? "#AE5230"
    }
}

// An artifact: a document the agent made or you promoted from an answer (a letter, a comparison, a note).
// The Canvas opens it full-screen on the phone to read, and the composer revises it in place (Magic 1).
// Content is markdown for a doc, JSON for a comparison. Mirrors the macOS Artifact, trimmed to what the
// phone renders. Equatable so the Canvas reseeds only when the agent actually changes it.
struct Artifact: Identifiable, Sendable, Equatable {
    let id: String
    let type: String          // "doc" | "comparison" | "note" | ...
    let title: String
    let content: String
    let sessionId: String?
    let projectId: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.type = json["type"] as? String ?? "doc"
        let rawTitle = (json["title"] as? String) ?? ""
        self.title = rawTitle.isEmpty ? "Document" : rawTitle
        self.content = json["content"] as? String ?? ""
        self.sessionId = json["sessionId"] as? String
        self.projectId = json["projectId"] as? String
    }

    var isComparison: Bool { type == "comparison" }
    var isAdminCase: Bool { type == "admin_case" }
    var kindLabel: String {
        isComparison ? "Comparison" : (isAdminCase ? "Admin case" : "Document")
    }
}

// A lightweight artifact row for the iOS library. The full content is fetched only when the user opens
// it, so a large artifact list stays cheap over the phone link.
struct ArtifactSummary: Identifiable, Sendable {
    let id: String
    let type: String
    let title: String
    let preview: String
    let sessionId: String?
    let projectId: String?
    let updatedAt: String
    let versionCount: Int

    var isComparison: Bool { type == "comparison" }
    var isAdminCase: Bool { type == "admin_case" }
    var kindLabel: String {
        isComparison ? "Comparison" : (isAdminCase ? "Admin case" : "Document")
    }
    var symbol: String {
        isComparison ? "tablecells" : (isAdminCase ? "doc.text.magnifyingglass" : "doc.text")
    }

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.type = json["type"] as? String ?? "doc"
        let rawTitle = json["title"] as? String ?? ""
        self.title = rawTitle.isEmpty ? "Document" : rawTitle
        self.preview = json["preview"] as? String ?? ""
        self.sessionId = json["sessionId"] as? String
        self.projectId = json["projectId"] as? String
        self.updatedAt = json["updatedAt"] as? String ?? ""
        self.versionCount = json["versionCount"] as? Int ?? 0
    }
}

// A saved repeatable workflow. Running it starts a normal guarded turn on the Mac, not a silent replay.
struct RecipeSummary: Identifiable, Sendable {
    let id: String
    let name: String
    let note: String
    let status: String
    let sourceSessionId: String
    let stepCount: Int
    let stepsPreview: [String]
    let runCount: Int
    let updatedAt: String
    let lastRunAt: String?
    let lastRunSessionId: String?
    let preapprovedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let name = json["name"] as? String else { return nil }
        self.id = id
        self.name = name
        self.note = json["description"] as? String ?? ""
        self.status = json["status"] as? String ?? "active"
        self.sourceSessionId = json["sourceSessionId"] as? String ?? ""
        self.stepCount = json["stepCount"] as? Int ?? 0
        self.stepsPreview = json["stepsPreview"] as? [String] ?? []
        self.runCount = json["runCount"] as? Int ?? 0
        self.updatedAt = json["updatedAt"] as? String ?? ""
        self.lastRunAt = json["lastRunAt"] as? String
        self.lastRunSessionId = json["lastRunSessionId"] as? String
        self.preapprovedAt = json["preapprovedAt"] as? String
    }

    var isActive: Bool { status == "active" }
    var isPreapproved: Bool { preapprovedAt != nil }
}

// The local autonomy settings that govern overnight journal and self-improvement runs.
struct AutonomySettings: Sendable, Equatable {
    var mode: String
    var hourLocal: Int
    var nightBudget: Int
    var autopilotDailyLimit: Int

    init(mode: String = "off", hourLocal: Int = 6, nightBudget: Int = 40, autopilotDailyLimit: Int = 6) {
        self.mode = mode
        self.hourLocal = hourLocal
        self.nightBudget = nightBudget
        self.autopilotDailyLimit = autopilotDailyLimit
    }

    init?(json: [String: Any]) {
        self.mode = json["mode"] as? String ?? "off"
        self.hourLocal = json["hourLocal"] as? Int ?? 6
        self.nightBudget = json["nightBudget"] as? Int ?? 40
        self.autopilotDailyLimit = json["autopilotDailyLimit"] as? Int ?? 6
    }

    var modeTitle: String {
        switch mode {
        case "journal": return "Journal"
        case "on": return "On"
        case "autopilot": return "Autopilot"
        default: return "Off"
        }
    }
}

// The Mac's Stay-available state (#172): whether it holds a sleep-prevention assertion so this
// phone can always reach the daemon. The assertion only holds on AC power - never on battery.
struct MacPowerStatus: Sendable, Equatable {
    var available: Bool
    var enabled: Bool
    var active: Bool

    init(json: [String: Any]) {
        available = json["available"] as? Bool ?? false
        enabled = json["enabled"] as? Bool ?? false
        active = json["active"] as? Bool ?? false
    }
}

struct AutonomyBriefingGoal: Identifiable, Sendable, Equatable {
    let id: String
    let title: String
    let mode: String
    let cadence: String
    let triggerKind: String
    let triggerTitle: String
    let detail: String
    let reason: String
    let autopilotLane: String
    let queueLabel: String
    let queueDetail: String
    let recipeName: String?
    let recipePreapprovedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        let mode = json["mode"] as? String ?? "prepare"
        let lane = json["autopilotLane"] as? String ?? (mode == "act" ? "limited_act" : "prepare")
        self.id = id
        self.title = json["title"] as? String ?? "Goal"
        self.mode = mode
        self.cadence = json["cadence"] as? String ?? "daily"
        self.triggerKind = json["triggerKind"] as? String ?? "schedule"
        self.triggerTitle = json["triggerTitle"] as? String ?? AutonomyGoal.cadenceTitle(cadence)
        self.detail = json["detail"] as? String ?? triggerTitle
        self.reason = json["reason"] as? String ?? detail
        self.autopilotLane = lane
        self.queueLabel = json["queueLabel"] as? String ?? Self.defaultQueueLabel(lane)
        self.queueDetail = json["queueDetail"] as? String ?? Self.defaultQueueDetail(lane)
        self.recipeName = json["recipeName"] as? String
        self.recipePreapprovedAt = json["recipePreapprovedAt"] as? String
    }

    var modeTitle: String { mode == "act" ? "Act" : "Prepare" }

    var queueSymbol: String {
        switch autopilotLane {
        case "preapproved_recipe": return "shield.checkered"
        case "limited_act": return "hand.raised.fill"
        default: return "play.fill"
        }
    }

    private static func defaultQueueLabel(_ lane: String) -> String {
        switch lane {
        case "preapproved_recipe": return "Approved recipe"
        case "limited_act": return "Review boundary"
        default: return "Ready"
        }
    }

    private static func defaultQueueDetail(_ lane: String) -> String {
        switch lane {
        case "preapproved_recipe": return "Can act through a pre-approved recipe; high-risk steps still stop."
        case "limited_act": return "Can start in Autopilot; external commits and high-stakes steps park for review."
        default: return "Runs read-only and cannot change the world."
        }
    }
}

struct AutonomyBriefingRun: Identifiable, Sendable, Equatable {
    let id: String
    let goalId: String
    let goalTitle: String
    let sessionId: String
    let mode: String
    let source: String
    let outcome: String
    let note: String
    let ranAt: String
    let reviewedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String,
              let goalId = json["goalId"] as? String,
              let sessionId = json["sessionId"] as? String
        else { return nil }
        self.id = id
        self.goalId = goalId
        self.goalTitle = json["goalTitle"] as? String ?? "Goal run"
        self.sessionId = sessionId
        self.mode = json["mode"] as? String ?? "prepare"
        self.source = json["source"] as? String ?? "rpc"
        self.outcome = json["outcome"] as? String ?? "blocked"
        self.note = json["note"] as? String ?? ""
        self.ranAt = json["ranAt"] as? String ?? ""
        self.reviewedAt = json["reviewedAt"] as? String
    }

    var outcomeTitle: String {
        if reviewedAt != nil { return "Reviewed" }
        return outcome == "failed" ? "Failed" : "Needs review"
    }
    var canReview: Bool { (outcome == "blocked" || outcome == "failed") && reviewedAt == nil }
}

struct AutonomyBriefingAppEvent: Identifiable, Sendable, Equatable {
    let id: String
    let event: String
    let observedAt: String
    let seenCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String,
              let event = json["event"] as? String
        else { return nil }
        self.id = id
        self.event = event
        self.observedAt = json["observedAt"] as? String ?? ""
        self.seenCount = json["seenCount"] as? Int ?? 1
    }

    var shortTitle: String {
        event.replacingOccurrences(of: "Calendar: ", with: "")
            .replacingOccurrences(of: "Reminders: ", with: "")
            .replacingOccurrences(of: "Mail: ", with: "")
            .replacingOccurrences(of: "Notes: ", with: "")
            .replacingOccurrences(of: "Music: ", with: "")
    }
}

struct AutonomyBriefing: Sendable, Equatable {
    var mode: String
    var hourLocal: Int
    var nightBudget: Int
    var autopilotDailyLimit: Int
    var proactiveRunsToday: Int
    var autopilotRunsRemaining: Int?
    var activeGoalCount: Int
    var activeActGoalCount: Int
    var readyToRunCount: Int
    var needsReviewCount: Int
    var blockedReviewCount: Int
    var failedRunCount: Int
    var waitingCount: Int
    var heldByLimitCount: Int
    var preapprovedRecipeCount: Int
    var dueNow: [AutonomyBriefingGoal]
    var heldByAutopilotLimit: [AutonomyBriefingGoal]
    var waitingOnEvents: [AutonomyBriefingGoal]
    var recentReviewRuns: [AutonomyBriefingRun]
    var recentFailedRuns: [AutonomyBriefingRun]
    var recentBlockedRuns: [AutonomyBriefingRun]
    var recentAppEvents: [AutonomyBriefingAppEvent]

    init(
        mode: String = "off",
        hourLocal: Int = 6,
        nightBudget: Int = 40,
        autopilotDailyLimit: Int = 6,
        proactiveRunsToday: Int = 0,
        autopilotRunsRemaining: Int? = nil,
        activeGoalCount: Int = 0,
        activeActGoalCount: Int = 0,
        readyToRunCount: Int = 0,
        needsReviewCount: Int = 0,
        blockedReviewCount: Int = 0,
        failedRunCount: Int = 0,
        waitingCount: Int = 0,
        heldByLimitCount: Int = 0,
        preapprovedRecipeCount: Int = 0,
        dueNow: [AutonomyBriefingGoal] = [],
        heldByAutopilotLimit: [AutonomyBriefingGoal] = [],
        waitingOnEvents: [AutonomyBriefingGoal] = [],
        recentReviewRuns: [AutonomyBriefingRun] = [],
        recentFailedRuns: [AutonomyBriefingRun] = [],
        recentBlockedRuns: [AutonomyBriefingRun] = [],
        recentAppEvents: [AutonomyBriefingAppEvent] = []
    ) {
        self.mode = mode
        self.hourLocal = hourLocal
        self.nightBudget = nightBudget
        self.autopilotDailyLimit = autopilotDailyLimit
        self.proactiveRunsToday = proactiveRunsToday
        self.autopilotRunsRemaining = autopilotRunsRemaining
        self.activeGoalCount = activeGoalCount
        self.activeActGoalCount = activeActGoalCount
        self.readyToRunCount = readyToRunCount
        self.needsReviewCount = needsReviewCount
        self.blockedReviewCount = blockedReviewCount
        self.failedRunCount = failedRunCount
        self.waitingCount = waitingCount
        self.heldByLimitCount = heldByLimitCount
        self.preapprovedRecipeCount = preapprovedRecipeCount
        self.dueNow = dueNow
        self.heldByAutopilotLimit = heldByAutopilotLimit
        self.waitingOnEvents = waitingOnEvents
        self.recentReviewRuns = recentReviewRuns
        self.recentFailedRuns = recentFailedRuns
        self.recentBlockedRuns = recentBlockedRuns
        self.recentAppEvents = recentAppEvents
    }

    init?(json: [String: Any]) {
        self.mode = json["mode"] as? String ?? "off"
        self.hourLocal = json["hourLocal"] as? Int ?? 6
        self.nightBudget = json["nightBudget"] as? Int ?? 40
        self.autopilotDailyLimit = json["autopilotDailyLimit"] as? Int ?? 6
        self.proactiveRunsToday = json["proactiveRunsToday"] as? Int ?? 0
        self.autopilotRunsRemaining = json["autopilotRunsRemaining"] as? Int
        self.activeGoalCount = json["activeGoalCount"] as? Int ?? 0
        self.activeActGoalCount = json["activeActGoalCount"] as? Int ?? 0
        self.readyToRunCount = json["readyToRunCount"] as? Int ?? 0
        self.needsReviewCount = json["needsReviewCount"] as? Int ?? 0
        self.blockedReviewCount = json["blockedReviewCount"] as? Int ?? self.needsReviewCount
        self.failedRunCount = json["failedRunCount"] as? Int ?? 0
        self.waitingCount = json["waitingCount"] as? Int ?? 0
        self.heldByLimitCount = json["heldByLimitCount"] as? Int ?? 0
        self.preapprovedRecipeCount = json["preapprovedRecipeCount"] as? Int ?? 0
        self.dueNow = (json["dueNow"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingGoal(json: $0) }
        self.heldByAutopilotLimit = (json["heldByAutopilotLimit"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingGoal(json: $0) }
        self.waitingOnEvents = (json["waitingOnEvents"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingGoal(json: $0) }
        self.recentBlockedRuns = (json["recentBlockedRuns"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingRun(json: $0) }
        let reviewRuns = (json["recentReviewRuns"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingRun(json: $0) }
        let failedRuns = (json["recentFailedRuns"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingRun(json: $0) }
        self.recentReviewRuns = reviewRuns.isEmpty ? self.recentBlockedRuns.filter { $0.outcome != "failed" } : reviewRuns
        self.recentFailedRuns = failedRuns.isEmpty ? self.recentBlockedRuns.filter { $0.outcome == "failed" } : failedRuns
        self.recentAppEvents = (json["recentAppEvents"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingAppEvent(json: $0) }
    }

    var queueTitle: String {
        if readyToRunCount > 0 { return "\(readyToRunCount) ready" }
        if needsReviewCount > 0 { return "\(needsReviewCount) review" }
        if failedRunCount > 0 { return "\(failedRunCount) failed" }
        if heldByLimitCount > 0 { return "\(heldByLimitCount) held" }
        if waitingCount > 0 { return "\(waitingCount) waiting" }
        return "Clear"
    }

    var runsLeftTitle: String {
        guard mode == "autopilot", let autopilotRunsRemaining else { return "Off" }
        return "\(autopilotRunsRemaining) left"
    }

    var hasWork: Bool {
        readyToRunCount > 0 ||
            needsReviewCount > 0 ||
            failedRunCount > 0 ||
            heldByLimitCount > 0 ||
            waitingCount > 0 ||
            !dueNow.isEmpty ||
            !heldByAutopilotLimit.isEmpty ||
            !waitingOnEvents.isEmpty ||
            !recentReviewRuns.isEmpty ||
            !recentFailedRuns.isEmpty ||
            !recentBlockedRuns.isEmpty
    }
}

// Memory privacy is intentionally small: memory stays on this Mac with sync off; the user can disable
// new learning writes and bound retention while still reviewing and forgetting existing memories.
private let allMemoryCaptureKinds = ["profile", "preference", "fact", "episode"]

struct MemoryPrivacySettings: Sendable, Equatable {
    var storage: String
    var sync: String
    var learning: String
    var retentionDays: Int?
    var captureKinds: [String]

    init(storage: String = "local_plaintext", sync: String = "off", learning: String = "on", retentionDays: Int? = nil, captureKinds: [String] = allMemoryCaptureKinds) {
        self.storage = storage
        self.sync = sync
        self.learning = learning
        self.retentionDays = retentionDays
        self.captureKinds = Self.normalizedCaptureKinds(captureKinds)
    }

    init?(json: [String: Any]) {
        self.storage = json["storage"] as? String ?? "local_plaintext"
        self.sync = json["sync"] as? String ?? "off"
        self.learning = json["learning"] as? String ?? "on"
        self.retentionDays = json["retentionDays"] as? Int
        self.captureKinds = Self.normalizedCaptureKinds(json["captureKinds"] as? [String] ?? allMemoryCaptureKinds)
    }

    var learningEnabled: Bool { learning == "on" }
    var learningReviewing: Bool { learning == "review" }
    var learningPaused: Bool { learning == "off" }
    var learningTitle: String {
        if learningReviewing { return "Review first" }
        return learningEnabled ? "Learning" : "Paused"
    }
    var retentionTitle: String {
        guard let retentionDays else { return "Forever" }
        if retentionDays >= 365 { return "1 year" }
        return "\(retentionDays) days"
    }
    var captureTitle: String {
        if captureKinds.isEmpty { return "None" }
        if captureKinds.count == allMemoryCaptureKinds.count { return "All" }
        return "\(captureKinds.count) kinds"
    }
    var storageTitle: String { "This Mac" }
    var syncTitle: String { "Off" }

    func captures(_ kind: String) -> Bool { captureKinds.contains(kind) }

    func toggledCaptureKinds(_ kind: String) -> [String] {
        var next = Set(captureKinds)
        if next.contains(kind) { next.remove(kind) } else { next.insert(kind) }
        return allMemoryCaptureKinds.filter { next.contains($0) }
    }

    private static func normalizedCaptureKinds(_ kinds: [String]) -> [String] {
        let set = Set(kinds)
        return allMemoryCaptureKinds.filter { set.contains($0) }
    }
}

struct BrowserAllowlistSettings: Sendable, Equatable {
    var configured: [String]
    var user: [String]
    var effective: [String]

    init(configured: [String] = [], user: [String] = [], effective: [String] = []) {
        self.configured = configured
        self.user = user
        self.effective = effective
    }

    init?(json: [String: Any]) {
        self.configured = json["configured"] as? [String] ?? []
        self.user = json["user"] as? [String] ?? []
        self.effective = json["effective"] as? [String] ?? []
    }

    var summaryTitle: String {
        if effective.isEmpty { return "No sites" }
        return "\(effective.count) site\(effective.count == 1 ? "" : "s")"
    }

    var configuredTitle: String {
        configured.isEmpty ? "None" : configured.joined(separator: ", ")
    }
}

struct McpServerInfo: Identifiable, Sendable, Equatable {
    let id: String
    let name: String
    let sourceLabel: String
    let path: String
    let transport: String
    let command: String?
    let url: String?
    let args: [String]
    let envKeys: [String]
    let disabled: Bool
    let riskLevel: String
    let riskReasons: [String]

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.name = json["name"] as? String ?? id
        self.sourceLabel = json["sourceLabel"] as? String ?? "Config"
        self.path = json["path"] as? String ?? ""
        self.transport = json["transport"] as? String ?? "unknown"
        self.command = (json["command"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.url = (json["url"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.args = json["args"] as? [String] ?? []
        self.envKeys = json["envKeys"] as? [String] ?? []
        self.disabled = json["disabled"] as? Bool ?? false
        self.riskLevel = json["riskLevel"] as? String ?? "medium"
        self.riskReasons = json["riskReasons"] as? [String] ?? []
    }

    var statusTitle: String {
        if disabled { return "Disabled" }
        switch transport {
        case "stdio": return "Local stdio"
        case "http", "sse": return "Remote HTTP"
        default: return transport.isEmpty ? "Unknown" : transport
        }
    }

    var targetTitle: String {
        if let command {
            let parts = ([command] + args).filter { !$0.isEmpty }
            return parts.isEmpty ? "No command" : parts.joined(separator: " ")
        }
        if let url { return url }
        return "No target"
    }

    var sourceTitle: String {
        guard !path.isEmpty else { return sourceLabel }
        return "\(sourceLabel): \(path)"
    }

    var envTitle: String {
        if envKeys.isEmpty { return "No env" }
        return "\(envKeys.count) env key\(envKeys.count == 1 ? "" : "s")"
    }

    var riskTitle: String {
        let label: String
        switch riskLevel {
        case "low": label = "Low risk"
        case "high": label = "High risk"
        default: label = "Medium risk"
        }
        let reasons = riskReasons.prefix(3).joined(separator: ", ")
        return reasons.isEmpty ? label : "\(label) · \(reasons)"
    }
}

struct McpToolInfo: Identifiable, Sendable, Equatable {
    var id: String { name }
    let name: String
    let description: String

    init?(json: [String: Any]) {
        guard let name = json["name"] as? String else { return nil }
        self.name = name
        self.description = json["description"] as? String ?? ""
    }
}

struct McpServerProbe: Sendable, Equatable {
    let serverName: String
    let serverInfo: String?
    let tools: [McpToolInfo]
    let truncated: Bool
    let boundary: String

    init?(json: [String: Any]) {
        guard let serverName = json["serverName"] as? String else { return nil }
        self.serverName = serverName
        self.serverInfo = (json["serverInfo"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.tools = (json["tools"] as? [[String: Any]] ?? []).compactMap { McpToolInfo(json: $0) }
        self.truncated = json["truncated"] as? Bool ?? false
        self.boundary = json["boundary"] as? String ?? "Listed tools once, then disconnected."
    }

    var summaryTitle: String {
        if tools.isEmpty { return "No tools advertised" }
        let names = tools.prefix(3).map(\.name).joined(separator: ", ")
        let suffix = tools.count > 3 || truncated ? " +" : ""
        return "\(tools.count) tool\(tools.count == 1 ? "" : "s"): \(names)\(suffix)"
    }
}

struct MemoryOverviewCount: Identifiable, Sendable, Equatable {
    let id: String
    let label: String
    let count: Int

    init(id: String, label: String, count: Int) {
        self.id = id
        self.label = label
        self.count = count
    }

    init?(json: [String: Any], key: String) {
        guard let id = json[key] as? String else { return nil }
        self.id = id
        self.label = json["label"] as? String ?? id
        self.count = json["count"] as? Int ?? 0
    }
}

struct MemoryOverview: Sendable, Equatable {
    let total: Int
    let pendingReview: Int
    let sourceCount: Int
    let byKind: [MemoryOverviewCount]
    let bySourceKind: [MemoryOverviewCount]
    let pendingByKind: [MemoryOverviewCount]

    init(
        total: Int = 0,
        pendingReview: Int = 0,
        sourceCount: Int = 0,
        byKind: [MemoryOverviewCount] = [],
        bySourceKind: [MemoryOverviewCount] = [],
        pendingByKind: [MemoryOverviewCount] = []
    ) {
        self.total = total
        self.pendingReview = pendingReview
        self.sourceCount = sourceCount
        self.byKind = byKind
        self.bySourceKind = bySourceKind
        self.pendingByKind = pendingByKind
    }

    init(json: [String: Any]) {
        self.total = json["total"] as? Int ?? 0
        self.pendingReview = json["pendingReview"] as? Int ?? 0
        self.sourceCount = json["sourceCount"] as? Int ?? 0
        self.byKind = (json["byKind"] as? [[String: Any]] ?? []).compactMap { MemoryOverviewCount(json: $0, key: "kind") }
        self.bySourceKind = (json["bySourceKind"] as? [[String: Any]] ?? [])
            .compactMap { MemoryOverviewCount(json: $0, key: "sourceKind") }
        self.pendingByKind = (json["pendingByKind"] as? [[String: Any]] ?? [])
            .compactMap { MemoryOverviewCount(json: $0, key: "kind") }
    }
}

// A standing goal is a durable autonomy instruction on the Mac. The phone reviews and steers it; the
// daemon decides whether it can run and how much access it gets.
struct AutonomyGoal: Identifiable, Sendable, Equatable {
    let id: String
    let title: String
    let prompt: String
    let status: String
    let cadence: String
    let triggerKind: String
    let triggerPath: String?
    let triggerSettleSeconds: Int
    let mode: String
    let projectId: String?
    let createdAt: String
    let updatedAt: String
    let lastRunAt: String?
    let lastSessionId: String?
    let runCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.title = json["title"] as? String ?? "Goal"
        self.prompt = json["prompt"] as? String ?? ""
        self.status = json["status"] as? String ?? "active"
        self.cadence = json["cadence"] as? String ?? "daily"
        let trigger = json["trigger"] as? [String: Any] ?? [:]
        self.triggerKind = trigger["kind"] as? String ?? "schedule"
        self.triggerPath = (trigger["path"] as? String) ?? (trigger["event"] as? String)
        self.triggerSettleSeconds = trigger["settleSeconds"] as? Int ?? 5
        self.mode = json["mode"] as? String ?? "prepare"
        self.projectId = json["projectId"] as? String
        self.createdAt = json["createdAt"] as? String ?? ""
        self.updatedAt = json["updatedAt"] as? String ?? ""
        self.lastRunAt = json["lastRunAt"] as? String
        self.lastSessionId = json["lastSessionId"] as? String
        self.runCount = json["runCount"] as? Int ?? 0
    }

    var isActive: Bool { status == "active" }
    var modeTitle: String { mode == "act" ? "Act" : "Prepare" }
    var statusTitle: String { isActive ? "Active" : "Paused" }
    var cadenceTitle: String { Self.cadenceTitle(cadence) }
    var isFileTrigger: Bool { triggerKind == "file_change" }
    var isAppEventTrigger: Bool { triggerKind == "app_event" }
    var triggerTitle: String {
        if isFileTrigger { return "File changes" }
        if isAppEventTrigger {
            if let triggerPath, let title = LocationTriggerEvent.compactTitle(for: triggerPath) { return title }
            return "App event"
        }
        return cadenceTitle
    }
    var triggerDetailTitle: String {
        if isFileTrigger {
            guard let triggerPath, !triggerPath.isEmpty else { return "File changes" }
            return "File changes: \(triggerPath)"
        }
        if isAppEventTrigger {
            guard let triggerPath, !triggerPath.isEmpty else { return "App event" }
            if let title = LocationTriggerEvent.detailTitle(for: triggerPath) { return title }
            return "App event: \(triggerPath)"
        }
        return cadenceTitle
    }

    static func cadenceTitle(_ cadence: String) -> String {
        switch cadence {
        case "manual": return "Manual"
        case "weekdays": return "Weekdays"
        case "weekends": return "Weekends"
        case "weekly": return "Weekly"
        default: return "Daily"
        }
    }
}

// One durable standing-goal run record. This is the trust log for autonomy: why it ran, with what access,
// and which conversation contains the resulting work.
struct AutonomyGoalRun: Identifiable, Sendable, Equatable {
    let id: String
    let goalId: String
    let goalTitle: String
    let sessionId: String
    let mode: String
    let cadence: String
    let source: String
    let accessLevel: String
    let resumedRunId: String?
    let outcome: String
    let finishedAt: String?
    let note: String
    let ranAt: String
    let reviewedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String,
              let goalId = json["goalId"] as? String,
              let sessionId = json["sessionId"] as? String
        else { return nil }
        self.id = id
        self.goalId = goalId
        self.goalTitle = json["goalTitle"] as? String ?? "Goal run"
        self.sessionId = sessionId
        self.mode = json["mode"] as? String ?? "prepare"
        self.cadence = json["cadence"] as? String ?? "daily"
        self.source = json["source"] as? String ?? "rpc"
        self.accessLevel = json["accessLevel"] as? String ?? "read"
        self.resumedRunId = json["resumedRunId"] as? String
        self.outcome = json["outcome"] as? String ?? "completed"
        self.finishedAt = json["finishedAt"] as? String
        self.note = json["note"] as? String ?? ""
        self.ranAt = json["ranAt"] as? String ?? ""
        self.reviewedAt = json["reviewedAt"] as? String
    }

    var modeTitle: String { mode == "act" ? "Act" : "Prepare" }
    var sourceTitle: String {
        if resumedRunId != nil { return "Resumed" }
        switch source {
        case "scheduler": return "Scheduled"
        case "trigger": return "Triggered"
        default: return "Run now"
        }
    }
    var accessTitle: String {
        switch accessLevel {
        case "autopilot": return "Autopilot"
        case "full": return "Full access"
        default: return "Read only"
        }
    }
    var cadenceTitle: String { AutonomyGoal.cadenceTitle(cadence) }
    var outcomeTitle: String {
        if reviewedAt != nil { return "Reviewed" }
        switch outcome {
        case "running": return "Running"
        case "blocked": return "Needs review"
        case "failed": return "Failed"
        default: return "Completed"
        }
    }
    var canResume: Bool { outcome == "blocked" || outcome == "failed" }
    var canReview: Bool { (outcome == "blocked" || outcome == "failed") && reviewedAt == nil }
}

struct JournalRecord: Identifiable, Sendable {
    let id: String
    let title: String
    let summary: String
    let memoryId: String?
    let artifactId: String?
    let ranAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.title = json["title"] as? String ?? "Morning briefing"
        self.summary = json["summary"] as? String ?? ""
        self.memoryId = json["memoryId"] as? String
        self.artifactId = json["artifactId"] as? String
        self.ranAt = json["ranAt"] as? String ?? ""
    }
}

struct SelfImprovementRecord: Identifiable, Sendable {
    let id: String
    let title: String
    let summary: String
    let appliedMemoryCount: Int
    let hasPersonaPatch: Bool
    let personaPatchRevertedAt: String?
    let draftRecipeIds: [String]
    let artifactId: String?
    let ranAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.title = json["title"] as? String ?? "Self-improvement"
        self.summary = json["summary"] as? String ?? ""
        self.appliedMemoryCount = (json["appliedMemoryIds"] as? [String] ?? []).count
        let before = json["personaPatchBefore"]
        let after = json["personaPatchAfter"]
        self.hasPersonaPatch = before != nil && !(before is NSNull) && after != nil && !(after is NSNull)
        self.personaPatchRevertedAt = json["personaPatchRevertedAt"] as? String
        self.draftRecipeIds = json["draftRecipeIds"] as? [String] ?? []
        self.artifactId = json["artifactId"] as? String
        self.ranAt = json["ranAt"] as? String ?? ""
    }

    var canRevertPersonaPatch: Bool {
        hasPersonaPatch && personaPatchRevertedAt == nil
    }
}

// A structured comparison the agent built (Magic 3): column headers and a row per option, parsed from a
// "comparison" artifact's JSON content ({title, columns, rows}) and rendered as a table in the Canvas.
struct Comparison: Sendable, Equatable {
    let title: String
    let columns: [String]
    let rows: [[String]]

    init?(content: String) {
        guard let data = content.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rawColumns = obj["columns"] as? [Any], !rawColumns.isEmpty,
              let rawRows = obj["rows"] as? [[Any]] else { return nil }
        self.title = obj["title"] as? String ?? "Comparison"
        self.columns = rawColumns.map { "\($0)" }
        self.rows = rawRows.map { row in row.map { "\($0)" } }
    }
}

// One of the agent's abilities, from tools.list: a plain-language label and description, its risk, a
// category to group by, and whether it is available on this Mac (the screen verbs need the computer-use
// helper). The "what Wotann can do" surface renders these so a new user sees, in plain words, what to ask.
struct ToolInfo: Identifiable, Sendable {
    let name: String
    let label: String
    let description: String
    let risk: String        // "safe" | "caution"
    let category: String    // files | browser | desktop | memory | system | other
    let available: Bool
    var id: String { name }

    init?(json: [String: Any]) {
        guard let name = json["name"] as? String else { return nil }
        self.name = name
        self.label = json["label"] as? String ?? name
        self.description = json["description"] as? String ?? ""
        self.risk = json["risk"] as? String ?? "caution"
        self.category = json["category"] as? String ?? "other"
        self.available = json["available"] as? Bool ?? true
    }
}

// One reasoning-effort choice for a model, from models.list (e.g. "low" / "Low").
struct EffortChoice: Identifiable, Sendable, Hashable {
    let value: String
    let label: String
    var id: String { value }
}

// One model the composer can offer, from models.list: its id, a friendly label, the provider it belongs
// to, and its effort options. Picking one sets the conversation's model via session.model.
struct ModelChoice: Identifiable, Sendable {
    let id: String
    let label: String
    let provider: String
    let efforts: [EffortChoice]
    let isDefault: Bool
    let supportsImages: Bool?

    init(id: String, label: String, provider: String, efforts: [EffortChoice], isDefault: Bool, supportsImages: Bool? = nil) {
        self.id = id
        self.label = label
        self.provider = provider
        self.efforts = efforts
        self.isDefault = isDefault
        self.supportsImages = supportsImages
    }

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.label = json["label"] as? String ?? id
        self.provider = json["provider"] as? String ?? ""
        self.efforts = (json["efforts"] as? [[String: Any]] ?? []).compactMap { e in
            guard let value = e["value"] as? String, let label = e["label"] as? String else { return nil }
            return EffortChoice(value: value, label: label)
        }
        self.isDefault = json["isDefault"] as? Bool ?? false
        self.supportsImages = json["supportsImages"] as? Bool
    }

    var menuLabel: String {
        supportsImages == false ? "\(label) \u{00B7} Text only" : label
    }
}

// One configured provider's section of the grouped model menu, from models.list {all:true}. With
// more than one group the composer pill shows provider sections; picking outside the active group
// pins the conversation to that provider via session.model {provider}.
struct ModelGroupChoice: Identifiable, Sendable {
    let kind: String
    let label: String
    let active: Bool
    let models: [ModelChoice]
    let defaultId: String
    var id: String { kind }

    init?(json: [String: Any]) {
        guard let kind = json["kind"] as? String else { return nil }
        self.kind = kind
        self.label = json["label"] as? String ?? kind
        self.active = json["active"] as? Bool ?? false
        self.models = (json["models"] as? [[String: Any]] ?? []).compactMap { ModelChoice(json: $0) }
        self.defaultId = json["defaultModel"] as? String ?? ""
    }
}

// A consent request parked on the daemon, from approvals.pending: the agent needs a yes before a
// risky or irreversible step. Drives Mission Control's needs-you card and the Stage's approval gate.
struct ApprovalRequest: Identifiable, Sendable {
    let id: String // the callId
    let sessionId: String
    let name: String
    let risk: String
    let summary: String
    let humanLoopReason: String?
    // The exact thing being approved, shown verbatim beneath the summary when it matters for
    // trust - the shell command for run_command - matching the Mac's consent card.
    let detail: String?

    init?(json: [String: Any]) {
        guard let callId = json["callId"] as? String else { return nil }
        self.id = callId
        self.sessionId = json["sessionId"] as? String ?? ""
        self.name = json["name"] as? String ?? "action"
        self.risk = json["risk"] as? String ?? "caution"
        self.humanLoopReason = json["humanLoopReason"] as? String
        let args = json["arguments"] as? [String: Any] ?? [:]
        self.summary = ApprovalRequest.describe(name: self.name, args: args)
        self.detail = ApprovalRequest.verbatimDetail(name: self.name, args: args)
    }

    private static func verbatimDetail(name: String, args: [String: Any]) -> String? {
        if name == "run_command", let command = args["command"] as? String, !command.isEmpty {
            let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
            guard !secretEnv.isEmpty else { return command }
            return "\(command)\nEnv: \(secretEnv.joined(separator: ", "))"
        }
        return nil
    }

    // A plain-language summary so the user reads what will happen, never a tool name. Mirrors the
    // Mac app's consent copy for the cross-platform "one surface" rule.
    private static func describe(name: String, args: [String: Any]) -> String {
        if name == "open_website", let host = args["host"] as? String { return "Open \(host)" }
        if name == "draft_email", let to = args["to"] as? String { return "Draft an email to \(to)" }
        if name == "add_reminder", let text = args["text"] as? String { return "Add a reminder: \(text)" }
        if name == "run_command", let purpose = args["purpose"] as? String {
            let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
            guard !secretEnv.isEmpty else { return purpose }
            return "\(purpose) using env \(secretEnv.joined(separator: ", "))"
        }
        if name == "desktop_read" {
            return "Read what is on your screen" + ((args["app"] as? String).map { " in \($0)" } ?? "")
        }
        if name == "desktop_list_controls" {
            return "List actionable controls" + ((args["app"] as? String).map { " in \($0)" } ?? "")
        }
        if name == "desktop_focus_window" {
            let app = (args["app"] as? String) ?? "an app"
            if let title = args["title"] as? String { return "Bring \(app) window \(title) forward" }
            return "Bring \(app) forward"
        }
        if name == "desktop_close_window" {
            let app = (args["app"] as? String) ?? "the frontmost app"
            if let title = args["title"] as? String { return "Close \(app) window \(title)" }
            return "Close \(app) window"
        }
        if name == "desktop_wait_for" {
            return "Wait for \((args["text"] as? String) ?? (args["title"] as? String) ?? (args["role"] as? String) ?? "a control") on the screen"
        }
        if name == "desktop_click" {
            return "Click \((args["title"] as? String) ?? (args["role"] as? String) ?? "an element") on the screen"
        }
        if name == "desktop_double_click_point" {
            return "Double-click a point from the screen image"
        }
        if name == "desktop_right_click_point" {
            return "Right-click a point from the screen image"
        }
        if name == "desktop_drag_point" {
            return "Drag between two points on the screen"
        }
        if name == "desktop_execute" {
            return "Run a Mac app plan: \((args["intent"] as? String) ?? "desktop task")"
        }
        if name == "desktop_type" {
            if (args["sensitive"] as? Bool) == true { return "Type sensitive text on the screen" }
            return "Type on the screen"
        }
        if name == "desktop_set_value" {
            let field = (args["title"] as? String) ?? (args["role"] as? String) ?? "a field"
            if (args["sensitive"] as? Bool) == true { return "Set sensitive text in \(field) on the screen" }
            if let value = args["value"] as? String { return "Set \(field) on the screen: \(value)" }
            return "Set \(field) on the screen"
        }
        if name == "desktop_key" { return "Press \((args["key"] as? String) ?? "a key")" }
        if name == "desktop_shortcut" {
            let modifiers = (args["modifiers"] as? [String] ?? []).joined(separator: "-")
            return "Press \(modifiers)-\((args["key"] as? String) ?? "?")"
        }
        if name == "desktop_scroll" { return "Scroll \((args["direction"] as? String) ?? "down") on the screen" }
        if name == "clipboard_read" { return "Read your clipboard" }
        if name == "clipboard_write" { return "Copy to your clipboard" }
        if name == "finder_selection" { return "Read Finder selection" }
        if name == "finder_open_selection" { return "Open Finder selection" }
        if name == "spotlight_search" {
            if let query = args["query"] as? String { return "Search your Mac for \(query)" }
            return "Search your Mac"
        }
        if name == "mcp_server_tools_probe" {
            let id = (args["id"] as? String) ?? "an MCP server"
            if let purpose = args["purpose"] as? String { return "Check MCP tools for \(id): \(purpose)" }
            return "Check MCP tools for \(id)"
        }
        if name == "mcp_server_tool_call" {
            let id = (args["id"] as? String) ?? "an MCP server"
            let tool = (args["toolName"] as? String) ?? "a tool"
            if let purpose = args["purpose"] as? String { return "Call MCP tool \(tool) on \(id): \(purpose)" }
            return "Call MCP tool \(tool) on \(id)"
        }
        if name == "browse_click" {
            return "Click \((args["name"] as? String) ?? (args["role"] as? String) ?? "an element") on the page"
        }
        if name == "browse_hover" {
            return "Hover over \((args["name"] as? String) ?? (args["role"] as? String) ?? "an element") on the page"
        }
        if name == "browse_type" {
            return "Type into \((args["name"] as? String) ?? (args["role"] as? String) ?? "a field") on the page"
        }
        if name == "browse_select" {
            let option = (args["option"] as? String) ?? "an option"
            let target = (args["name"] as? String) ?? (args["role"] as? String) ?? "a dropdown"
            return "Select \(option) in \(target) on the page"
        }
        if name == "browse_upload_file" {
            let count = (args["paths"] as? [String])?.count ?? 0
            let target = (args["name"] as? String) ?? (args["role"] as? String) ?? "a file picker"
            return "Upload \(count) web \(count == 1 ? "file" : "files") to \(target)"
        }
        if name == "browse_download_file" {
            let target = (args["name"] as? String) ?? (args["role"] as? String) ?? "a page control"
            if let path = args["path"] as? String { return "Download a web file from \(target) to \(path)" }
            return "Download a web file from \(target)"
        }
        if name == "browse_fill_form" {
            let count = (args["fields"] as? [[String: Any]])?.count ?? 0
            return "Fill \(count) web \(count == 1 ? "field" : "fields")"
        }
        if name == "browse_execute" { return "Run and verify a web plan: \((args["intent"] as? String) ?? "browser task")" }
        if name == "browse_press" { return "Press \((args["key"] as? String) ?? "a key") on the page" }
        if let path = args["path"] as? String { return "Work with \(path)" }
        return "Do something on your computer"
    }
}

func humanLoopReasonLabel(_ reason: String) -> String {
    switch reason {
    case "private browser value": return "Private browser value"
    case "private desktop value": return "Private desktop value"
    case "external browser commit": return "External browser commit"
    case "hard-to-undo shell command": return "Hard-to-undo command"
    case "credential environment use": return "Credential environment use"
    case "private MCP argument": return "Private MCP argument"
    case "credential file operation": return "Credential file operation"
    case "credential memory": return "Credential memory"
    default: return reason
    }
}

// A question the agent asked and is waiting on, from a `question_request` frame (or questions.pending).
// The agent called ask_question; the answer is sent back with chat.answer to resume the turn. The
// options are the offered choices (tappable chips); an empty list means a free-text answer.
struct PendingQuestion: Identifiable, Sendable {
    let sessionId: String
    let turnId: String
    let callId: String
    let question: String
    let options: [String]
    var id: String { callId }

    init?(json: [String: Any], fallbackSessionId: String? = nil) {
        guard let callId = json["callId"] as? String, let question = json["question"] as? String else { return nil }
        self.sessionId = json["sessionId"] as? String ?? fallbackSessionId ?? ""
        self.turnId = json["turnId"] as? String ?? ""
        self.callId = callId
        self.question = question
        self.options = (json["options"] as? [String]) ?? []
    }
}

// One typeset line of the Ledger: a serif verb and a monospaced target ("Opened  google.com/flights"),
// projected from the session's activity log.
struct LedgerLine: Identifiable, Sendable {
    let id = UUID()
    let verb: String
    let target: String
}

// "Good morning / afternoon / evening, Gabriel" by local time, matching the Mac app's greeting.
func greeting() -> String {
    let hour = Calendar.current.component(.hour, from: Date())
    let part = hour < 12 ? "morning" : (hour < 18 ? "afternoon" : "evening")
    return "Good \(part)"
}

// Short relative time ("now", "6m", "2h", "3d", "Jun 1") from an ISO-8601 timestamp.
func shortRelative(_ iso: String) -> String {
    let withFraction = ISO8601DateFormatter()
    withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let date = withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    guard let date else { return "" }
    let seconds = Date().timeIntervalSince(date)
    if seconds < 60 { return "now" }
    if seconds < 3600 { return "\(Int(seconds / 60))m" }
    if seconds < 86_400 { return "\(Int(seconds / 3600))h" }
    if seconds < 7 * 86_400 { return "\(Int(seconds / 86_400))d" }
    let formatter = DateFormatter()
    formatter.dateFormat = "MMM d"
    return formatter.string(from: date)
}

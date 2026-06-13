import Foundation

// The shapes the daemon fills over the wire. The phone is a thin client: these mirror what the
// daemon already emits (the same RPC results and SSE frames the Mac app consumes), parsed from the
// JSON the bridge forwards. Plain Sendable values so they cross from the transport to the main actor.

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

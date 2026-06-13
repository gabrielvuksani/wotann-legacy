import SwiftUI
import Foundation

// Plain value types for the surfaces. These are the shapes the daemon fills over the client.

// How much a conversation may do on its own, mirroring the daemon's access levels. Surfaced in the
// composer as a pill the user can change per conversation.
enum AccessLevel: String, CaseIterable, Identifiable, Sendable {
    case ask, read, full

    var id: String { rawValue }

    var label: String {
        switch self {
        case .ask: return "Ask first"
        case .read: return "Read only"
        case .full: return "Full access"
        }
    }

    var symbol: String {
        switch self {
        case .ask: return "hand.raised"
        case .read: return "eye"
        case .full: return "bolt"
        }
    }

    init(raw: String?) { self = AccessLevel(rawValue: raw ?? "ask") ?? .ask }
}

// One reasoning-effort choice for a model, as models.list returns it: the wire value the daemon
// expects ("low"/"medium"/"high") and the design's plain-language label ("Fast"/"High"/"Max").
struct EffortOption: Identifiable, Sendable, Hashable {
    let value: String
    let label: String
    var id: String { value }
}

// A model the user can pick for a conversation, as models.list returns it. Drives the composer's
// model pill: pick a model and a reasoning effort, and the choice persists on the conversation.
struct ModelOption: Identifiable, Sendable {
    let id: String
    let label: String
    let provider: String
    let efforts: [EffortOption]
    let isDefault: Bool
    let supportsImages: Bool?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.label = json["label"] as? String ?? id
        self.provider = json["provider"] as? String ?? ""
        let rawEfforts = json["efforts"] as? [[String: Any]] ?? []
        self.efforts = rawEfforts.compactMap { e in
            guard let value = e["value"] as? String else { return nil }
            return EffortOption(value: value, label: e["label"] as? String ?? value)
        }
        self.isDefault = json["isDefault"] as? Bool ?? false
        self.supportsImages = json["supportsImages"] as? Bool
    }

    var menuLabel: String {
        supportsImages == false ? "\(label) \u{00B7} Text only" : label
    }
}

// One configured provider's section of the grouped model menu, from models.list {all:true}. When
// more than one group has models, the pill shows sections; picking outside the active group pins
// the conversation to that provider via session.model {provider}.
struct ModelGroup: Identifiable, Sendable {
    let kind: String
    let label: String
    let active: Bool
    let models: [ModelOption]
    let defaultId: String
    var id: String { kind }

    init?(json: [String: Any]) {
        guard let kind = json["kind"] as? String else { return nil }
        self.kind = kind
        self.label = json["label"] as? String ?? kind
        self.active = json["active"] as? Bool ?? false
        self.models = (json["models"] as? [[String: Any]] ?? []).compactMap { ModelOption(json: $0) }
        self.defaultId = json["defaultModel"] as? String ?? ""
    }
}

// A project (a context), as projects.list returns it: a name, a distinguishing color, optional
// standing instructions, and for a code project a folder and branch. Drives the sidebar's project
// blocks. The colored letter-tile is the name's first letter on the project's color.
struct Project: Identifiable, Sendable {
    let id: String
    let name: String
    let colorHex: String
    let instructions: String
    let folder: String?
    let branch: String?
    let order: Int
    let kind: String // "code" | "context"

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let name = json["name"] as? String else { return nil }
        self.id = id
        self.name = name
        self.colorHex = json["color"] as? String ?? "#B0552F"
        self.instructions = json["instructions"] as? String ?? ""
        self.folder = (json["folder"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.branch = (json["branch"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.order = json["order"] as? Int ?? 0
        self.kind = json["kind"] as? String ?? "context"
    }

    var color: Color { Color(hexString: colorHex) }
    var initial: String { name.first.map { String($0).uppercased() } ?? "?" }
    var isCode: Bool { kind == "code" }
}

// One thing the agent did, as activity.recent returns it. Drives the Activity tab and Today's
// "while you were away".
struct ActivityEntry: Identifiable, Sendable {
    let id = UUID()
    let sessionId: String
    let title: String
    let text: String
    let kind: String // "action" | "memory" | "error"
    let consequential: Bool
    let at: String

    init?(json: [String: Any]) {
        guard let text = json["text"] as? String else { return nil }
        self.sessionId = json["sessionId"] as? String ?? ""
        self.title = json["title"] as? String ?? ""
        self.text = text
        self.kind = json["kind"] as? String ?? "action"
        self.consequential = json["consequential"] as? Bool ?? false
        self.at = json["at"] as? String ?? ""
    }
}

// "Good morning / afternoon / evening, Gabriel" by local time. Shared by Today and the new-
// conversation first screen so the greeting reads the same wherever the day starts.
func timeOfDayGreeting() -> String {
    let hour = Calendar.current.component(.hour, from: Date())
    let part = hour < 12 ? "morning" : (hour < 18 ? "afternoon" : "evening")
    return "Good \(part), Gabriel"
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

// A consent request currently parked on the daemon, as approvals.pending returns it. This is what
// drives Today's real "Needs you" card.
struct ApprovalRequest: Identifiable, Sendable {
    let id: String // the callId
    let sessionId: String
    let name: String
    let risk: String
    let summary: String
    let humanLoopReason: String?
    // The exact thing being approved, shown verbatim beneath the summary when it matters for
    // trust - the shell command for run_command - matching the conversation consent card.
    let detail: String?

    init?(json: [String: Any]) {
        guard let callId = json["callId"] as? String else { return nil }
        self.id = callId
        self.sessionId = json["sessionId"] as? String ?? ""
        let name = json["name"] as? String ?? "action"
        self.name = name
        self.risk = json["risk"] as? String ?? "caution"
        self.humanLoopReason = json["humanLoopReason"] as? String
        let args = json["arguments"] as? [String: Any] ?? [:]
        self.summary = ApprovalRequest.describe(name: name, args: args)
        self.detail = ApprovalRequest.verbatimDetail(name: name, args: args)
    }

    private static func verbatimDetail(name: String, args: [String: Any]) -> String? {
        if name == "run_command", let command = args["command"] as? String, !command.isEmpty {
            let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
            guard !secretEnv.isEmpty else { return command }
            return "\(command)\nEnv: \(secretEnv.joined(separator: ", "))"
        }
        return nil
    }

    private static func describe(name: String, args: [String: Any]) -> String {
        if name == "open_website", let host = args["host"] as? String { return "Open \(host)" }
        if name == "open_item" { return "Open \(openTarget(args))" }
        if name == "run_command", let purpose = args["purpose"] as? String {
            let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
            guard !secretEnv.isEmpty else { return purpose }
            return "\(purpose) using env \(secretEnv.joined(separator: ", "))"
        }
        if name == "browse_execute" { return "Run and verify a web plan: \((args["intent"] as? String) ?? "browser task")" }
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
        if name == "browse_upload_file" {
            let count = (args["paths"] as? [String])?.count ?? 0
            return "Upload \(count) web \(count == 1 ? "file" : "files")"
        }
        if name == "browse_download_file" {
            let target = (args["name"] as? String) ?? (args["role"] as? String) ?? "a page control"
            if let path = args["path"] as? String { return "Download a web file from \(target) to \(path)" }
            return "Download a web file from \(target)"
        }
        if let native = nativeActionSummary(name, args) { return native }
        if let path = args["path"] as? String { return "\(verb(name)): \(path)" }
        return verb(name)
    }

    private static func verb(_ name: String) -> String {
        switch name {
        case "files_write": return "Write a file"
        case "files_restore": return "Undo a file change"
        case "finder_selection": return "Read Finder selection"
        case "finder_open_selection": return "Open Finder selection"
        case "spotlight_search": return "Search your Mac"
        case "open_website": return "Open a website"
        case "open_item": return "Open something on your Mac"
        case "browse_hover", "browse_click", "browse_type", "browse_select", "browse_upload_file", "browse_download_file", "browse_fill_form", "browse_execute", "browse_press": return "Act on a web page"
        case "add_reminder": return "Add a reminder"
        case "add_calendar_event": return "Add a calendar event"
        case "create_note": return "Make a note"
        case "draft_email": return "Draft an email"
        case "run_command": return "Run a command"
        case "mcp_server_tools_probe": return "Check MCP tools"
        case "mcp_server_tool_call": return "Call an MCP tool"
        default: return "Do something on your computer"
        }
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

// A question the agent asked and is currently waiting on, as questions.pending returns it. Answering it
// calls chat.answer, which resumes the parked turn; it is not a new user message.
struct PendingQuestion: Identifiable, Sendable {
    let id: String // the callId
    let sessionId: String
    let turnId: String
    let question: String
    let options: [String]

    init?(json: [String: Any], fallbackSessionId: String? = nil) {
        guard let callId = json["callId"] as? String,
              let question = json["question"] as? String else { return nil }
        self.id = callId
        self.sessionId = json["sessionId"] as? String ?? fallbackSessionId ?? ""
        self.turnId = json["turnId"] as? String ?? ""
        self.question = question
        self.options = json["options"] as? [String] ?? []
    }
}

// Whether the daemon is signed in and ready to run a turn, from auth.status. Drives the honest
// "sign in to start" prompt instead of letting the first message fail with a cryptic error.
struct AuthStatus: Sendable {
    let ready: Bool
    let provider: String?
    let model: String?
    let label: String
    let detail: String
    /// idle / pending / ready / failed - lets the wizard wait while a sign-in is in the browser and
    /// offer retry when it failed, instead of guessing from the detail text.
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

// One provider the user has configured (from auth.providers) - non-secret: the daemon never sends
// keys. `active` marks the one serving turns; the rest are saved for one-tap switching.
struct ConfiguredProvider: Identifiable, Sendable {
    let kind: String
    let model: String?
    let baseUrl: String?
    let active: Bool

    var id: String { kind }

    /// The provider's display name for list rows (the active one also gets the daemon's own label).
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

    /// The plan's credentials are the codex sign-in, not a stored key - it cannot be removed here.
    var removable: Bool { kind != "chatgpt-subscription" }

    init?(json: [String: Any]) {
        guard let kind = json["kind"] as? String, !kind.isEmpty else { return nil }
        self.kind = kind
        self.model = json["model"] as? String
        self.baseUrl = json["baseUrl"] as? String
        self.active = json["active"] as? Bool ?? false
    }
}

// Durable-memory privacy policy from the daemon. Storage and sync are locked to local-only for now;
// learning controls whether new memories may be written, and retention bounds how long memories stay.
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

// A local JSONL chat-history import preview/result from imports.preview/imports.run.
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
        let clean = (firstUserText ?? lastMessageText ?? "").replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.isEmpty { return "No readable user prompt." }
        return clean.count > 360 ? String(clean.prefix(360)) + "..." : clean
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
        if imported { return "Imported and opened" }
        if skippedReason == "already_imported" { return "Already imported" }
        if skippedReason == "no_messages" { return "No messages found" }
        return "Import skipped"
    }
}

struct ChatImportDirectoryPreview: Sendable {
    let path: String
    let fileCount: Int
    let importableCount: Int
    let messageCount: Int
    let userMessageCount: Int
    let assistantMessageCount: Int
    let previews: [ChatImportPreview]
    let skippedFileCount: Int
    let truncated: Bool

    init?(json: [String: Any]) {
        guard let path = json["path"] as? String else { return nil }
        self.path = path
        self.fileCount = json["fileCount"] as? Int ?? 0
        self.importableCount = json["importableCount"] as? Int ?? 0
        self.messageCount = json["messageCount"] as? Int ?? 0
        self.userMessageCount = json["userMessageCount"] as? Int ?? 0
        self.assistantMessageCount = json["assistantMessageCount"] as? Int ?? 0
        self.previews = (json["previews"] as? [[String: Any]] ?? []).compactMap(ChatImportPreview.init(json:))
        self.skippedFileCount = json["skippedFileCount"] as? Int ?? 0
        self.truncated = json["truncated"] as? Bool ?? false
    }

    var statusTitle: String {
        if fileCount == 0 { return "No JSONL files" }
        if importableCount == 0 { return "No importable chats" }
        return "\(importableCount) chats · \(messageCount) messages"
    }

    var detailTitle: String {
        var parts = ["\(fileCount) JSONL files"]
        if skippedFileCount > 0 { parts.append("\(skippedFileCount) unreadable") }
        if truncated { parts.append("first 200 files") }
        return parts.joined(separator: " · ")
    }
}

struct ChatImportDirectoryResult: Sendable {
    let preview: ChatImportDirectoryPreview
    let importedCount: Int
    let alreadyImportedCount: Int
    let noMessagesCount: Int
    let results: [ChatImportResult]

    init?(json: [String: Any]) {
        guard let preview = ChatImportDirectoryPreview(json: json) else { return nil }
        self.preview = preview
        self.importedCount = json["importedCount"] as? Int ?? 0
        self.alreadyImportedCount = json["alreadyImportedCount"] as? Int ?? 0
        self.noMessagesCount = json["noMessagesCount"] as? Int ?? 0
        self.results = (json["results"] as? [[String: Any]] ?? []).compactMap(ChatImportResult.init(json:))
    }

    var statusTitle: String {
        if importedCount > 0 { return "Imported \(importedCount)" }
        if alreadyImportedCount > 0 { return "Already imported" }
        if noMessagesCount > 0 { return "No messages found" }
        return "Import skipped"
    }
}

// A past conversation, as the daemon's sessions.list returns it.
struct SessionSummary: Identifiable, Sendable {
    let id: String
    let title: String
    let preview: String
    let messageCount: Int
    let lastActivity: String // ISO-8601 from the daemon
    var projectId: String? // which project this chat is filed under, or nil for a loose chat
    let accessLevel: AccessLevel // how much this conversation may do on its own
    let model: String? // the conversation's chosen model, or nil to use the provider default
    let effort: String? // the conversation's chosen reasoning effort, or nil for the model default
    let provider: String? // the conversation's pinned provider kind, or nil for the active provider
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
        self.projectId = json["projectId"] as? String
        self.accessLevel = AccessLevel(raw: json["accessLevel"] as? String)
        self.model = json["model"] as? String
        self.provider = json["provider"] as? String
        self.effort = json["effort"] as? String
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

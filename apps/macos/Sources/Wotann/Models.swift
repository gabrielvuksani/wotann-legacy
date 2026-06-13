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

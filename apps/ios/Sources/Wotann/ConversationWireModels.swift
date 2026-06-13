import Foundation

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

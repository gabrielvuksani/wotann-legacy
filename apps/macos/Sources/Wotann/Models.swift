import Foundation

// Plain value types for the surfaces. These are the shapes the daemon fills over the client.

// A consent request currently parked on the daemon, as approvals.pending returns it. This is what
// drives Today's real "Needs you" card.
struct ApprovalRequest: Identifiable, Sendable {
    let id: String // the callId
    let sessionId: String
    let name: String
    let risk: String
    let summary: String

    init?(json: [String: Any]) {
        guard let callId = json["callId"] as? String else { return nil }
        self.id = callId
        self.sessionId = json["sessionId"] as? String ?? ""
        let name = json["name"] as? String ?? "action"
        self.name = name
        self.risk = json["risk"] as? String ?? "caution"
        let args = json["arguments"] as? [String: Any] ?? [:]
        self.summary = ApprovalRequest.describe(name: name, args: args)
    }

    private static func describe(name: String, args: [String: Any]) -> String {
        if name == "open_website", let host = args["host"] as? String { return "Open \(host)" }
        if let path = args["path"] as? String { return "\(verb(name)): \(path)" }
        return verb(name)
    }

    private static func verb(_ name: String) -> String {
        switch name {
        case "files_write": return "Write a file"
        case "files_restore": return "Undo a file change"
        case "open_website": return "Open a website"
        case "browse_click", "browse_type", "browse_press": return "Act on a web page"
        default: return "Run \(name)"
        }
    }
}

// A past conversation, as the daemon's sessions.list returns it.
struct SessionSummary: Identifiable, Sendable {
    let id: String
    let title: String
    let preview: String
    let messageCount: Int
    let lastActivity: String // ISO-8601 from the daemon

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        let rawTitle = json["title"] as? String ?? ""
        self.title = rawTitle.isEmpty ? "(untitled)" : rawTitle
        self.preview = json["preview"] as? String ?? ""
        self.messageCount = json["messageCount"] as? Int ?? 0
        self.lastActivity = json["lastActivity"] as? String ?? ""
    }
}

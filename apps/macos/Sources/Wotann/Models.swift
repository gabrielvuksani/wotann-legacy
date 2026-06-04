import Foundation

// Plain value types for the surfaces. These are the shapes the daemon fills over the client.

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

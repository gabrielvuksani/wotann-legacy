import Foundation

// Plain value types for the surfaces. Mock data for now; these are the shapes the daemon
// will fill once the client is wired (a pending approval, an activity item, a session).

struct Approval: Identifiable {
    let id = UUID()
    let title: String
    let detail: String
}

struct ActivityItem: Identifiable {
    let id = UUID()
    let done: Bool
    let title: String
    let note: String
    let when: String
}

struct ResumeItem: Identifiable {
    let id = UUID()
    let title: String
    let subtitle: String
}

// A past conversation, as the daemon's sessions.list returns it. Real data (not mock).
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

enum Mock {
    static let approval = Approval(
        title: "Hold a room at Memmo Alfama for next weekend",
        detail: "Fills the booking form for Friday to Sunday and stops before payment."
    )

    static let activity: [ActivityItem] = [
        ActivityItem(done: true, title: "Compared 4 quiet hotels in Lisbon", note: "ready for you", when: "6m ago"),
        ActivityItem(done: true, title: "Drafted a reply to Mum", note: "waiting for your read", when: "1h ago"),
        ActivityItem(done: false, title: "Home insurance renews in 6 days", note: "I can compare quotes", when: "today"),
    ]

    static let resume: [ResumeItem] = [
        ResumeItem(title: "Lisbon trip", subtitle: "holding a room"),
        ResumeItem(title: "Recipes for the week", subtitle: "3 picked, 1 to go"),
        ResumeItem(title: "Reply to Mum", subtitle: "draft ready"),
    ]
}

import Foundation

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

import Foundation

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

import Foundation

// One thing the agent remembers about you, from memory.list. The id is the daemon's, so it can be
// forgotten. Kind is profile / preference / fact / episode.
struct Memory: Identifiable, Sendable {
    let id: String
    let kind: String
    let text: String
    let source: String
    let createdAt: String
    let sourceKind: String
    let sourceLabel: String
    let sourceSessionId: String?
    let sourceTitle: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let text = json["text"] as? String else { return nil }
        self.id = id
        self.kind = json["kind"] as? String ?? "fact"
        self.text = text
        self.source = json["source"] as? String ?? ""
        self.createdAt = json["createdAt"] as? String ?? ""
        self.sourceKind = json["sourceKind"] as? String ?? "source"
        let label = json["sourceLabel"] as? String ?? ""
        self.sourceLabel = label.isEmpty ? (self.source.isEmpty ? "Unknown source" : "Source \(self.source)") : label
        self.sourceSessionId = json["sourceSessionId"] as? String
        self.sourceTitle = json["sourceTitle"] as? String
    }
}

struct RecalledMemory: Identifiable, Sendable {
    let id: String
    let kind: String
    let text: String
    let source: String
    let createdAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let text = json["text"] as? String else { return nil }
        self.id = id
        self.kind = json["kind"] as? String ?? "fact"
        self.text = text
        self.source = json["source"] as? String ?? ""
        self.createdAt = json["createdAt"] as? String ?? ""
    }
}

struct MemoryRecall: Identifiable, Sendable {
    let id: String
    let sessionId: String
    let title: String
    let at: String
    let profileCount: Int
    let relevantCount: Int
    let totalCount: Int
    let omittedCount: Int
    let memories: [RecalledMemory]

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let sessionId = json["sessionId"] as? String else { return nil }
        let parsedMemories = (json["memories"] as? [[String: Any]] ?? []).compactMap { RecalledMemory(json: $0) }
        self.id = id
        self.sessionId = sessionId
        self.title = json["title"] as? String ?? "Conversation"
        self.at = json["at"] as? String ?? ""
        self.profileCount = json["profileCount"] as? Int ?? 0
        self.relevantCount = json["relevantCount"] as? Int ?? 0
        self.totalCount = json["totalCount"] as? Int ?? parsedMemories.count
        self.omittedCount = json["omittedCount"] as? Int ?? 0
        self.memories = parsedMemories
    }

    var countLabel: String {
        let noun = totalCount == 1 ? "memory" : "memories"
        return omittedCount > 0 ? "\(totalCount) \(noun) used, \(omittedCount) not shown" : "\(totalCount) \(noun) used"
    }
}

struct MemoryRecallSummary: Sendable {
    let turnCount: Int
    let memoryUseCount: Int
    let uniqueMemoryCount: Int
    let topMemories: [MemoryRecallSummaryItem]
    let topSources: [MemoryRecallSourceSummary]

    init(json: [String: Any] = [:]) {
        self.turnCount = json["turnCount"] as? Int ?? 0
        self.memoryUseCount = json["memoryUseCount"] as? Int ?? 0
        self.uniqueMemoryCount = json["uniqueMemoryCount"] as? Int ?? 0
        self.topMemories = (json["topMemories"] as? [[String: Any]] ?? []).compactMap { MemoryRecallSummaryItem(json: $0) }
        self.topSources = (json["topSources"] as? [[String: Any]] ?? []).compactMap { MemoryRecallSourceSummary(json: $0) }
    }

    var hasData: Bool { turnCount > 0 || !topMemories.isEmpty || !topSources.isEmpty }
}

struct MemoryRecallSummaryItem: Identifiable, Sendable {
    let id: String
    let kind: String
    let text: String
    let source: String
    let createdAt: String
    let useCount: Int
    let sessionCount: Int
    let lastUsedAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let text = json["text"] as? String else { return nil }
        self.id = id
        self.kind = json["kind"] as? String ?? "fact"
        self.text = text
        self.source = json["source"] as? String ?? ""
        self.createdAt = json["createdAt"] as? String ?? ""
        self.useCount = json["useCount"] as? Int ?? 0
        self.sessionCount = json["sessionCount"] as? Int ?? 0
        self.lastUsedAt = json["lastUsedAt"] as? String ?? ""
    }

    var kindLabel: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }
}

struct MemoryRecallSourceSummary: Identifiable, Sendable {
    let source: String
    let useCount: Int
    let memoryCount: Int
    let lastUsedAt: String

    var id: String { source }

    init?(json: [String: Any]) {
        guard let source = json["source"] as? String else { return nil }
        self.source = source
        self.useCount = json["useCount"] as? Int ?? 0
        self.memoryCount = json["memoryCount"] as? Int ?? 0
        self.lastUsedAt = json["lastUsedAt"] as? String ?? ""
    }
}

struct MemoryActivity: Identifiable, Sendable {
    let id: String
    let sessionId: String
    let title: String
    let at: String
    let action: String
    let memoryId: String?
    let memoryKind: String
    let text: String?
    let scannedTurns: Int
    let capturedCount: Int
    let suggestedCount: Int
    let skippedKindCount: Int
    let extractionErrorCount: Int
    let skippedReason: String?
    let profileCount: Int
    let relevantCount: Int
    let totalCount: Int
    let omittedCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let sessionId = json["sessionId"] as? String else { return nil }
        self.id = id
        self.sessionId = sessionId
        self.title = json["title"] as? String ?? "Conversation"
        self.at = json["at"] as? String ?? ""
        self.action = json["action"] as? String ?? "scanned"
        self.memoryId = json["memoryId"] as? String
        self.memoryKind = json["memoryKind"] as? String ?? "fact"
        self.text = json["text"] as? String
        self.scannedTurns = json["scannedTurns"] as? Int ?? 0
        self.capturedCount = json["capturedCount"] as? Int ?? 0
        self.suggestedCount = json["suggestedCount"] as? Int ?? 0
        self.skippedKindCount = json["skippedKindCount"] as? Int ?? 0
        self.extractionErrorCount = json["extractionErrorCount"] as? Int ?? 0
        self.skippedReason = json["skippedReason"] as? String
        self.profileCount = json["profileCount"] as? Int ?? 0
        self.relevantCount = json["relevantCount"] as? Int ?? 0
        self.totalCount = json["totalCount"] as? Int ?? 0
        self.omittedCount = json["omittedCount"] as? Int ?? 0
    }

    var actionLabel: String {
        switch action {
        case "saved": return "Saved"
        case "suggested": return "For review"
        case "recalled": return "Used"
        default: return "Scanned"
        }
    }

    var symbol: String {
        switch action {
        case "saved": return "bookmark.fill"
        case "suggested": return "checklist"
        case "recalled": return "arrow.triangle.2.circlepath"
        default: return "magnifyingglass"
        }
    }

    var detailLabel: String {
        switch action {
        case "saved":
            return kindLabel(memoryKind)
        case "suggested":
            return "\(kindLabel(memoryKind)) waiting for review"
        case "recalled":
            let noun = totalCount == 1 ? "memory" : "memories"
            return omittedCount > 0 ? "\(totalCount) \(noun) used, \(omittedCount) hidden" : "\(totalCount) \(noun) used"
        default:
            var parts = ["\(scannedTurns) turns"]
            if capturedCount > 0 { parts.append("\(capturedCount) saved") }
            if suggestedCount > 0 { parts.append("\(suggestedCount) for review") }
            if skippedKindCount > 0 { parts.append("\(skippedKindCount) skipped") }
            if extractionErrorCount > 0 { parts.append("\(extractionErrorCount) extractor errors") }
            if let skippedReason, !skippedReason.isEmpty { parts.append(skippedReasonLabel(skippedReason)) }
            return parts.joined(separator: " · ")
        }
    }

    private func kindLabel(_ kind: String) -> String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }

    private func skippedReasonLabel(_ reason: String) -> String {
        switch reason {
        case "learning_paused": return "learning paused"
        case "capture_kinds_empty": return "no capture types enabled"
        default: return reason.replacingOccurrences(of: "_", with: " ")
        }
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

    var hasAnyActivity: Bool {
        total > 0 || pendingReview > 0 || sourceCount > 0
    }
}

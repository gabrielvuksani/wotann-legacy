import Foundation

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

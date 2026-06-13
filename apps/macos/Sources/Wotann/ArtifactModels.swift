import Foundation

// A retained, editable thing the agent made - a draft or document today. Opened and edited in the
// Canvas, listed on the artifacts page. The full object (with the current content) from artifacts.get
// or an upsert reply. Also the Canvas's open state.
// One earlier version of an artifact's content (the prior text, kept when an edit changed it). Oldest
// first in Artifact.versions; the current content is the live one, not in this list.
struct ArtifactVersion: Sendable, Equatable {
    let content: String
    let at: String

    init?(json: [String: Any]) {
        guard let content = json["content"] as? String else { return nil }
        self.content = content
        self.at = json["at"] as? String ?? ""
    }
}

// A structured comparison the agent built (Magic 3): column headers and a row of short cells per
// option. Parsed from a "comparison" artifact's JSON content; rendered as a table in the Canvas.
struct Comparison: Sendable, Equatable {
    let title: String
    let columns: [String]
    let rows: [[String]]

    init?(content: String) {
        guard let data = content.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rawColumns = obj["columns"] as? [Any], !rawColumns.isEmpty,
              let rawRows = obj["rows"] as? [[Any]] else { return nil }
        self.title = obj["title"] as? String ?? "Comparison"
        self.columns = rawColumns.map { "\($0)" }
        self.rows = rawRows.map { row in row.map { "\($0)" } }
    }

    // A readable, tab-separated rendering for the Copy verb (pastes cleanly into a doc or sheet).
    func asPlainText() -> String {
        ([columns] + rows).map { $0.joined(separator: "\t") }.joined(separator: "\n")
    }
}

struct Artifact: Sendable, Identifiable, Equatable {
    let id: String
    let type: String
    let title: String
    let content: String
    let sessionId: String
    let projectId: String?
    /// Prior contents, oldest first - the version timeline you can restore from.
    let versions: [ArtifactVersion]

    /// How many earlier versions exist (drives the "Saved" / history affordances).
    var versionCount: Int { versions.count }

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.type = json["type"] as? String ?? "document"
        self.title = json["title"] as? String ?? "Untitled"
        self.content = json["content"] as? String ?? ""
        self.sessionId = json["sessionId"] as? String ?? ""
        self.projectId = json["projectId"] as? String
        self.versions = (json["versions"] as? [[String: Any]] ?? []).compactMap { ArtifactVersion(json: $0) }
    }
}

// A lightweight artifact summary for the artifacts page list (no full content or history).
struct ArtifactSummary: Sendable, Identifiable {
    let id: String
    let type: String
    let title: String
    let preview: String
    let sessionId: String
    let projectId: String?
    let updatedAt: String
    let versionCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.type = json["type"] as? String ?? "document"
        self.title = json["title"] as? String ?? "Untitled"
        self.preview = json["preview"] as? String ?? ""
        self.sessionId = json["sessionId"] as? String ?? ""
        self.projectId = json["projectId"] as? String
        self.updatedAt = json["updatedAt"] as? String ?? ""
        self.versionCount = json["versionCount"] as? Int ?? 0
    }
}

// A saved repeatable workflow, built from a previous conversation and run as a normal new turn. The
// daemon stores the full recipe; the app lists only the summary fields it needs for library actions.
struct RecipeSummary: Sendable, Identifiable {
    let id: String
    let name: String
    let note: String
    let status: String
    let sourceSessionId: String
    let stepCount: Int
    let stepsPreview: [String]
    let createdAt: String
    let updatedAt: String
    let runCount: Int
    let lastRunAt: String?
    let lastRunSessionId: String?
    let preapprovedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.name = json["name"] as? String ?? "Recipe"
        self.note = json["description"] as? String ?? ""
        self.status = json["status"] as? String ?? "active"
        self.sourceSessionId = json["sourceSessionId"] as? String ?? ""
        self.stepCount = json["stepCount"] as? Int ?? 0
        self.stepsPreview = json["stepsPreview"] as? [String] ?? []
        self.createdAt = json["createdAt"] as? String ?? ""
        self.updatedAt = json["updatedAt"] as? String ?? ""
        self.runCount = json["runCount"] as? Int ?? 0
        self.lastRunAt = json["lastRunAt"] as? String
        self.lastRunSessionId = json["lastRunSessionId"] as? String
        self.preapprovedAt = json["preapprovedAt"] as? String
    }

    var isActive: Bool { status == "active" }
    var isPreapproved: Bool { preapprovedAt != nil }
}

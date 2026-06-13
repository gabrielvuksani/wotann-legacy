import Foundation

// One of the agent's real abilities, from tools.list. The daemon derives the list from the same
// registry the model uses, then adds plain-language copy and availability so Settings can explain
// what Wotann can do without guessing from app UI.
struct ToolInfo: Identifiable, Sendable, Equatable {
    let name: String
    let label: String
    let description: String
    let risk: String
    let category: String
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


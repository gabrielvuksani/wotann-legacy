import CoreGraphics
import Foundation

// One element of the agent's accessibility-tree perception, the unit the Work Stage re-renders as a
// native row (role + name, indented by depth, the acted-on one flagged). Mirrors src/browser/stage.ts.
struct StageElement: Identifiable, Sendable, Hashable {
    let id: String
    let role: String
    let name: String
    let depth: Int
    let isTarget: Bool

    init(role: String, name: String, depth: Int, isTarget: Bool, ordinal: Int = 0) {
        self.id = Self.stableId(role: role, name: name, depth: depth, isTarget: isTarget, ordinal: ordinal)
        self.role = role
        self.name = name
        self.depth = depth
        self.isTarget = isTarget
    }

    init?(json: [String: Any], ordinal: Int = 0) {
        guard let role = json["role"] as? String else { return nil }
        self.role = role
        self.name = json["name"] as? String ?? ""
        self.depth = json["depth"] as? Int ?? 0
        self.isTarget = json["target"] as? Bool ?? false
        self.id = Self.stableId(role: self.role, name: self.name, depth: self.depth, isTarget: self.isTarget, ordinal: ordinal)
    }

    // Worth drawing as a row? The accessibility tree is full of structural scaffolding (separators,
    // unnamed groups, decorative images) that means nothing to a watching person. Keep the acted-on
    // target, anything with a real name, and the interactive controls; drop the rest so the Work Stage
    // reads as the page's actual content, not its skeleton. (#143)
    var isMeaningful: Bool {
        if isTarget { return true }
        let r = role.lowercased()
        if r.contains("separator") || r.contains("splitter") || r == "unknown" || r == "axunknown" { return false }
        if !name.isEmpty { return true }
        return StageElement.interactiveRoles.contains(r)
    }

    private static let interactiveRoles: Set<String> = [
        "button", "axbutton", "link", "axlink", "textfield", "axtextfield", "securetextfield",
        "checkbox", "axcheckbox", "radiobutton", "axradiobutton", "menuitem", "axmenuitem",
        "menubutton", "popupbutton", "axpopupbutton", "tab", "axtab", "combobox", "searchfield", "slider",
    ]

    private static func stableId(role: String, name: String, depth: Int, isTarget: Bool, ordinal: Int) -> String {
        "\(ordinal)|\(depth)|\(role)|\(name)|\(isTarget ? "target" : "row")"
    }
}

// A pixel cursor point carried by a Stage frame when the agent targets a visual coordinate rather than an
// accessibility row. x/y are normalized by width/height for display, never used as authority by the client.
struct StageCursorPoint: Sendable, Hashable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let space: String
    let label: String

    init?(json: [String: Any]) {
        guard let x = Self.double(json["x"]),
              let y = Self.double(json["y"]),
              let width = Self.double(json["width"]),
              let height = Self.double(json["height"])
        else { return nil }
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.space = json["space"] as? String ?? "screenshot"
        self.label = json["label"] as? String ?? "visual point"
    }

    var normalizedX: CGFloat { CGFloat(width > 0 ? min(max(x / width, 0), 1) : 0.5) }
    var normalizedY: CGFloat { CGFloat(height > 0 ? min(max(y / height, 0), 1) : 0.5) }
    var coordinateLabel: String { "\(Int(x.rounded())), \(Int(y.rounded()))" }

    private static func double(_ value: Any?) -> Double? {
        if let value = value as? Double { return value }
        if let value = value as? Int { return Double(value) }
        if let value = value as? NSNumber { return value.doubleValue }
        return nil
    }
}

// A compact browser-egress receipt carried by a live Stage frame. It intentionally contains only host,
// count, and a coarse reason; full URLs stay in explicit browser receipts/review surfaces.
struct StageBlockedHost: Sendable, Hashable, Identifiable {
    var id: String { host }
    let host: String
    let count: Int
    let reason: String?

    init?(json: [String: Any]) {
        guard let host = json["host"] as? String, !host.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        self.host = host
        self.count = max(1, json["count"] as? Int ?? 1)
        self.reason = json["reason"] as? String
    }
}

// One frame of the Work Stage: the page the agent is on, what it is doing, in plain language, and the
// elements it perceives with the acted-on target marked. A semantic re-render, never a screenshot.
struct StageFrame: Sendable, Hashable {
    let url: String
    let title: String
    let verb: String       // "read" | "click" | "type" | ...
    let intent: String     // a plain-language line: "Opening the nonstop"
    let elements: [StageElement]
    let targetRole: String?
    let targetName: String?
    let cursor: StageCursorPoint?
    let blockedHosts: [StageBlockedHost]

    init?(json: [String: Any]) {
        guard let url = json["url"] as? String else { return nil }
        self.url = url
        self.title = json["title"] as? String ?? ""
        self.verb = json["verb"] as? String ?? "read"
        self.intent = json["intent"] as? String ?? ""
        // Drop the accessibility tree's structural noise at parse time so the Work Stage only ever holds
        // rows worth drawing (the target, named elements, interactive controls). (#143)
        self.elements = (json["elements"] as? [[String: Any]] ?? [])
            .enumerated()
            .compactMap { StageElement(json: $0.element, ordinal: $0.offset) }
            .filter { $0.isMeaningful }
        let target = json["target"] as? [String: Any]
        self.targetRole = target?["role"] as? String
        self.targetName = target?["name"] as? String
        self.cursor = (json["cursor"] as? [String: Any]).flatMap { StageCursorPoint(json: $0) }
        self.blockedHosts = (json["blockedHosts"] as? [[String: Any]] ?? [])
            .compactMap { StageBlockedHost(json: $0) }
    }

    // The host shown in the Stage's address bar (the bare domain), from the full url.
    var host: String {
        guard let comps = URLComponents(string: url), let host = comps.host else {
            return url.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
        }
        return host
    }

    var blockedRequestCount: Int { blockedHosts.reduce(0) { $0 + $1.count } }
}

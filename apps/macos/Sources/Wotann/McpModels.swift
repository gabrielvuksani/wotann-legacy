import Foundation

struct McpServerInfo: Identifiable, Sendable, Equatable {
    let id: String
    let name: String
    let sourceLabel: String
    let path: String
    let transport: String
    let command: String?
    let url: String?
    let args: [String]
    let envKeys: [String]
    let disabled: Bool
    let riskLevel: String
    let riskReasons: [String]

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.name = json["name"] as? String ?? id
        self.sourceLabel = json["sourceLabel"] as? String ?? "Config"
        self.path = json["path"] as? String ?? ""
        self.transport = json["transport"] as? String ?? "unknown"
        self.command = (json["command"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.url = (json["url"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.args = json["args"] as? [String] ?? []
        self.envKeys = json["envKeys"] as? [String] ?? []
        self.disabled = json["disabled"] as? Bool ?? false
        self.riskLevel = json["riskLevel"] as? String ?? "medium"
        self.riskReasons = json["riskReasons"] as? [String] ?? []
    }

    var statusTitle: String {
        if disabled { return "Disabled" }
        switch transport {
        case "stdio": return "Local stdio"
        case "http", "sse": return "Remote HTTP"
        default: return transport.isEmpty ? "Unknown" : transport
        }
    }

    var targetTitle: String {
        if let command {
            let parts = ([command] + args).filter { !$0.isEmpty }
            return parts.isEmpty ? "No command" : parts.joined(separator: " ")
        }
        if let url { return url }
        return "No target"
    }

    var sourceTitle: String {
        guard !path.isEmpty else { return sourceLabel }
        return "\(sourceLabel): \(path)"
    }

    var envTitle: String {
        if envKeys.isEmpty { return "No env" }
        return "\(envKeys.count) env key\(envKeys.count == 1 ? "" : "s")"
    }

    var riskTitle: String {
        let label: String
        switch riskLevel {
        case "low": label = "Low risk"
        case "high": label = "High risk"
        default: label = "Medium risk"
        }
        let reasons = riskReasons.prefix(3).joined(separator: ", ")
        return reasons.isEmpty ? label : "\(label) · \(reasons)"
    }
}

struct McpToolInfo: Identifiable, Sendable, Equatable {
    var id: String { name }
    let name: String
    let description: String

    init?(json: [String: Any]) {
        guard let name = json["name"] as? String else { return nil }
        self.name = name
        self.description = json["description"] as? String ?? ""
    }
}

struct McpServerProbe: Sendable, Equatable {
    let serverName: String
    let serverInfo: String?
    let tools: [McpToolInfo]
    let truncated: Bool
    let boundary: String

    init?(json: [String: Any]) {
        guard let serverName = json["serverName"] as? String else { return nil }
        self.serverName = serverName
        self.serverInfo = (json["serverInfo"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.tools = (json["tools"] as? [[String: Any]] ?? []).compactMap { McpToolInfo(json: $0) }
        self.truncated = json["truncated"] as? Bool ?? false
        self.boundary = json["boundary"] as? String ?? "Listed tools once, then disconnected."
    }

    var summaryTitle: String {
        if tools.isEmpty { return "No tools advertised" }
        let names = tools.prefix(3).map(\.name).joined(separator: ", ")
        let suffix = tools.count > 3 || truncated ? " +" : ""
        return "\(tools.count) tool\(tools.count == 1 ? "" : "s"): \(names)\(suffix)"
    }
}

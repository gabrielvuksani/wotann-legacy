import SwiftUI

struct BrowserHistoryEntry: Identifiable, Sendable {
    let id: String
    let sessionId: String
    let title: String
    let at: String
    let toolName: String
    let kind: String
    let summary: String
    let ok: Bool?
    let url: String?
    let verified: Bool?
    let stepCount: Int
    let okStepCount: Int
    let rollbackAttempted: Bool
    let rollbackOk: Bool?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let summary = json["summary"] as? String else { return nil }
        self.id = id
        self.sessionId = json["sessionId"] as? String ?? ""
        self.title = json["title"] as? String ?? ""
        self.at = json["at"] as? String ?? ""
        self.toolName = json["toolName"] as? String ?? ""
        self.kind = json["kind"] as? String ?? "read"
        self.summary = summary
        self.ok = json["ok"] as? Bool
        self.url = json["url"] as? String
        self.verified = json["verified"] as? Bool
        self.stepCount = json["stepCount"] as? Int ?? 0
        self.okStepCount = json["okStepCount"] as? Int ?? 0
        self.rollbackAttempted = json["rollbackAttempted"] as? Bool ?? false
        self.rollbackOk = json["rollbackOk"] as? Bool
    }

    var status: String {
        if toolName == "browse_execute", stepCount > 0 {
            let prefix = verified == true ? "Verified" : "Checked"
            return "\(prefix) \(okStepCount)/\(stepCount)"
        }
        if ok == true { return "OK" }
        if ok == false { return "Failed" }
        return kind == "action" ? "Action" : "Read"
    }

    var statusColor: Color {
        if ok == false { return Theme.danger }
        if verified == true || ok == true { return Theme.ok }
        return Theme.ink3
    }

    var route: String {
        guard let url, !url.isEmpty else { return toolName }
        return browserHistoryHostPath(url)
    }
}

struct BrowserHistoryRow: View {
    let entry: BrowserHistoryEntry
    let showDivider: Bool
    let onOpen: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: entry.kind == "action" ? "safari.fill" : "safari")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(entry.statusColor)
                    .frame(width: 18)
                VStack(alignment: .leading, spacing: 3) {
                    Text(entry.summary)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.ink)
                        .lineLimit(2)
                    Text(entry.route)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(2)
                    if !entry.title.isEmpty {
                        Text(entry.title)
                            .font(.caption)
                            .foregroundStyle(Theme.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 10)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(entry.status)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(entry.statusColor)
                    Text(shortRelative(entry.at))
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                    if entry.rollbackAttempted {
                        Text(entry.rollbackOk == true ? "Rolled back" : "Rollback failed")
                            .font(.caption2)
                            .foregroundStyle(entry.rollbackOk == true ? Theme.ink3 : Theme.danger)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(hover ? Theme.ink.opacity(0.035) : Color.clear)
            .overlay(alignment: .bottom) {
                if showDivider {
                    Rectangle().fill(Theme.hair).frame(height: 0.5).padding(.horizontal, 16)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.14)) { hover = isOn }
        }
    }
}

private func browserHistoryHostPath(_ raw: String) -> String {
    var text = raw
    for prefix in ["https://", "http://"] where text.hasPrefix(prefix) { text = String(text.dropFirst(prefix.count)) }
    if text.hasSuffix("/") { text = String(text.dropLast()) }
    return text
}

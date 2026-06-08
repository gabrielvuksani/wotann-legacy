import SwiftUI

struct BrowserHistoryItem: Identifiable {
    let id: String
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
        if ok == false { return Ink.clayInk }
        if verified == true || ok == true { return Ink.ok }
        return Ink.ink3
    }

    var route: String {
        guard let url, !url.isEmpty else { return toolName }
        return browserHistoryHostPath(url)
    }
}

struct BrowserHistoryCard: View {
    let item: BrowserHistoryItem

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            ClayGlyph(symbol: item.kind == "action" ? "safari.fill" : "safari")
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.status)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(item.statusColor)
                    Text(shortRelative(item.at))
                        .font(.system(size: 10.5))
                        .foregroundStyle(Ink.ink3)
                }
                Text(item.summary)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .lineLimit(3)
                Text(item.route)
                    .font(.monoUI(10.5))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(2)
                if item.rollbackAttempted {
                    Text(item.rollbackOk == true ? "Rolled back" : "Rollback failed")
                        .font(.system(size: 10.5))
                        .foregroundStyle(item.rollbackOk == true ? Ink.ink3 : Ink.clayInk)
                }
                if !item.title.isEmpty {
                    Text(item.title)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private func browserHistoryHostPath(_ raw: String) -> String {
    var text = raw
    for prefix in ["https://", "http://"] where text.hasPrefix(prefix) { text = String(text.dropFirst(prefix.count)) }
    if text.hasSuffix("/") { text = String(text.dropLast()) }
    return text
}

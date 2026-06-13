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
    let receipt: BrowserPlanReceipt?
    let screenshot: BrowserScreenshotReceipt?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let summary = json["summary"] as? String else { return nil }
        let receiptJSON = json["receipt"] as? [String: Any]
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
        self.receipt = receiptJSON.flatMap(browserPlanReceipt)
        self.screenshot = receiptJSON.flatMap(BrowserScreenshotReceipt.init)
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

struct BrowserScreenshotReview: Identifiable {
    let current: BrowserHistoryEntry
    let previous: BrowserHistoryEntry?

    var id: String { current.id }
}

struct BrowserHistoryRow: View {
    let entry: BrowserHistoryEntry
    let showDivider: Bool
    let onOpen: () -> Void
    let onReviewScreenshot: (() -> Void)?
    @State private var hover = false

    private var primaryAction: () -> Void {
        if entry.screenshot != nil, let onReviewScreenshot { return onReviewScreenshot }
        return onOpen
    }

    var body: some View {
        Button(action: primaryAction) {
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
                    if let receipt = entry.receipt {
                        BrowserHistoryReceiptPreview(receipt: receipt)
                            .padding(.top, 3)
                    }
                    if let screenshot = entry.screenshot {
                        BrowserScreenshotReceiptPreview(receipt: screenshot)
                            .padding(.top, 3)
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
                    if entry.screenshot != nil, onReviewScreenshot != nil {
                        Label("Review", systemImage: "rectangle.on.rectangle")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(Theme.working)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 4)
                            .background(Theme.working.opacity(0.10), in: Capsule())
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

struct BrowserScreenshotReceipt: Hashable, Sendable {
    let url: String?
    let title: String?
    let pageState: String?
    let width: Int
    let height: Int
    let cropped: Bool
    let scale: Int
    let imageStored: Bool
    let previewImageUrl: String?
    let previewWidth: Int?
    let previewHeight: Int?
    let previewBytes: Int?

    init?(json: [String: Any]) {
        guard json["kind"] as? String == "browser_screenshot" else { return nil }
        guard let width = Self.int(json["width"]), let height = Self.int(json["height"]) else { return nil }
        self.url = json["url"] as? String
        self.title = json["title"] as? String
        self.pageState = json["pageState"] as? String
        self.width = width
        self.height = height
        self.cropped = json["cropped"] as? Bool ?? false
        self.scale = Self.int(json["scale"]) ?? 1
        self.imageStored = json["imageStored"] as? Bool ?? false
        self.previewImageUrl = json["previewImageUrl"] as? String
        self.previewWidth = Self.int(json["previewWidth"])
        self.previewHeight = Self.int(json["previewHeight"])
        self.previewBytes = Self.int(json["previewBytes"])
    }

    var sizeLabel: String { "\(width)x\(height)" }
    var previewSizeLabel: String? {
        guard let previewWidth, let previewHeight else { return nil }
        return "\(previewWidth)x\(previewHeight)"
    }
    var captureLabel: String { cropped ? "Region x\(scale)" : "Viewport x\(scale)" }
    var stateLabel: String? {
        guard let pageState, !pageState.isEmpty else { return nil }
        let suffix = pageState.count > 12 ? String(pageState.suffix(12)) : pageState
        return "state \(suffix)"
    }

    private static func int(_ value: Any?) -> Int? {
        if let value = value as? Int { return value }
        if let value = value as? Double { return Int(value.rounded()) }
        if let value = value as? NSNumber { return value.intValue }
        return nil
    }
}

func browserHistoryHostPath(_ raw: String) -> String {
    var text = raw
    for prefix in ["https://", "http://"] where text.hasPrefix(prefix) { text = String(text.dropFirst(prefix.count)) }
    if text.hasSuffix("/") { text = String(text.dropLast()) }
    return text
}

func browserHistoryHostKey(_ raw: String?) -> String {
    guard let raw, !raw.isEmpty else { return "" }
    if let url = URL(string: raw), let host = url.host { return host.lowercased() }
    return browserHistoryHostPath(raw).split(separator: "/").first.map { String($0).lowercased() } ?? ""
}

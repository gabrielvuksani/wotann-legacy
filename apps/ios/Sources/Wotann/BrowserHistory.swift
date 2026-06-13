import SwiftUI

struct BrowserHistoryItem: Identifiable {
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
        if ok == false { return Ink.clayInk }
        if verified == true || ok == true { return Ink.ok }
        return Ink.ink3
    }

    var route: String {
        guard let url, !url.isEmpty else { return toolName }
        return browserHistoryHostPath(url)
    }
}

struct BrowserScreenshotReview: Identifiable {
    let current: BrowserHistoryItem
    let previous: BrowserHistoryItem?

    var id: String { current.id }
}

struct BrowserHistoryCard: View {
    let item: BrowserHistoryItem
    let onReviewScreenshot: (() -> Void)?

    init(item: BrowserHistoryItem, onReviewScreenshot: (() -> Void)? = nil) {
        self.item = item
        self.onReviewScreenshot = onReviewScreenshot
    }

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
                if let receipt = item.receipt {
                    BrowserHistoryReceiptPreview(receipt: receipt)
                        .padding(.top, 3)
                }
                if let screenshot = item.screenshot {
                    BrowserScreenshotReceiptPreview(receipt: screenshot)
                        .padding(.top, 3)
                    if let onReviewScreenshot {
                        Button(action: onReviewScreenshot) {
                            Label("Review screenshot", systemImage: "rectangle.on.rectangle")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(Ink.warm)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 6)
                                .background(Ink.warm.opacity(0.10), in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 1)
                    }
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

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

private struct BrowserScreenshotReceiptPreview: View {
    let receipt: BrowserScreenshotReceipt

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let image = browserHistoryPreviewImage(receipt.previewImageUrl) {
                Image(nsImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .frame(maxWidth: 220, maxHeight: 124)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            HStack(spacing: 6) {
                BrowserHistoryReceiptChip(symbol: "camera.viewfinder", text: receipt.captureLabel, color: Theme.working)
                BrowserHistoryReceiptChip(symbol: "rectangle.dashed", text: receipt.previewSizeLabel ?? receipt.sizeLabel, color: Theme.ink2)
                BrowserHistoryReceiptChip(
                    symbol: receipt.imageStored ? "photo" : "eye.slash",
                    text: receipt.imageStored ? "Preview saved" : "Preview not saved",
                    color: receipt.imageStored ? Theme.ok : Theme.ink3
                )
            }
            if let state = receipt.stateLabel {
                Text(state)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(1)
            }
            if let title = receipt.title, !title.isEmpty {
                Text(browserHistoryClip(title))
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(1)
            }
        }
        .padding(9)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private func browserHistoryPreviewImage(_ dataURL: String?) -> NSImage? {
    guard let dataURL, let marker = dataURL.range(of: "base64,") else { return nil }
    let encoded = String(dataURL[marker.upperBound...])
    guard let data = Data(base64Encoded: encoded) else { return nil }
    return NSImage(data: data)
}

private struct BrowserHistoryReceiptPreview: View {
    let receipt: BrowserPlanReceipt

    private var failedStep: BrowserPlanStepReceipt? {
        receipt.steps.first { !$0.ok }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                BrowserHistoryReceiptChip(
                    symbol: receipt.verified ? "checkmark.seal.fill" : "doc.text.magnifyingglass",
                    text: receipt.verified ? "Verified" : "Checked",
                    color: receipt.verified ? Theme.ok : Theme.working
                )
                BrowserHistoryReceiptChip(
                    symbol: "list.bullet",
                    text: "\(receipt.okCount)/\(receipt.steps.count)",
                    color: failedStep == nil ? Theme.ok : Theme.danger
                )
                if let rollback = receipt.rollback, rollback.attempted {
                    BrowserHistoryReceiptChip(
                        symbol: rollback.ok ? "arrow.uturn.backward.circle" : "exclamationmark.triangle",
                        text: rollback.ok ? "Rollback" : "Rollback failed",
                        color: rollback.ok ? Theme.ink2 : Theme.danger
                    )
                }
                if !receipt.checks.isEmpty {
                    BrowserHistoryReceiptChip(
                        symbol: "checklist",
                        text: "\(receipt.checks.count) checks",
                        color: Theme.ok
                    )
                }
            }
            if let route = receipt.routeSummary {
                Text(route)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(2)
            }
            if let state = browserHistoryStateTransition(receipt) {
                Text(state)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(1)
            }
            BrowserHistoryStepPreview(steps: receipt.steps)
            if let failedStep {
                Text("Step \(failedStep.displayIndex): \(browserHistoryClip(failedStep.error ?? failedStep.title))")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Theme.danger)
                    .lineLimit(2)
            }
        }
        .padding(9)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct BrowserHistoryStepPreview: View {
    let steps: [BrowserPlanStepReceipt]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(steps.prefix(3))) { step in
                HStack(spacing: 6) {
                    Text("\(step.displayIndex)")
                        .font(.system(size: 9, weight: .bold, design: .monospaced))
                        .foregroundStyle(step.ok ? Theme.ok : Theme.danger)
                        .frame(width: 15, height: 15)
                        .background(step.ok ? Theme.ok.opacity(0.10) : Theme.danger.opacity(0.10), in: Circle())
                    Text(step.title)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(step.ok ? Theme.ink2 : Theme.danger)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Text(step.ok ? "OK" : "Failed")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(step.ok ? Theme.ok : Theme.danger)
                }
            }
            if steps.count > 3 {
                Text("+ \(steps.count - 3) more")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(Theme.ink3)
                    .padding(.leading, 21)
            }
        }
    }
}

private struct BrowserHistoryReceiptChip: View {
    let symbol: String
    let text: String
    let color: Color

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: symbol)
                .font(.system(size: 9.5, weight: .semibold))
            Text(text)
                .font(.system(size: 10.5, weight: .semibold))
        }
        .foregroundStyle(color)
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .background(color.opacity(0.10), in: Capsule())
    }
}

private func browserHistoryHostPath(_ raw: String) -> String {
    var text = raw
    for prefix in ["https://", "http://"] where text.hasPrefix(prefix) { text = String(text.dropFirst(prefix.count)) }
    if text.hasSuffix("/") { text = String(text.dropLast()) }
    return text
}

private func browserHistoryStateTransition(_ receipt: BrowserPlanReceipt) -> String? {
    let start = receipt.startPageState ?? receipt.steps.first?.beforePageState
    let final = receipt.pageState ?? receipt.steps.last?.afterPageState
    guard let final else { return nil }
    let finalLabel = browserHistoryShortState(final)
    guard let start else { return "state \(finalLabel)" }
    let startLabel = browserHistoryShortState(start)
    return startLabel == finalLabel ? "state \(finalLabel)" : "state \(startLabel) -> \(finalLabel)"
}

private func browserHistoryShortState(_ raw: String) -> String {
    let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.count <= 12 { return clean }
    return String(clean.suffix(12))
}

private func browserHistoryClip(_ raw: String) -> String {
    let line = String(raw.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? Substring(raw))
        .trimmingCharacters(in: .whitespacesAndNewlines)
    return line.count > 78 ? String(line.prefix(78)) + "\u{2026}" : line
}

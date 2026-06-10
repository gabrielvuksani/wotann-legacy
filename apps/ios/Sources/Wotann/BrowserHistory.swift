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

struct BrowserScreenshotReviewSheet: View {
    let review: BrowserScreenshotReview
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    header
                    comparison
                    visualDiff
                    metadata
                }
                .padding(.horizontal, 18)
                .padding(.top, 10)
                .padding(.bottom, 30)
            }
            .background(Ink.paper)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 9) {
                Image(systemName: "rectangle.on.rectangle")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Ink.warm)
                    .frame(width: 30, height: 30)
                    .background(Ink.warm.opacity(0.12), in: Circle())
                Text("Screenshot Review")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(Ink.ink)
            }
            Text(review.current.route)
                .font(.monoUI(11))
                .foregroundStyle(Ink.ink2)
                .fixedSize(horizontal: false, vertical: true)
            Text(shortRelative(review.current.at))
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
        }
    }

    @ViewBuilder private var comparison: some View {
        if let current = review.current.screenshot {
            VStack(alignment: .leading, spacing: 10) {
                Text(review.previous?.screenshot == nil ? "Current preview" : "Before / current")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                VStack(spacing: 10) {
                    if let previous = review.previous, let receipt = previous.screenshot {
                        BrowserScreenshotReviewPanel(label: "Previous", item: previous, receipt: receipt)
                    } else {
                        BrowserScreenshotMissingPanel()
                    }
                    BrowserScreenshotReviewPanel(label: "Current", item: review.current, receipt: current)
                }
            }
        }
    }

    @ViewBuilder private var visualDiff: some View {
        BrowserScreenshotVisualDiffCard(review: review)
    }

    private var metadata: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("Browser state")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Ink.ink3)
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    BrowserHistoryReceiptChip(symbol: "camera.viewfinder", text: review.current.screenshot?.captureLabel ?? "Screenshot", color: Ink.warm)
                    BrowserHistoryReceiptChip(symbol: "rectangle.dashed", text: review.current.screenshot?.previewSizeLabel ?? review.current.screenshot?.sizeLabel ?? "Preview", color: Ink.ink2)
                }
                if let transition = browserScreenshotStateTransition(review) {
                    BrowserHistoryReceiptChip(symbol: "arrow.left.and.right", text: transition, color: Ink.ink3)
                }
            }
            if let title = review.current.screenshot?.title, !title.isEmpty {
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let previous = review.previous {
                Text("\(browserHistoryHostPath(previous.url ?? "")) -> \(browserHistoryHostPath(review.current.url ?? ""))")
                    .font(.monoUI(10.5))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct BrowserScreenshotReviewPanel: View {
    let label: String
    let item: BrowserHistoryItem
    let receipt: BrowserScreenshotReceipt

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(label)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                Spacer(minLength: 8)
                Text(shortRelative(item.at))
                    .font(.system(size: 10.5))
                    .foregroundStyle(Ink.ink3)
            }
            if let image = browserHistoryPreviewImage(receipt.previewImageUrl) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, minHeight: 170, maxHeight: 260)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
            } else {
                BrowserScreenshotMissingPanel()
            }
            Text(item.route)
                .font(.monoUI(10.5))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
            if let state = receipt.stateLabel {
                Text(state)
                    .font(.monoUI(10))
                    .foregroundStyle(Ink.ink3)
            }
        }
        .padding(10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct BrowserScreenshotMissingPanel: View {
    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: "photo.on.rectangle.angled")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(Ink.ink3)
            Text("No earlier preview")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.ink2)
        }
        .frame(maxWidth: .infinity, minHeight: 160)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct BrowserScreenshotVisualDiffCard: View {
    let review: BrowserScreenshotReview
    // Computed once per review, not per body pass - the diff decodes two images and samples pixels.
    @State private var diff: BrowserScreenshotVisualDiff?

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("Visual diff")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Ink.ink3)
            if let diff {
                HStack(spacing: 6) {
                    BrowserHistoryReceiptChip(symbol: diff.symbol, text: diff.label, color: diff.color)
                    BrowserHistoryReceiptChip(symbol: "square.grid.3x3", text: "\(diff.changedPercent)% changed", color: diff.color)
                }
                HStack(spacing: 6) {
                    BrowserHistoryReceiptChip(symbol: "waveform.path.ecg", text: "delta \(diff.averageDelta)", color: Ink.ink2)
                    BrowserHistoryReceiptChip(
                        symbol: routesChanged ? "arrow.triangle.branch" : "link",
                        text: routesChanged ? "Route changed" : "Same route",
                        color: routesChanged ? Ink.warm : Ink.ink3
                    )
                }
                HStack(spacing: 6) {
                    BrowserHistoryReceiptChip(
                        symbol: statesChanged ? "rectangle.2.swap" : "rectangle.stack",
                        text: statesChanged ? "State changed" : "Same state",
                        color: statesChanged ? Ink.warm : Ink.ink3
                    )
                    BrowserHistoryReceiptChip(
                        symbol: capturesChanged ? "crop" : "camera.viewfinder",
                        text: capturesChanged ? "Capture changed" : "Same capture",
                        color: capturesChanged ? Ink.warm : Ink.ink3
                    )
                }
            } else {
                Text("A prior preview is needed before Wotann can compare the page visually.")
                    .font(.system(size: 12))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        .task(id: review.id + (review.previous?.id ?? "")) {
            diff = browserScreenshotVisualDiff(previous: review.previous?.screenshot, current: review.current.screenshot)
        }
    }

    private var routesChanged: Bool {
        guard let previous = review.previous else { return false }
        return browserHistoryHostPath(previous.url ?? "") != browserHistoryHostPath(review.current.url ?? "")
    }

    private var statesChanged: Bool {
        review.previous?.screenshot?.pageState != nil &&
        review.current.screenshot?.pageState != nil &&
        review.previous?.screenshot?.pageState != review.current.screenshot?.pageState
    }

    private var capturesChanged: Bool {
        guard let previous = review.previous?.screenshot, let current = review.current.screenshot else { return false }
        return previous.cropped != current.cropped || previous.scale != current.scale || previous.previewSizeLabel != current.previewSizeLabel
    }
}

private struct BrowserScreenshotVisualDiff {
    let changedPercent: Int
    let averageDelta: Int

    var label: String {
        if changedPercent < 8 { return "Minor change" }
        if changedPercent < 35 { return "Moderate change" }
        return "Large change"
    }

    var symbol: String {
        if changedPercent < 8 { return "circle.dashed" }
        if changedPercent < 35 { return "circle.lefthalf.filled" }
        return "circle.fill"
    }

    var color: Color {
        if changedPercent < 8 { return Ink.ink3 }
        if changedPercent < 35 { return Ink.warm }
        return Ink.clayInk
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
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(maxWidth: .infinity, minHeight: 92, maxHeight: 126)
                    .clipShape(RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(Ink.hair, lineWidth: 0.5))
            }
            HStack(spacing: 6) {
                BrowserHistoryReceiptChip(symbol: "camera.viewfinder", text: receipt.captureLabel, color: Ink.warm)
                BrowserHistoryReceiptChip(symbol: "rectangle.dashed", text: receipt.previewSizeLabel ?? receipt.sizeLabel, color: Ink.ink2)
                BrowserHistoryReceiptChip(
                    symbol: receipt.imageStored ? "photo" : "eye.slash",
                    text: receipt.imageStored ? "Preview saved" : "Preview not saved",
                    color: receipt.imageStored ? Ink.ok : Ink.ink3
                )
            }
            if let state = receipt.stateLabel {
                Text(state)
                    .font(.monoUI(10))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(1)
            }
            if let title = receipt.title, !title.isEmpty {
                Text(browserHistoryClip(title))
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(1)
            }
        }
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private func browserHistoryPreviewImage(_ dataURL: String?) -> UIImage? {
    guard let dataURL, let marker = dataURL.range(of: "base64,") else { return nil }
    let encoded = String(dataURL[marker.upperBound...])
    guard let data = Data(base64Encoded: encoded) else { return nil }
    return UIImage(data: data)
}

private func browserScreenshotVisualDiff(
    previous: BrowserScreenshotReceipt?,
    current: BrowserScreenshotReceipt?,
) -> BrowserScreenshotVisualDiff? {
    guard
        let previousImage = browserHistoryPreviewCGImage(previous?.previewImageUrl),
        let currentImage = browserHistoryPreviewCGImage(current?.previewImageUrl),
        let previousPixels = browserScreenshotSamplePixels(previousImage),
        let currentPixels = browserScreenshotSamplePixels(currentImage),
        previousPixels.count == currentPixels.count
    else { return nil }

    var changed = 0
    var totalDelta = 0
    let pixelCount = previousPixels.count / 4
    guard pixelCount > 0 else { return nil }
    for offset in stride(from: 0, to: previousPixels.count, by: 4) {
        let delta = (
            abs(Int(previousPixels[offset]) - Int(currentPixels[offset])) +
            abs(Int(previousPixels[offset + 1]) - Int(currentPixels[offset + 1])) +
            abs(Int(previousPixels[offset + 2]) - Int(currentPixels[offset + 2]))
        ) / 3
        totalDelta += delta
        if delta > 28 { changed += 1 }
    }
    return BrowserScreenshotVisualDiff(
        changedPercent: Int((Double(changed) / Double(pixelCount) * 100).rounded()),
        averageDelta: Int((Double(totalDelta) / Double(pixelCount)).rounded()),
    )
}

private func browserHistoryPreviewCGImage(_ dataURL: String?) -> CGImage? {
    browserHistoryPreviewImage(dataURL)?.cgImage
}

private func browserScreenshotSamplePixels(_ image: CGImage) -> [UInt8]? {
    let side = 24
    let bytesPerRow = side * 4
    var data = [UInt8](repeating: 0, count: side * side * 4)
    let rendered = data.withUnsafeMutableBytes { buffer -> Bool in
        guard let context = CGContext(
            data: buffer.baseAddress,
            width: side,
            height: side,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return false }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        return true
    }
    return rendered ? data : nil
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
                    color: receipt.verified ? Ink.ok : Ink.warm
                )
                BrowserHistoryReceiptChip(
                    symbol: "list.bullet",
                    text: "\(receipt.okCount)/\(receipt.steps.count)",
                    color: failedStep == nil ? Ink.ok : Ink.clayInk
                )
                if let rollback = receipt.rollback, rollback.attempted {
                    BrowserHistoryReceiptChip(
                        symbol: rollback.ok ? "arrow.uturn.backward.circle" : "exclamationmark.triangle",
                        text: rollback.ok ? "Rollback" : "Rollback failed",
                        color: rollback.ok ? Ink.ink2 : Ink.clayInk
                    )
                }
                if !receipt.checks.isEmpty {
                    BrowserHistoryReceiptChip(
                        symbol: "checklist",
                        text: "\(receipt.checks.count) checks",
                        color: Ink.ok
                    )
                }
            }
            if let route = receipt.routeSummary {
                Text(route)
                    .font(.monoUI(10.5))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(2)
            }
            if let state = browserHistoryStateTransition(receipt) {
                Text(state)
                    .font(.monoUI(10))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(1)
            }
            BrowserHistoryStepPreview(steps: receipt.steps)
            if let failedStep {
                Text("Step \(failedStep.displayIndex): \(browserHistoryClip(failedStep.error ?? failedStep.title))")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Ink.clayInk)
                    .lineLimit(2)
            }
        }
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.hair, lineWidth: 0.5))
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
                        .foregroundStyle(step.ok ? Ink.ok : Ink.clayInk)
                        .frame(width: 15, height: 15)
                        .background(step.ok ? Ink.ok.opacity(0.10) : Ink.clayTint, in: Circle())
                    Text(step.title)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(step.ok ? Ink.ink2 : Ink.clayInk)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Text(step.ok ? "OK" : "Failed")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(step.ok ? Ink.ok : Ink.clayInk)
                }
            }
            if steps.count > 3 {
                Text("+ \(steps.count - 3) more")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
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

private func browserScreenshotStateTransition(_ review: BrowserScreenshotReview) -> String? {
    let previous = review.previous?.screenshot?.stateLabel?.replacingOccurrences(of: "state ", with: "")
    let current = review.current.screenshot?.stateLabel?.replacingOccurrences(of: "state ", with: "")
    guard let current else { return nil }
    guard let previous, previous != current else { return "state \(current)" }
    return "\(previous) -> \(current)"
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

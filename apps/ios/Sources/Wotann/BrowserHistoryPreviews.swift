import SwiftUI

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

struct BrowserScreenshotReceiptPreview: View {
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

struct BrowserHistoryReceiptPreview: View {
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

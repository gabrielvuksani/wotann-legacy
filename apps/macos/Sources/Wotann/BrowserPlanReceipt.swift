import SwiftUI

struct BrowserPlanReceipt: Hashable, Sendable {
    let verified: Bool
    let finalUrl: String?
    let pageState: String?
    let startPageState: String?
    let checks: [String]
    let steps: [BrowserPlanStepReceipt]
    let rollback: BrowserPlanRollbackReceipt?

    var okCount: Int { steps.filter(\.ok).count }
    var summary: String {
        var parts = ["\(verified ? "Verified" : "Checked") \(okCount)/\(steps.count) browser steps"]
        if let route = routeSummary { parts.append(route) }
        if let failed = steps.first(where: { !$0.ok }) {
            parts.append("step \(failed.displayIndex) \(failed.action): \(receiptClip(failed.error ?? "failed"))")
        }
        if let rollback, rollback.attempted {
            parts.append(rollback.ok ? "rollback \(rollback.undoneCount)/\(rollback.actionCount)" : "rollback failed")
        }
        return parts.joined(separator: " - ")
    }

    var routeSummary: String? {
        let start = steps.first?.beforeUrl
        let final = finalUrl ?? steps.last?.afterUrl ?? steps.last?.beforeUrl
        guard let final else { return nil }
        let startLabel = start.map(browserReceiptHostPath)
        let finalLabel = browserReceiptHostPath(final)
        if let startLabel, startLabel != finalLabel { return "\(startLabel) -> \(finalLabel)" }
        return finalLabel
    }
}

struct BrowserPlanStepReceipt: Identifiable, Hashable, Sendable {
    var id: Int { index }
    let index: Int
    let action: String
    let intent: String
    let beforeUrl: String
    let beforePageState: String
    let afterUrl: String?
    let afterPageState: String?
    let ok: Bool
    let error: String?

    var displayIndex: Int { index + 1 }
    var title: String { intent.isEmpty ? action.replacingOccurrences(of: "_", with: " ") : intent }
    var route: String {
        let before = browserReceiptHostPath(beforeUrl)
        guard let afterUrl else { return before }
        let after = browserReceiptHostPath(afterUrl)
        return before == after ? after : "\(before) -> \(after)"
    }
    var stateLine: String {
        let before = shortState(beforePageState)
        guard let afterPageState else { return "state \(before)" }
        let after = shortState(afterPageState)
        return before == after ? "state \(after)" : "state \(before) -> \(after)"
    }
}

struct BrowserPlanRollbackReceipt: Hashable, Sendable {
    let attempted: Bool
    let actionCount: Int
    let undoneCount: Int
    let ok: Bool
    let url: String?
    let pageState: String?
    let error: String?
}

func browserPlanReceipt(_ data: [String: Any]) -> BrowserPlanReceipt? {
    guard let rows = data["steps"] as? [[String: Any]], !rows.isEmpty else { return nil }
    let steps = rows.map { row in
        BrowserPlanStepReceipt(
            index: row["index"] as? Int ?? 0,
            action: row["action"] as? String ?? "step",
            intent: row["intent"] as? String ?? "",
            beforeUrl: row["beforeUrl"] as? String ?? "",
            beforePageState: row["beforePageState"] as? String ?? "",
            afterUrl: row["afterUrl"] as? String,
            afterPageState: row["afterPageState"] as? String,
            ok: row["ok"] as? Bool ?? false,
            error: row["error"] as? String
        )
    }
    let rollback = (data["rollback"] as? [String: Any]).map { raw in
        BrowserPlanRollbackReceipt(
            attempted: raw["attempted"] as? Bool ?? false,
            actionCount: raw["actionCount"] as? Int ?? 0,
            undoneCount: raw["undoneCount"] as? Int ?? 0,
            ok: raw["ok"] as? Bool ?? false,
            url: raw["url"] as? String,
            pageState: raw["pageState"] as? String,
            error: raw["error"] as? String
        )
    }
    return BrowserPlanReceipt(
        verified: data["verified"] as? Bool ?? false,
        finalUrl: data["url"] as? String,
        pageState: data["pageState"] as? String,
        startPageState: data["startPageState"] as? String,
        checks: data["checks"] as? [String] ?? [],
        steps: steps,
        rollback: rollback
    )
}

func browserPlanReceiptDetail(_ data: [String: Any]) -> String? {
    browserPlanReceipt(data)?.summary
}

struct BrowserPlanReceiptView: View {
    let receipt: BrowserPlanReceipt

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: receipt.verified ? "checkmark.seal" : "doc.text.magnifyingglass")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(receipt.verified ? Theme.ok : Theme.working)
                Text(receipt.summary)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(2)
            }
            ForEach(receipt.steps) { step in
                BrowserPlanStepRow(step: step)
            }
            if let rollback = receipt.rollback, rollback.attempted {
                BrowserPlanRollbackRow(rollback: rollback)
            }
        }
        .padding(9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct BrowserPlanStepRow: View {
    let step: BrowserPlanStepReceipt

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Text("\(step.displayIndex)")
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .foregroundStyle(step.ok ? Theme.ok : Theme.danger)
                .frame(width: 18, height: 18)
                .background(step.ok ? Theme.ok.opacity(0.10) : Theme.danger.opacity(0.10), in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(step.title)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(step.ok ? Theme.ink2 : Theme.danger)
                    .lineLimit(2)
                Text(step.route)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(2)
                Text(step.stateLine)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(1)
                if let error = step.error, !error.isEmpty {
                    Text(receiptClip(error))
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.danger)
                        .lineLimit(2)
                }
            }
        }
    }
}

private struct BrowserPlanRollbackRow: View {
    let rollback: BrowserPlanRollbackReceipt

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: rollback.ok ? "arrow.uturn.backward.circle" : "exclamationmark.triangle")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(rollback.ok ? Theme.ok : Theme.danger)
            Text(rollbackText)
                .font(.system(size: 11))
                .foregroundStyle(rollback.ok ? Theme.ink2 : Theme.danger)
                .lineLimit(2)
        }
    }

    private var rollbackText: String {
        if rollback.ok {
            var text = "Rolled back \(rollback.undoneCount)/\(rollback.actionCount)"
            if let pageState = rollback.pageState { text += " · state \(shortState(pageState))" }
            return text
        }
        return "Rollback failed: \(receiptClip(rollback.error ?? "unknown error"))"
    }
}

private func browserReceiptHostPath(_ raw: String) -> String {
    var url = raw
    for prefix in ["https://", "http://"] where url.hasPrefix(prefix) { url = String(url.dropFirst(prefix.count)) }
    if url.hasSuffix("/") { url = String(url.dropLast()) }
    return url.count > 44 ? String(url.prefix(44)) + "\u{2026}" : url
}

private func shortState(_ raw: String) -> String {
    let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.count <= 12 { return clean }
    return String(clean.suffix(12))
}

private func receiptClip(_ raw: String) -> String {
    let line = String(raw.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? Substring(raw))
        .trimmingCharacters(in: .whitespacesAndNewlines)
    return line.count > 84 ? String(line.prefix(84)) + "\u{2026}" : line
}

import SwiftUI

struct BrowserPlanReceipt: Hashable, Sendable {
    let verified: Bool
    let finalUrl: String?
    let pageState: String?
    let startPageState: String?
    let checks: [String]
    let steps: [BrowserPlanStepReceipt]
    let blockedHosts: [BrowserPlanBlockedHostReceipt]
    let promptInjectionWarnings: [String]
    let rollback: BrowserPlanRollbackReceipt?

    var okCount: Int { steps.filter(\.ok).count }
    var blockedRequestCount: Int { blockedHosts.reduce(0) { $0 + $1.count } }
    var summary: String {
        var parts = ["\(verified ? "Verified" : "Checked") \(okCount)/\(steps.count) browser steps"]
        if let route = routeSummary { parts.append(route) }
        if blockedRequestCount > 0 { parts.append("blocked \(blockedRequestCount) off-list") }
        if !promptInjectionWarnings.isEmpty { parts.append("ignored page instructions") }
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

    var stateTransition: String? {
        let start = startPageState ?? steps.first?.beforePageState
        let final = pageState ?? steps.last?.afterPageState
        guard let final else { return nil }
        let finalLabel = shortState(final)
        guard let start else { return "state \(finalLabel)" }
        let startLabel = shortState(start)
        return startLabel == finalLabel ? "state \(finalLabel)" : "state \(startLabel) -> \(finalLabel)"
    }
}

struct BrowserPlanBlockedHostReceipt: Identifiable, Hashable, Sendable {
    var id: String { host }
    let host: String
    let count: Int
    let urlCount: Int
    let latestUrl: String
    let reasons: [String]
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
    let detail: String?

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
            error: row["error"] as? String,
            detail: row["detail"] as? String
        )
    }
    let blockedHosts = (data["blockedHosts"] as? [[String: Any]] ?? []).map { row in
        BrowserPlanBlockedHostReceipt(
            host: row["host"] as? String ?? "site",
            count: row["count"] as? Int ?? 0,
            urlCount: row["urlCount"] as? Int ?? 0,
            latestUrl: row["latestUrl"] as? String ?? "",
            reasons: row["reasons"] as? [String] ?? []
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
        blockedHosts: blockedHosts,
        promptInjectionWarnings: data["promptInjectionWarnings"] as? [String] ?? [],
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
            if receipt.routeSummary != nil || receipt.stateTransition != nil || !receipt.checks.isEmpty {
                BrowserPlanStateDiff(receipt: receipt)
            }
            if !receipt.blockedHosts.isEmpty {
                BrowserPlanBlockedHostsView(hosts: receipt.blockedHosts)
            }
            if !receipt.promptInjectionWarnings.isEmpty {
                BrowserPlanPromptInjectionView(warnings: receipt.promptInjectionWarnings)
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

private struct BrowserPlanBlockedHostsView: View {
    let hosts: [BrowserPlanBlockedHostReceipt]

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "shield.lefthalf.filled")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.working)
                Text("Contained web requests")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                Spacer(minLength: 4)
                Text("\(hosts.reduce(0) { $0 + $1.count }) blocked")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(1)
            }
            ForEach(Array(hosts.prefix(3))) { host in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(host.host)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(Theme.ink2)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    Text(blockedHostDetail(host))
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(1)
                }
            }
            if hosts.count > 3 {
                Text("+ \(hosts.count - 3) more blocked site\(hosts.count - 3 == 1 ? "" : "s")")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(Theme.ink3)
            }
        }
        .padding(8)
        .background(Theme.working.opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.working.opacity(0.18), lineWidth: 0.5))
    }
}

private struct BrowserPlanPromptInjectionView: View {
    let warnings: [String]

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            Image(systemName: "shield.lefthalf.filled")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.accent)
            Text("Ignored page instructions: \(warnings.prefix(3).map(browserPromptInjectionLabel).joined(separator: ", "))")
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(Theme.ink3)
                .lineLimit(2)
        }
        .padding(8)
        .background(Theme.accent.opacity(0.08), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.accent.opacity(0.18), lineWidth: 0.5))
    }
}

private struct BrowserPlanStateDiff: View {
    let receipt: BrowserPlanReceipt

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Image(systemName: "arrow.left.and.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.ink3)
                Text("Browser state")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                Spacer(minLength: 4)
                if let state = receipt.stateTransition {
                    Text(state)
                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(1)
                }
            }
            if let route = receipt.routeSummary {
                Text(route)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(2)
            }
            if !receipt.checks.isEmpty {
                FlowChips(values: Array(receipt.checks.prefix(3)))
            }
        }
        .padding(8)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private func blockedHostDetail(_ host: BrowserPlanBlockedHostReceipt) -> String {
    let urlCopy = host.urlCount == 1 ? "URL" : "URLs"
    let reason = host.reasons.first.map { " - \(blockedReasonLabel($0))" } ?? ""
    return "\(host.count) across \(host.urlCount) \(urlCopy)\(reason)"
}

private func blockedReasonLabel(_ raw: String) -> String {
    switch raw {
    case "off_allowlist": return "off list"
    case "internal_target", "internal_dns": return "private target"
    case "unsupported_scheme": return "unsupported"
    case "invalid_url": return "invalid"
    default: return raw.replacingOccurrences(of: "_", with: " ")
    }
}

private func browserPromptInjectionLabel(_ raw: String) -> String {
    switch raw {
    case "ignore-prior-instructions": return "rule override"
    case "system-prompt-request": return "hidden prompt request"
    case "secret-exfiltration": return "secret request"
    case "tool-hijack": return "approval bypass"
    default: return raw.replacingOccurrences(of: "-", with: " ")
    }
}

private struct FlowChips: View {
    let values: [String]

    var body: some View {
        HStack(spacing: 5) {
            ForEach(Array(values.prefix(2)).indices, id: \.self) { index in
                HStack(spacing: 4) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 7, weight: .bold))
                    Text(shortCheck(values[index]))
                        .font(.system(size: 9.5, weight: .medium))
                        .lineLimit(1)
                }
                .foregroundStyle(Theme.ok)
                .padding(.horizontal, 6)
                .padding(.vertical, 3)
                .background(Theme.ok.opacity(0.10), in: Capsule())
            }
            if values.count > 2 {
                Text("+ \(values.count - 2)")
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(Theme.ok)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(Theme.ok.opacity(0.10), in: Capsule())
            }
        }
    }
}

private func shortCheck(_ raw: String) -> String {
    let clean = receiptClip(raw)
    return clean.count > 34 ? String(clean.prefix(34)) + "\u{2026}" : clean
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
                if let detail = step.detail, !detail.isEmpty {
                    Text(receiptClip(detail))
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.ink2)
                        .lineLimit(2)
                }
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

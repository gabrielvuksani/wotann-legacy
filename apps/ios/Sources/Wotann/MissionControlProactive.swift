import SwiftUI

struct ProactiveDesk: View {
    let briefing: AutonomyBriefing
    let journal: JournalRecord?
    let runGoal: (AutonomyBriefingGoal) -> Void
    let openRun: (AutonomyBriefingRun) -> Void

    static func shouldShow(briefing: AutonomyBriefing, journal: JournalRecord?) -> Bool {
        briefing.activeGoalCount > 0 ||
            briefing.hasWork ||
            !briefing.recentAppEvents.isEmpty ||
            journal != nil
    }

    private var shownDue: [AutonomyBriefingGoal] { Array(briefing.dueNow.prefix(2)) }
    private var shownReview: [AutonomyBriefingRun] { Array(briefing.recentReviewRuns.prefix(2)) }
    private var shownFailed: [AutonomyBriefingRun] { Array(briefing.recentFailedRuns.prefix(2)) }
    private var shownHeld: [AutonomyBriefingGoal] {
        let remaining = max(0, 4 - shownDue.count - shownReview.count - shownFailed.count)
        return Array(briefing.heldByAutopilotLimit.prefix(remaining))
    }
    private var shownWaiting: [AutonomyBriefingGoal] {
        let remaining = max(0, 4 - shownDue.count - shownReview.count - shownFailed.count - shownHeld.count)
        return Array(briefing.waitingOnEvents.prefix(remaining))
    }
    private var shownEvents: [AutonomyBriefingAppEvent] {
        let remaining = max(0, 4 - shownDue.count - shownReview.count - shownFailed.count - shownHeld.count - shownWaiting.count)
        return Array(briefing.recentAppEvents.prefix(remaining))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            metrics
            VStack(spacing: 0) {
                if briefing.hasWork {
                    ForEach(shownDue) { goal in
                        ProactiveGoalRow(symbol: goal.queueSymbol, label: goal.queueLabel, goal: goal, actionTitle: "Run") {
                            runGoal(goal)
                        }
                    }
                    ForEach(shownReview) { run in
                        ProactiveRunRow(run: run) { openRun(run) }
                    }
                    ForEach(shownFailed) { run in
                        ProactiveRunRow(run: run) { openRun(run) }
                    }
                    ForEach(shownHeld) { goal in
                        ProactiveGoalRow(symbol: "pause.circle.fill", label: "Daily cap", goal: goal, actionTitle: "Run") {
                            runGoal(goal)
                        }
                    }
                    ForEach(shownWaiting) { goal in
                        ProactiveGoalRow(symbol: "app.badge", label: "Watching for", goal: goal, actionTitle: "Run now") {
                            runGoal(goal)
                        }
                    }
                } else {
                    ProactiveClearRow(activeGoals: briefing.activeGoalCount, mode: modeTitle)
                }
                ForEach(shownEvents) { event in
                    ProactiveEventRow(event: event)
                }
                if let journal {
                    ProactiveJournalRow(journal: journal)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
        .liftSmall()
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 10) {
            ClayGlyph(symbol: "sparkles")
            VStack(alignment: .leading, spacing: 3) {
                Text("Mission queue")
                    .font(.display(19))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(headerSubtitle)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Text(briefing.queueTitle.uppercased())
                .font(.system(size: 9.5, weight: .heavy))
                .tracking(0.7)
                .foregroundStyle(briefing.hasWork ? Ink.clay : Ink.ink2)
                .lineLimit(2)
                .multilineTextAlignment(.trailing)
                .minimumScaleFactor(0.78)
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(briefing.hasWork ? Ink.clayTint : Ink.sunk, in: Capsule())
                .overlay(Capsule().stroke(briefing.hasWork ? Ink.clayLine : Ink.hair2, lineWidth: 0.5))
        }
    }

    private var metrics: some View {
        HStack(spacing: 7) {
            ProactiveMetric(title: "Ready", value: "\(briefing.readyToRunCount)", highlighted: briefing.readyToRunCount > 0)
            ProactiveMetric(title: "Review", value: "\(briefing.needsReviewCount)", highlighted: briefing.needsReviewCount > 0)
            ProactiveMetric(title: "Failed", value: "\(briefing.failedRunCount)", highlighted: briefing.failedRunCount > 0)
            ProactiveMetric(title: "Held", value: "\(briefing.heldByLimitCount)", highlighted: briefing.heldByLimitCount > 0)
            ProactiveMetric(title: "Seen", value: "\(briefing.recentAppEvents.count)", highlighted: false)
        }
    }

    private var headerSubtitle: String {
        if briefing.heldByLimitCount > 0 { return "Autopilot hit today's run cap; review or raise the limit." }
        if briefing.needsReviewCount > 0 { return "Some work needs review before it can continue safely." }
        if briefing.failedRunCount > 0 { return "Some work failed and needs a retry or a cleaner instruction." }
        if briefing.hasWork { return "Wotann has work ready for you to start or inspect." }
        if !briefing.recentAppEvents.isEmpty { return "Recent triggers are being watched from your phone." }
        if journal != nil { return "Latest journal and standing goals, one glance from home." }
        return "\(modeTitle) mode, no queued work right now."
    }

    private var modeTitle: String {
        switch briefing.mode {
        case "journal": return "Journal"
        case "on": return "On"
        case "autopilot": return "Autopilot"
        default: return "Off"
        }
    }
}

private struct ProactiveMetric: View {
    let title: String
    let value: String
    let highlighted: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title.uppercased())
                .font(.system(size: 8, weight: .bold))
                .foregroundStyle(Ink.ink3)
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(highlighted ? Ink.clay : Ink.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 8)
        .padding(.vertical, 7)
        .background(highlighted ? Ink.clayTint : Ink.sunk, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(highlighted ? Ink.clayLine : Ink.hair, lineWidth: 0.5))
    }
}

private struct ProactiveGoalRow: View {
    let symbol: String
    let label: String
    let goal: AutonomyBriefingGoal
    let actionTitle: String
    let action: () -> Void

    var body: some View {
        ProactiveRowShell(symbol: symbol, label: label, title: goal.title, detail: detail, actionTitle: actionTitle, action: action)
    }

    private var detail: String {
        let reason = goal.reason.isEmpty ? goal.detail : goal.reason
        return [goal.queueDetail, reason, goal.modeTitle].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}

private struct ProactiveRunRow: View {
    let run: AutonomyBriefingRun
    let open: () -> Void

    var body: some View {
        ProactiveRowShell(
            symbol: "exclamationmark.triangle.fill",
            label: run.outcomeTitle,
            title: run.goalTitle,
            detail: detail,
            actionTitle: "Open",
            action: open
        )
    }

    private var detail: String {
        let when = shortRelative(run.ranAt)
        let fallback = when.isEmpty ? run.mode.capitalized : "\(when) \u{00B7} \(run.mode.capitalized)"
        return run.note.isEmpty ? fallback : run.note
    }
}

private struct ProactiveEventRow: View {
    let event: AutonomyBriefingAppEvent

    var body: some View {
        ProactiveRowShell(symbol: "bolt.horizontal.fill", label: "Observed", title: event.shortTitle, detail: detail)
    }

    private var detail: String {
        var parts: [String] = []
        if event.seenCount > 1 { parts.append("\(event.seenCount) times") }
        let when = shortRelative(event.observedAt)
        if !when.isEmpty { parts.append(when) }
        return parts.isEmpty ? "Trigger captured" : parts.joined(separator: " \u{00B7} ")
    }
}

private struct ProactiveJournalRow: View {
    let journal: JournalRecord

    var body: some View {
        ProactiveRowShell(symbol: "book.closed", label: "Journal", title: journal.title, detail: detail)
    }

    private var detail: String {
        var parts: [String] = []
        if !journal.summary.isEmpty { parts.append(journal.summary) }
        let when = shortRelative(journal.ranAt)
        if !when.isEmpty { parts.append(when) }
        return parts.joined(separator: " \u{00B7} ")
    }
}

private struct ProactiveClearRow: View {
    let activeGoals: Int
    let mode: String

    var body: some View {
        ProactiveRowShell(symbol: "checkmark.seal.fill", label: "Clear", title: title, detail: "\(mode) mode")
    }

    private var title: String {
        activeGoals == 1 ? "1 standing goal is quiet" : "\(activeGoals) standing goals are quiet"
    }
}

private struct ProactiveRowShell: View {
    let symbol: String
    let label: String
    let title: String
    let detail: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Ink.clay)
                .frame(width: 25, height: 25)
                .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Ink.clayLine, lineWidth: 0.5))
            VStack(alignment: .leading, spacing: 2) {
                Text(label.uppercased())
                    .font(.system(size: 8.5, weight: .bold))
                    .tracking(0.35)
                    .foregroundStyle(Ink.ink3)
                Text(title)
                    .font(.system(size: 12.8, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(Ink.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .layoutPriority(1)
            if let actionTitle, let action {
                Button(action: action) {
                    Text(actionTitle)
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(Ink.clayInk)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 7)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 9))
                        .overlay(RoundedRectangle(cornerRadius: 9).stroke(Ink.hair2, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 9)
        .overlay(Rectangle().fill(Ink.hair.opacity(0.55)).frame(height: 0.5), alignment: .bottom)
    }
}

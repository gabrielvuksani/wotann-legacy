import SwiftUI

struct BriefingMetric: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title.uppercased())
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(Theme.ink3)
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.ink)
                .lineLimit(2)
                .minimumScaleFactor(0.82)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct BriefingGoalRow: View {
    let symbol: String
    let label: String
    let goal: AutonomyBriefingGoal

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(Theme.accentSoft)
                Image(systemName: symbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.accent)
            }
            .frame(width: 30, height: 30)
            VStack(alignment: .leading, spacing: 3) {
                Text(label.uppercased())
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Theme.ink3)
                Text(goal.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text([goal.queueDetail, goal.reason, goal.modeTitle].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct BriefingRunRow: View {
    let run: AutonomyBriefingRun
    let review: () -> Void
    let resume: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.accentSoft)
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                }
                .frame(width: 30, height: 30)
                VStack(alignment: .leading, spacing: 3) {
                    Text(run.outcomeTitle.uppercased())
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Theme.ink3)
                    Text(run.goalTitle)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if !run.note.isEmpty {
                        Text(run.note)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Theme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                Button(action: review) {
                    Label("Reviewed", systemImage: "checkmark")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
                Button(action: resume) {
                    Label("Resume goal", systemImage: "arrow.clockwise")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(InkButtonStyle())
            }
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct GoalCard: View {
    let goal: AutonomyGoal
    let autonomyMode: String
    let recentAppEvents: [AutonomyBriefingAppEvent]
    let run: () -> Void
    let toggleStatus: () -> Void
    let toggleMode: () -> Void
    let updateCadence: (String) -> Void
    let updateFileTrigger: (String) -> Void
    let updateAppEventTrigger: (String) -> Void
    let delete: () -> Void
    @State private var draftTriggerPath = ""
    @State private var draftTriggerKind = "file_change"
    @State private var showsFileTriggerEditor = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(goal.isActive ? Theme.accentSoft : Theme.surface2)
                    Image(systemName: goal.mode == "act" ? "bolt" : "target")
                        .font(.system(size: 14))
                        .foregroundStyle(goal.isActive ? Theme.accent : Theme.ink3)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        Text(goal.title)
                            .font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.ink)
                        Text(goal.statusTitle.uppercased())
                            .font(.system(size: 9.5, weight: .bold))
                            .foregroundStyle(goal.isActive ? Theme.accent : Theme.ink3)
                            .padding(.horizontal, 6).padding(.vertical, 3)
                            .background(goal.isActive ? Theme.accentSoft : Theme.surface2, in: Capsule())
                    }
                    Text(goal.prompt)
                        .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                        .lineLimit(3)
                    Text(goalFoot)
                        .font(.caption).foregroundStyle(Theme.ink3)
                }
                Spacer(minLength: 0)
            }
            Menu {
                ForEach(goalCadenceChoices, id: \.value) { choice in
                    Button(choice.title) {
                        showsFileTriggerEditor = false
                        updateCadence(choice.value)
                    }
                }
                Divider()
                Button("File changes") {
                    draftTriggerKind = "file_change"
                    showsFileTriggerEditor = true
                    if draftTriggerPath.isEmpty {
                        draftTriggerPath = goal.triggerPath ?? ""
                    }
                }
                Button("App event") {
                    draftTriggerKind = "app_event"
                    showsFileTriggerEditor = true
                    if draftTriggerPath.isEmpty {
                        draftTriggerPath = goal.triggerPath ?? ""
                    }
                }
                Button("Calendar meeting") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Calendar: meeting starts"
                    showsFileTriggerEditor = true
                }
                Button("Reminder due") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Reminders: reminder due"
                    showsFileTriggerEditor = true
                }
                Button("Unread mail") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Mail: unread message"
                    showsFileTriggerEditor = true
                }
                Button("Note changed") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Notes: note changed"
                    showsFileTriggerEditor = true
                }
                Button("Music playing") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Music: track playing"
                    showsFileTriggerEditor = true
                }
                if !recentAppEvents.isEmpty {
                    Divider()
                    ForEach(recentAppEvents) { event in
                        Button(event.shortTitle) {
                            draftTriggerKind = "app_event"
                            draftTriggerPath = event.event
                            showsFileTriggerEditor = true
                        }
                    }
                }
            } label: {
                SettingTitle(symbol: goalTriggerSymbol, title: "Trigger", value: goal.triggerTitle)
                    .padding(10)
                    .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
                    .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            if goal.isFileTrigger || goal.isAppEventTrigger || showsFileTriggerEditor {
                HStack(spacing: 8) {
                    TextField(editorPlaceholder, text: $draftTriggerPath)
                        .font(.system(size: 12.5, design: .monospaced))
                        .textFieldStyle(.roundedBorder)
                    Button {
                        if editorTriggerKind == "app_event" {
                            updateAppEventTrigger(draftTriggerPath)
                        } else {
                            updateFileTrigger(draftTriggerPath)
                        }
                        showsFileTriggerEditor = false
                    } label: {
                        Image(systemName: "checkmark")
                            .frame(width: 34)
                    }
                    .buttonStyle(OutlineButtonStyle())
                    .disabled(draftTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                              (editorTriggerKind == goal.triggerKind &&
                               draftTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines) == (goal.triggerPath ?? "")))
                }
            }
            HStack(spacing: 8) {
                Button(action: run) {
                    Label("Run now", systemImage: "play.fill")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
                .disabled(!goal.isActive || (goal.mode == "act" && !actRunsAllowed))
                Button(action: toggleStatus) {
                    Label(goal.isActive ? "Pause" : "Resume", systemImage: goal.isActive ? "pause.fill" : "play")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
                Button(action: toggleMode) {
                    Label(goal.mode == "act" ? "Prepare" : "Act", systemImage: "arrow.triangle.2.circlepath")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
                Button(role: .destructive, action: delete) {
                    Image(systemName: "trash")
                        .frame(width: 34)
                }
                .buttonStyle(OutlineButtonStyle())
            }
            if goal.mode == "act" && !actRunsAllowed {
                Text("Act goals run when Autonomy is On or Autopilot.")
                    .font(.caption).foregroundStyle(Theme.ink3)
            }
        }
        .settingsCard()
        .task(id: "\(goal.triggerKind)-\(goal.triggerPath ?? "")") {
            draftTriggerPath = goal.triggerPath ?? ""
            draftTriggerKind = goal.isAppEventTrigger ? "app_event" : "file_change"
        }
    }

    private var editorTriggerKind: String {
        showsFileTriggerEditor ? draftTriggerKind : (goal.isAppEventTrigger ? "app_event" : "file_change")
    }

    private var editorPlaceholder: String {
        editorTriggerKind == "app_event" ? "Calendar, Reminders, Mail, Notes, or Music event" : "Workspace path to watch"
    }

    private var goalTriggerSymbol: String {
        if goal.isFileTrigger { return "doc.text" }
        if goal.isAppEventTrigger { return "app.badge" }
        return "calendar"
    }

    private var actRunsAllowed: Bool {
        autonomyMode == "on" || autonomyMode == "autopilot"
    }

    private var goalFoot: String {
        var parts = [goal.triggerDetailTitle, goal.modeTitle, "\(goal.runCount) run\(goal.runCount == 1 ? "" : "s")"]
        if let last = goal.lastRunAt {
            let rel = shortRelative(last)
            if !rel.isEmpty { parts.append("last \(rel)") }
        }
        return parts.joined(separator: " \u{00B7} ")
    }
}

struct GoalRunCard: View {
    let run: AutonomyGoalRun
    let open: () -> Void
    let resume: () -> Void
    let review: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.accentSoft)
                    Image(systemName: runIcon)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.accent)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 5) {
                    Text(run.goalTitle)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(runDetail)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.ink2)
                    if !run.note.isEmpty {
                        Text(run.note)
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                            .lineLimit(2)
                    }
                    Text(shortRelative(run.ranAt))
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                Button(action: open) {
                    Label("Open run", systemImage: "arrow.up.forward")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
                if run.canResume {
                    Button(action: resume) {
                        Label("Resume goal", systemImage: "arrow.clockwise")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(InkButtonStyle())
                }
                if run.canReview {
                    Button(action: review) {
                        Label("Reviewed", systemImage: "checkmark")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(OutlineButtonStyle())
                }
            }
        }
        .settingsCard()
    }

    private var runDetail: String {
        [run.outcomeTitle, run.sourceTitle, run.cadenceTitle, run.modeTitle, run.accessTitle].joined(separator: " \u{00B7} ")
    }

    private var runIcon: String {
        switch run.source {
        case "scheduler": return "clock.arrow.circlepath"
        case "trigger": return "bolt.fill"
        default: return "play.fill"
        }
    }
}

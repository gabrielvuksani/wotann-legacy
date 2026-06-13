import SwiftUI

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
    let makeLocationEvent: (LocationTriggerPhase) async -> String?
    let delete: () -> Void
    @State private var draftTriggerPath = ""
    @State private var draftTriggerKind = "file_change"
    @State private var showsFileTriggerEditor = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: goal.mode == "act" ? "bolt" : "target")
                    .opacity(goal.isActive ? 1 : 0.55)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 7) {
                        Text(goal.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Ink.ink)
                        Text(goal.statusTitle.uppercased())
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(goal.isActive ? Ink.clay : Ink.ink3)
                            .padding(.horizontal, 6).padding(.vertical, 3)
                            .background(goal.isActive ? Ink.clayTint : Ink.sunk, in: Capsule())
                    }
                    Text(goal.prompt).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(3)
                    Text(goalFoot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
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
                Button("Arrive here") { fillCurrentLocationTrigger(.enter) }
                Button("Leave here") { fillCurrentLocationTrigger(.exit) }
            } label: {
                SettingTitle(symbol: goalTriggerSymbol, title: "Trigger", value: goal.triggerTitle)
                    .padding(10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            if goal.isFileTrigger || goal.isAppEventTrigger || showsFileTriggerEditor {
                HStack(spacing: 6) {
                    TextField(editorPlaceholder, text: $draftTriggerPath)
                        .font(.system(size: 12, design: .monospaced))
                        .padding(10)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button {
                        if editorTriggerKind == "app_event" {
                            updateAppEventTrigger(draftTriggerPath)
                        } else {
                            updateFileTrigger(draftTriggerPath)
                        }
                        showsFileTriggerEditor = false
                    } label: {
                        Image(systemName: "checkmark")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Ink.onInk)
                            .frame(width: 38).padding(.vertical, 9)
                            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(draftTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                              (editorTriggerKind == goal.triggerKind &&
                               draftTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines) == (goal.triggerPath ?? "")))
                }
            }
            HStack(spacing: 6) {
                goalButton("Run", "play.fill", disabled: !goal.isActive || (goal.mode == "act" && !actRunsAllowed), action: run)
                goalButton(goal.isActive ? "Pause" : "Resume", goal.isActive ? "pause.fill" : "play", action: toggleStatus)
                goalButton(goal.mode == "act" ? "Prepare" : "Act", "arrow.triangle.2.circlepath", action: toggleMode)
                Button(action: delete) {
                    Image(systemName: "trash").font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .frame(width: 34).padding(.vertical, 9)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            if goal.mode == "act" && !actRunsAllowed {
                Text("Act goals run when Autonomy is On or Autopilot.")
                    .font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
            }
        }
        .settingCard()
        .task(id: "\(goal.triggerKind)-\(goal.triggerPath ?? "")") {
            draftTriggerPath = goal.triggerPath ?? ""
            draftTriggerKind = goal.isAppEventTrigger ? "app_event" : "file_change"
        }
    }

    private var editorTriggerKind: String {
        showsFileTriggerEditor ? draftTriggerKind : (goal.isAppEventTrigger ? "app_event" : "file_change")
    }

    private var editorPlaceholder: String {
        editorTriggerKind == "app_event" ? "Calendar, Reminders, Mail, Notes, Music, or Location event" : "Workspace path to watch"
    }

    private var goalTriggerSymbol: String {
        if goal.isFileTrigger { return "doc.text" }
        if goal.isAppEventTrigger, let path = goal.triggerPath, LocationTriggerEvent.parse(path) != nil { return "location.circle" }
        if goal.isAppEventTrigger { return "app.badge" }
        return "calendar"
    }

    private var actRunsAllowed: Bool {
        autonomyMode == "on" || autonomyMode == "autopilot"
    }

    private func fillCurrentLocationTrigger(_ phase: LocationTriggerPhase) {
        Task {
            guard let event = await makeLocationEvent(phase) else { return }
            draftTriggerKind = "app_event"
            draftTriggerPath = event
            showsFileTriggerEditor = true
        }
    }

    private func goalButton(_ title: String, _ symbol: String, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: symbol).font(.system(size: 10, weight: .semibold))
                Text(title).font(.system(size: 11.5, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(disabled ? Ink.ink3 : Ink.clayInk)
            .frame(maxWidth: .infinity).padding(.vertical, 9)
            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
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
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: runIcon)
                VStack(alignment: .leading, spacing: 4) {
                    Text(run.goalTitle)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                    Text(runDetail)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Ink.ink2)
                    if !run.note.isEmpty {
                        Text(run.note)
                            .font(.system(size: 11.5))
                            .foregroundStyle(Ink.ink3)
                            .lineLimit(2)
                    }
                    Text(shortRelative(run.ranAt))
                        .font(.system(size: 10.5))
                        .foregroundStyle(Ink.ink3)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                Button(action: open) {
                    runButtonLabel("Open run", symbol: "arrow.up.forward")
                }
                .buttonStyle(.plain)
                if run.canResume {
                    Button(action: resume) {
                        runButtonLabel("Resume goal", symbol: "arrow.clockwise", filled: true)
                    }
                    .buttonStyle(.plain)
                }
                if run.canReview {
                    Button(action: review) {
                        runButtonLabel("Reviewed", symbol: "checkmark")
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .settingCard()
    }

    private func runButtonLabel(_ title: String, symbol: String, filled: Bool = false) -> some View {
        HStack(spacing: 7) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
        }
        .foregroundStyle(filled ? Ink.onInk : Ink.clayInk)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(filled ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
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

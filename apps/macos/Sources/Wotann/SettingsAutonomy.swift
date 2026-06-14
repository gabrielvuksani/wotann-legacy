import SwiftUI

extension SettingsView {
    var autonomyControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Autonomy")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "sparkles", title: "Mode", value: app.autonomySettings.modeTitle)
                HStack(spacing: 8) {
                    ModeButton(title: "Off", active: app.autonomySettings.mode == "off") {
                        app.updateAutonomySettings(mode: "off")
                    }
                    ModeButton(title: "Journal", active: app.autonomySettings.mode == "journal") {
                        app.updateAutonomySettings(mode: "journal")
                    }
                    ModeButton(title: "On", active: app.autonomySettings.mode == "on") {
                        app.updateAutonomySettings(mode: "on")
                    }
                    ModeButton(title: "Autopilot", active: app.autonomySettings.mode == "autopilot") {
                        app.updateAutonomySettings(mode: "autopilot")
                    }
                }
                Divider().overlay(Theme.hair)
                Stepper(value: Binding(
                    get: { app.autonomySettings.hourLocal },
                    set: { app.updateAutonomySettings(hourLocal: $0) }
                ), in: 0...23) {
                    SettingTitle(symbol: "clock", title: "Journal hour", value: hourLabel)
                }
                Stepper(value: Binding(
                    get: { app.autonomySettings.nightBudget },
                    set: { app.updateAutonomySettings(nightBudget: $0) }
                ), in: 1...200) {
                    SettingTitle(symbol: "moon", title: "Max steps per run", value: "\(app.autonomySettings.nightBudget) steps")
                }
                Stepper(value: Binding(
                    get: { app.autonomySettings.autopilotDailyLimit },
                    set: { app.updateAutonomySettings(autopilotDailyLimit: $0) }
                ), in: 1...50) {
                    SettingTitle(symbol: "bolt.circle", title: "Autopilot daily runs", value: "\(app.autonomySettings.autopilotDailyLimit)")
                }
                if app.powerStatus?.available == true {
                    Divider().overlay(Theme.hair)
                    // Stay available (#172): autonomous and remote work both die when the Mac
                    // sleeps; the assertion only holds on AC power, so it cannot drain a battery.
                    Toggle(isOn: Binding(
                        get: { app.powerStatus?.enabled ?? false },
                        set: { app.setStayAvailable($0) }
                    )) {
                        SettingTitle(
                            symbol: "powerplug",
                            title: "Keep Mac available",
                            value: app.powerStatus?.enabled == true
                                ? (app.powerStatus?.active == true ? "Awake while plugged in" : "Turning on")
                                : "Off"
                        )
                    }
                    .toggleStyle(.switch)
                    Text("Stay Available keeps Wotann reachable on AC power. With a MacBook lid closed, macOS still needs a connected display signal; without one, lid-close sleep wins.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.ink3)
                    BrowserAccessNote(
                        symbol: "display",
                        title: "Closed-lid MacBook",
                        text: "Plug into power and attach any external display before closing the lid. A small HDMI or USB-C dummy plug counts when you do not want a real monitor."
                    )
                    Toggle(isOn: Binding(
                        get: { app.scheduledWakeEnabled ?? false },
                        set: { app.setScheduledWake($0) }
                    )) {
                        SettingTitle(
                            symbol: "alarm",
                            title: "Wake for scheduled work",
                            value: app.scheduledWakeEnabled == true
                                ? String(format: "Daily at %02d:00", app.autonomySettings.hourLocal)
                                : "Off"
                        )
                    }
                    .toggleStyle(.switch)
                    .disabled(app.scheduledWakeEnabled == nil)
                    Text("Even closed and asleep, this Mac wakes once a day at the Journal hour to run scheduled goals and parked work, then sleeps again. Changing this asks for your administrator password.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.ink3)
                    if let error = app.scheduledWakeError {
                        Text(error).font(.system(size: 11.5)).foregroundStyle(Theme.danger)
                    }
                }
                Divider().overlay(Theme.hair)
                autonomyBriefing
            }
            .settingsCard()
        }
    }

    var goalsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Standing goals")
            goalComposer
            if app.autonomyGoals.isEmpty {
                ReviewCard(symbol: "target", title: "No goals yet", text: "Add one thing Wotann should keep preparing for you.", foot: "")
            } else {
                VStack(spacing: 10) {
                    ForEach(app.autonomyGoals) { goal in
                        GoalCard(
                            goal: goal,
                            autonomyMode: app.autonomySettings.mode,
                            recentAppEvents: app.autonomyBriefing.recentAppEvents,
                            run: { app.runAutonomyGoal(goal) },
                            toggleStatus: { app.toggleAutonomyGoalStatus(goal) },
                            toggleMode: { app.toggleAutonomyGoalMode(goal) },
                            updateCadence: { app.updateAutonomyGoalCadence(goal, cadence: $0) },
                            updateFileTrigger: { app.updateAutonomyGoalFileTrigger(goal, path: $0) },
                            updateAppEventTrigger: { app.updateAutonomyGoalAppEventTrigger(goal, event: $0) },
                            delete: { app.deleteAutonomyGoal(goal) }
                        )
                    }
                }
            }
        }
    }

    var goalRunsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Recent goal runs")
            if app.autonomyGoalRuns.isEmpty {
                ReviewCard(symbol: "clock.arrow.circlepath", title: "No goal runs yet", text: "Standing goals have not started a conversation.", foot: "")
            } else {
                VStack(spacing: 10) {
                    ForEach(app.autonomyGoalRuns) { run in
                        GoalRunCard(
                            run: run,
                            open: { app.openSession(id: run.sessionId) },
                            resume: { app.resumeAutonomyGoalRun(run) },
                            review: { app.reviewAutonomyGoalRun(id: run.id) }
                        )
                    }
                }
            }
        }
    }

    var journalSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Journal")
            if let journal = app.latestJournal {
                ReviewCard(
                    symbol: "book.closed",
                    title: journal.title,
                    text: journal.summary.isEmpty ? "No summary." : journal.summary,
                    foot: shortRelative(journal.ranAt)
                )
            } else {
                ReviewCard(symbol: "book.closed", title: "No journal yet", text: "Autonomy has not written one.", foot: "")
            }
        }
    }

    var improvementSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Self-improvement")
            if let improvement = app.latestSelfImprovement {
                ReviewCard(
                    symbol: "wand.and.stars",
                    title: improvement.title,
                    text: improvement.summary.isEmpty ? improvementDetail(improvement) : improvement.summary,
                    foot: improvementDetail(improvement),
                    actionTitle: improvement.canRevertPersonaPatch ? "Undo persona update" : nil,
                    action: improvement.canRevertPersonaPatch ? { app.revertLatestPersonaPatch() } : nil
                )
            } else {
                ReviewCard(symbol: "wand.and.stars", title: "No self-improvement yet", text: "Autonomy has not run it.", foot: "")
            }
        }
    }

    private var autonomyBriefing: some View {
        VStack(alignment: .leading, spacing: 12) {
            SettingTitle(symbol: "checklist.checked", title: "Autopilot queue", value: app.autonomyBriefing.queueTitle)
            HStack(spacing: 8) {
                BriefingMetric(title: "Runs left", value: app.autonomyBriefing.runsLeftTitle)
                BriefingMetric(title: "Ready", value: "\(app.autonomyBriefing.readyToRunCount)")
            }
            HStack(spacing: 8) {
                BriefingMetric(title: "Review", value: "\(app.autonomyBriefing.needsReviewCount)")
                BriefingMetric(title: "Failed", value: "\(app.autonomyBriefing.failedRunCount)")
                BriefingMetric(title: "Held", value: "\(app.autonomyBriefing.heldByLimitCount)")
            }
            if app.autonomyBriefing.hasWork {
                VStack(spacing: 8) {
                    ForEach(app.autonomyBriefing.dueNow) { goal in
                        BriefingGoalRow(symbol: goal.queueSymbol, label: goal.queueLabel, goal: goal)
                    }
                    ForEach(app.autonomyBriefing.heldByAutopilotLimit) { goal in
                        BriefingGoalRow(symbol: "pause.circle.fill", label: "Daily cap", goal: goal)
                    }
                    ForEach(app.autonomyBriefing.waitingOnEvents) { goal in
                        BriefingGoalRow(symbol: "app.badge", label: "Waiting", goal: goal)
                    }
                    ForEach(app.autonomyBriefing.recentReviewRuns) { run in
                        BriefingRunRow(
                            run: run,
                            review: { app.reviewAutonomyGoalRun(id: run.id) },
                            resume: { app.resumeAutonomyBriefingRun(run) }
                        )
                    }
                    ForEach(app.autonomyBriefing.recentFailedRuns) { run in
                        BriefingRunRow(
                            run: run,
                            review: { app.reviewAutonomyGoalRun(id: run.id) },
                            resume: { app.resumeAutonomyBriefingRun(run) }
                        )
                    }
                }
            } else {
                Text("No queued work right now.")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Theme.ink3)
            }
        }
    }

    private var goalComposer: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(
                symbol: "target",
                title: "New goal",
                value: "\(composerTriggerTitle) / \(goalMode == "act" ? "Act" : "Prepare")"
            )
            TextField("Short title", text: $goalTitle)
                .textFieldStyle(.roundedBorder)
            TextEditor(text: $goalPrompt)
                .font(.system(size: 12.5))
                .frame(minHeight: 70)
                .scrollContentBackground(.hidden)
                .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
                .overlay(alignment: .topLeading) {
                    if goalPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Text("What should Wotann keep an eye on or continue?")
                            .font(.system(size: 12.5))
                            .foregroundStyle(Theme.ink3)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 8)
                            .allowsHitTesting(false)
                    }
                }
            Menu {
                ForEach(goalCadenceChoices, id: \.value) { choice in
                    Button(choice.title) {
                        goalTriggerKind = "schedule"
                        goalCadence = choice.value
                    }
                }
                Divider()
                Button("File changes") {
                    goalTriggerKind = "file_change"
                    goalCadence = "manual"
                }
                Button("App event") {
                    goalTriggerKind = "app_event"
                    goalCadence = "manual"
                }
                Button("Calendar meeting") {
                    goalTriggerKind = "app_event"
                    goalCadence = "manual"
                    goalTriggerPath = "Calendar: meeting starts"
                }
                Button("Reminder due") {
                    goalTriggerKind = "app_event"
                    goalCadence = "manual"
                    goalTriggerPath = "Reminders: reminder due"
                }
                Button("Unread mail") {
                    goalTriggerKind = "app_event"
                    goalCadence = "manual"
                    goalTriggerPath = "Mail: unread message"
                }
                Button("Note changed") {
                    goalTriggerKind = "app_event"
                    goalCadence = "manual"
                    goalTriggerPath = "Notes: note changed"
                }
                Button("Music playing") {
                    goalTriggerKind = "app_event"
                    goalCadence = "manual"
                    goalTriggerPath = "Music: track playing"
                }
                if !app.autonomyBriefing.recentAppEvents.isEmpty {
                    Divider()
                    ForEach(app.autonomyBriefing.recentAppEvents) { event in
                        Button(event.shortTitle) {
                            goalTriggerKind = "app_event"
                            goalCadence = "manual"
                            goalTriggerPath = event.event
                        }
                    }
                }
            } label: {
                SettingTitle(symbol: composerTriggerSymbol, title: "Trigger", value: composerTriggerTitle)
                    .padding(10)
                    .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
                    .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            if goalTriggerKind != "schedule" {
                TextField(goalTriggerPlaceholder, text: $goalTriggerPath)
                    .font(.system(size: 12.5, design: .monospaced))
                    .textFieldStyle(.roundedBorder)
            }
            HStack(spacing: 8) {
                ModeButton(title: "Prepare", active: goalMode == "prepare") { goalMode = "prepare" }
                ModeButton(title: "Act", active: goalMode == "act") { goalMode = "act" }
                Button {
                    app.createAutonomyGoal(
                        title: goalTitle,
                        prompt: goalPrompt,
                        mode: goalMode,
                        cadence: goalCadence,
                        triggerKind: goalTriggerKind,
                        triggerPath: goalTriggerKind == "schedule" ? "" : goalTriggerPath
                    )
                    resetGoalComposer()
                } label: {
                    Label("Add goal", systemImage: "plus")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
                .disabled(!canAddGoal)
            }
        }
        .settingsCard()
    }

    private var composerTriggerTitle: String {
        if goalTriggerKind == "file_change" { return "File changes" }
        if goalTriggerKind == "app_event" { return "App event" }
        return AutonomyGoal.cadenceTitle(goalCadence)
    }

    private var composerTriggerSymbol: String {
        if goalTriggerKind == "file_change" { return "doc.text" }
        if goalTriggerKind == "app_event" { return "app.badge" }
        return "calendar"
    }

    private var goalTriggerPlaceholder: String {
        goalTriggerKind == "app_event" ? "Calendar, Reminders, Mail, Notes, or Music event" : "Workspace path to watch"
    }

    private var canAddGoal: Bool {
        let hasTitle = !goalTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasPrompt = !goalPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasTriggerPath = goalTriggerKind == "schedule" || !goalTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return hasTitle && hasPrompt && hasTriggerPath
    }

    private var hourLabel: String {
        let hour = app.autonomySettings.hourLocal
        let suffix = hour < 12 ? "AM" : "PM"
        let face = hour % 12 == 0 ? 12 : hour % 12
        return "\(face):00 \(suffix)"
    }

    private func resetGoalComposer() {
        goalTitle = ""
        goalPrompt = ""
        goalMode = "prepare"
        goalCadence = "daily"
        goalTriggerKind = "schedule"
        goalTriggerPath = ""
    }

    private func improvementDetail(_ improvement: SelfImprovementRecord) -> String {
        var parts: [String] = []
        if improvement.appliedMemoryCount > 0 {
            parts.append("\(improvement.appliedMemoryCount) memor\(improvement.appliedMemoryCount == 1 ? "y" : "ies")")
        }
        if improvement.hasPersonaPatch {
            parts.append(improvement.personaPatchRevertedAt == nil ? "persona updated" : "persona undone")
        }
        if !improvement.draftRecipeIds.isEmpty {
            parts.append("\(improvement.draftRecipeIds.count) draft recipe\(improvement.draftRecipeIds.count == 1 ? "" : "s")")
        }
        let when = shortRelative(improvement.ranAt)
        if !when.isEmpty { parts.append(when) }
        return parts.joined(separator: " \u{00B7} ")
    }
}

import SwiftUI

extension SettingsView {
    var autonomyModeLabel: String {
        let mode = app.autonomySettings.mode
        return mode == "off" ? "Off" : mode.prefix(1).uppercased() + mode.dropFirst()
    }

    var autonomyPage: some View {
        settingsPage("Autonomy") {
            autonomyMode
            StepperRow(
                symbol: "clock",
                title: "Journal hour",
                value: hourLabel,
                range: 0...23,
                binding: Binding(
                    get: { app.autonomySettings.hourLocal },
                    set: { value in Task { await app.updateAutonomySettings(hourLocal: value) } }
                )
            )
            StepperRow(
                symbol: "moon",
                title: "Max steps per run",
                value: "\(app.autonomySettings.nightBudget) steps",
                range: 1...200,
                binding: Binding(
                    get: { app.autonomySettings.nightBudget },
                    set: { value in Task { await app.updateAutonomySettings(nightBudget: value) } }
                )
            )
            StepperRow(
                symbol: "bolt.circle",
                title: "Autopilot daily runs",
                value: "\(app.autonomySettings.autopilotDailyLimit)",
                range: 1...50,
                binding: Binding(
                    get: { app.autonomySettings.autopilotDailyLimit },
                    set: { value in Task { await app.updateAutonomySettings(autopilotDailyLimit: value) } }
                )
            )
            if app.powerStatus?.available == true {
                // Stay available (#172): scheduled work and this phone's reach both die when the
                // Mac sleeps. The assertion only holds on AC power, so it cannot drain a battery.
                VStack(alignment: .leading, spacing: 8) {
                    Toggle(isOn: Binding(
                        get: { app.powerStatus?.enabled ?? false },
                        set: { value in Task { await app.setStayAvailable(value) } }
                    )) {
                        SettingTitle(
                            symbol: "powerplug",
                            title: "Keep Mac available",
                            value: app.powerStatus?.enabled == true
                                ? (app.powerStatus?.active == true ? "Awake on power" : "Turning on")
                                : "Off"
                        )
                    }
                    .tint(Ink.clay)
                    Text("Stay Available keeps Wotann reachable on AC power. With a MacBook lid closed, macOS still needs a connected display signal; without one, lid-close sleep wins.")
                        .font(.system(size: 12))
                        .foregroundStyle(Ink.ink3)
                    BrowserAccessNote(
                        symbol: "display",
                        title: "Closed-lid MacBook",
                        text: "Plug into power and attach any external display before closing the lid. A small HDMI or USB-C dummy plug counts when you do not want a real monitor."
                    )
                }
                .settingCard()
            }
            autonomyBriefingCard
            goalsSection
            goalRunsSection
            latestJournal
            latestImprovement
        }
        .task {
            await app.loadAutonomyReview()
            await app.loadPowerStatus()
        }
        .refreshable {
            await app.loadAutonomyReview()
            await app.loadPowerStatus()
        }
    }

    private var hourLabel: String {
        let hour = app.autonomySettings.hourLocal
        let suffix = hour < 12 ? "AM" : "PM"
        let face = hour % 12 == 0 ? 12 : hour % 12
        return "\(face):00 \(suffix)"
    }

    private var autonomyBriefingCard: some View {
        VStack(alignment: .leading, spacing: 10) {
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
                VStack(spacing: 7) {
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
                        BriefingRunRow(run: run, review: { reviewRun(run.id) }, resume: { resumeBriefingRun(run) })
                    }
                    ForEach(app.autonomyBriefing.recentFailedRuns) { run in
                        BriefingRunRow(run: run, review: { reviewRun(run.id) }, resume: { resumeBriefingRun(run) })
                    }
                }
            } else {
                Text("No queued work right now.")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
            }
        }
        .settingCard()
    }

    private var goalsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Kicker("Standing goals")
                .padding(.top, 4)
            goalComposer
            if app.autonomyGoals.isEmpty {
                ReviewCard(symbol: "target", title: "No goals yet", text: "Add one thing Wotann should keep preparing for you.", foot: "")
            } else {
                ForEach(app.autonomyGoals) { goal in
                    GoalCard(
                        goal: goal,
                        autonomyMode: app.autonomySettings.mode,
                        recentAppEvents: app.autonomyBriefing.recentAppEvents,
                        run: { runGoal(goal) },
                        toggleStatus: { Task { await app.toggleAutonomyGoalStatus(goal) } },
                        toggleMode: { Task { await app.toggleAutonomyGoalMode(goal) } },
                        updateCadence: { cadence in Task { await app.updateAutonomyGoalCadence(goal, cadence: cadence) } },
                        updateFileTrigger: { path in Task { await app.updateAutonomyGoalFileTrigger(goal, path: path) } },
                        updateAppEventTrigger: { event in Task { await app.updateAutonomyGoalAppEventTrigger(goal, event: event) } },
                        makeLocationEvent: { phase in await app.currentLocationTriggerEvent(phase: phase) },
                        delete: { Task { await app.deleteAutonomyGoal(goal) } }
                    )
                }
            }
        }
    }

    private var goalRunsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Kicker("Recent goal runs")
                .padding(.top, 4)
            if app.autonomyGoalRuns.isEmpty {
                ReviewCard(symbol: "clock.arrow.circlepath", title: "No goal runs yet", text: "Standing goals have not started a conversation.", foot: "")
            } else {
                ForEach(app.autonomyGoalRuns) { run in
                    GoalRunCard(
                        run: run,
                        open: { openRun(run) },
                        resume: { resumeRun(run) },
                        review: { reviewRun(run.id) }
                    )
                }
            }
        }
    }

    private var goalComposer: some View {
        VStack(alignment: .leading, spacing: 9) {
            SettingTitle(
                symbol: "target",
                title: "New goal",
                value: "\(composerTriggerTitle) / \(goalMode == "act" ? "Act" : "Prepare")"
            )
            TextField("Short title", text: $goalTitle)
                .font(.system(size: 13.5))
                .padding(10)
                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
            TextField("What should Wotann keep an eye on or continue?", text: $goalPrompt, axis: .vertical)
                .font(.system(size: 13))
                .lineLimit(2...4)
                .padding(10)
                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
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
                Button("Arrive here") { fillCurrentLocationTrigger(.enter) }
                Button("Leave here") { fillCurrentLocationTrigger(.exit) }
            } label: {
                SettingTitle(symbol: composerTriggerSymbol, title: "Trigger", value: composerTriggerTitle)
                    .padding(10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            if goalTriggerKind != "schedule" {
                TextField(goalTriggerPlaceholder, text: $goalTriggerPath)
                    .font(.system(size: 12.5, design: .monospaced))
                    .padding(10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            HStack(spacing: 6) {
                ModeButton(title: "Prepare", active: goalMode == "prepare") { goalMode = "prepare" }
                ModeButton(title: "Act", active: goalMode == "act") { goalMode = "act" }
                Button {
                    Task {
                        await app.createAutonomyGoal(
                            title: goalTitle,
                            prompt: goalPrompt,
                            mode: goalMode,
                            cadence: goalCadence,
                            triggerKind: goalTriggerKind,
                            triggerPath: goalTriggerPath
                        )
                        resetGoalComposer()
                    }
                } label: {
                    Image(systemName: "plus").font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Ink.onInk)
                        .frame(width: 42).padding(.vertical, 9)
                        .background(Ink.ink, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                .disabled(!canAddGoal)
            }
        }
        .settingCard()
    }

    private var composerTriggerTitle: String {
        if goalTriggerKind == "file_change" { return "File changes" }
        if goalTriggerKind == "app_event" {
            if let title = LocationTriggerEvent.compactTitle(for: goalTriggerPath) { return title }
            return "App event"
        }
        return AutonomyGoal.cadenceTitle(goalCadence)
    }

    private var composerTriggerSymbol: String {
        if goalTriggerKind == "file_change" { return "doc.text" }
        if goalTriggerKind == "app_event", LocationTriggerEvent.parse(goalTriggerPath) != nil { return "location.circle" }
        if goalTriggerKind == "app_event" { return "app.badge" }
        return "calendar"
    }

    private var goalTriggerPlaceholder: String {
        goalTriggerKind == "app_event" ? "Calendar, Reminders, Mail, Notes, Music, or Location event" : "Workspace path to watch"
    }

    private var canAddGoal: Bool {
        let hasTitle = !goalTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasPrompt = !goalPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasTriggerPath = goalTriggerKind == "schedule" || !goalTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return hasTitle && hasPrompt && hasTriggerPath
    }

    private func resetGoalComposer() {
        goalTitle = ""
        goalPrompt = ""
        goalMode = "prepare"
        goalCadence = "daily"
        goalTriggerKind = "schedule"
        goalTriggerPath = ""
    }

    private func fillCurrentLocationTrigger(_ phase: LocationTriggerPhase) {
        Task {
            guard let event = await app.currentLocationTriggerEvent(phase: phase) else { return }
            goalTriggerKind = "app_event"
            goalCadence = "manual"
            goalTriggerPath = event
        }
    }

    private var autonomyMode: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "sparkles", title: "Autonomy", value: app.autonomySettings.modeTitle)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                ModeButton(title: "Off", active: app.autonomySettings.mode == "off") {
                    Task { await app.updateAutonomySettings(mode: "off") }
                }
                ModeButton(title: "Journal", active: app.autonomySettings.mode == "journal") {
                    Task { await app.updateAutonomySettings(mode: "journal") }
                }
                ModeButton(title: "On", active: app.autonomySettings.mode == "on") {
                    Task { await app.updateAutonomySettings(mode: "on") }
                }
                ModeButton(title: "Autopilot", active: app.autonomySettings.mode == "autopilot") {
                    Task { await app.updateAutonomySettings(mode: "autopilot") }
                }
            }
        }
        .settingCard()
    }

    @ViewBuilder private var latestJournal: some View {
        Kicker("Journal")
            .padding(.top, 4)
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

    @ViewBuilder private var latestImprovement: some View {
        Kicker("Self-improvement")
            .padding(.top, 4)
        if let improvement = app.latestSelfImprovement {
            ReviewCard(
                symbol: "wand.and.stars",
                title: improvement.title,
                text: improvement.summary.isEmpty ? improvementDetail(improvement) : improvement.summary,
                foot: improvementDetail(improvement),
                actionTitle: improvement.canRevertPersonaPatch ? "Undo persona update" : nil,
                action: improvement.canRevertPersonaPatch ? { Task { await app.revertLatestPersonaPatch() } } : nil
            )
        } else {
            ReviewCard(symbol: "wand.and.stars", title: "No self-improvement yet", text: "Autonomy has not run it.", foot: "")
        }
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

    private func runGoal(_ goal: AutonomyGoal) {
        Task {
            guard let sessionId = await app.runAutonomyGoal(goal) else { return }
            openThread(ThreadModel(sessionId: sessionId, title: goal.title, link: app.link, isNew: false))
        }
    }

    private func openRun(_ run: AutonomyGoalRun) {
        openThread(ThreadModel(sessionId: run.sessionId, title: run.goalTitle, link: app.link, isNew: false))
    }

    private func resumeRun(_ run: AutonomyGoalRun) {
        Task {
            guard let sessionId = await app.resumeAutonomyGoalRun(run) else { return }
            openThread(ThreadModel(sessionId: sessionId, title: run.goalTitle, link: app.link, isNew: false))
        }
    }

    private func resumeBriefingRun(_ run: AutonomyBriefingRun) {
        Task {
            guard let sessionId = await app.resumeAutonomyGoalRun(goalId: run.goalId, resumeRunId: run.id) else { return }
            openThread(ThreadModel(sessionId: sessionId, title: run.goalTitle, link: app.link, isNew: false))
        }
    }

    private func reviewRun(_ id: String) {
        Task { await app.reviewAutonomyGoalRun(id: id) }
    }
}

import Foundation

extension AppModel {
    func loadAutonomyReview() async {
        if let result = try? await link.rpc("autonomy.settings"),
           let json = result["settings"] as? [String: Any],
           let settings = AutonomySettings(json: json) {
            autonomySettings = settings
        }
        await loadAutonomyBriefing()
        if let result = try? await link.rpc("memory.privacy"),
           let json = result["privacy"] as? [String: Any],
           let privacy = MemoryPrivacySettings(json: json) {
            memoryPrivacy = privacy
        }
        if let result = try? await link.rpc("browser.allowlist"),
           let json = result["allowlist"] as? [String: Any],
           let allowlist = BrowserAllowlistSettings(json: json) {
            browserAllowlist = allowlist
            browserAllowlistStatus = nil
        }
        if let result = try? await link.rpc("mcp.servers") {
            mcpServers = (result["servers"] as? [[String: Any]] ?? []).compactMap { McpServerInfo(json: $0) }
        } else {
            mcpServers = []
        }
        if let result = try? await link.rpc("goals.list") {
            autonomyGoals = (result["goals"] as? [[String: Any]] ?? []).compactMap { AutonomyGoal(json: $0) }
        }
        if let result = try? await link.rpc("goals.runs", ["limit": 12]) {
            autonomyGoalRuns = (result["runs"] as? [[String: Any]] ?? []).compactMap { AutonomyGoalRun(json: $0) }
        } else {
            autonomyGoalRuns = []
        }
        locationTriggers.sync(goals: autonomyGoals)
        await loadLatestJournal()
        await loadLatestSelfImprovement()
    }

    func loadHomeProactiveSnapshot() async {
        await loadAutonomyBriefing()
        await loadLatestJournal()
    }

    private func loadLatestJournal() async {
        if let result = try? await link.rpc("journal.latest") {
            if let json = result["journal"] as? [String: Any] {
                latestJournal = JournalRecord(json: json)
            } else {
                latestJournal = nil
            }
        }
    }

    private func loadLatestSelfImprovement() async {
        if let result = try? await link.rpc("improvements.latest") {
            if let json = result["improvement"] as? [String: Any] {
                latestSelfImprovement = SelfImprovementRecord(json: json)
            } else {
                latestSelfImprovement = nil
            }
        }
    }

    func loadAutonomyBriefing() async {
        if let result = try? await link.rpc("autonomy.briefing"),
           let json = result["briefing"] as? [String: Any],
           let briefing = AutonomyBriefing(json: json) {
            autonomyBriefing = briefing
        } else {
            autonomyBriefing = AutonomyBriefing(
                mode: autonomySettings.mode,
                hourLocal: autonomySettings.hourLocal,
                nightBudget: autonomySettings.nightBudget,
                autopilotDailyLimit: autonomySettings.autopilotDailyLimit
            )
        }
    }

    func createAutonomyGoal(title: String, prompt: String, mode: String, cadence: String, triggerKind: String = "schedule", triggerPath: String = "") async {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let trigger = autonomyGoalTrigger(kind: triggerKind, path: triggerPath)
        guard triggerKind == "schedule" || trigger != nil else { return }
        guard !cleanTitle.isEmpty, !cleanPrompt.isEmpty else { return }
        var params: [String: Any] = [
            "title": cleanTitle,
            "prompt": cleanPrompt,
            "mode": mode,
            "cadence": cadence,
        ]
        if let trigger { params["trigger"] = trigger }
        _ = try? await link.rpc("goals.create", params)
        await loadAutonomyReview()
    }

    func toggleAutonomyGoalStatus(_ goal: AutonomyGoal) async {
        let next = goal.isActive ? "paused" : "active"
        _ = try? await link.rpc("goals.update", ["id": goal.id, "status": next])
        await loadAutonomyReview()
    }

    func toggleAutonomyGoalMode(_ goal: AutonomyGoal) async {
        let next = goal.mode == "act" ? "prepare" : "act"
        _ = try? await link.rpc("goals.update", ["id": goal.id, "mode": next])
        await loadAutonomyReview()
    }

    func updateAutonomyGoalCadence(_ goal: AutonomyGoal, cadence: String) async {
        _ = try? await link.rpc("goals.update", ["id": goal.id, "cadence": cadence, "trigger": ["kind": "schedule"]])
        await loadAutonomyReview()
    }

    func updateAutonomyGoalFileTrigger(_ goal: AutonomyGoal, path: String) async {
        guard let trigger = autonomyGoalTrigger(kind: "file_change", path: path) else { return }
        _ = try? await link.rpc("goals.update", ["id": goal.id, "cadence": "manual", "trigger": trigger])
        await loadAutonomyReview()
    }

    func updateAutonomyGoalAppEventTrigger(_ goal: AutonomyGoal, event: String) async {
        guard let trigger = autonomyGoalTrigger(kind: "app_event", path: event) else { return }
        _ = try? await link.rpc("goals.update", ["id": goal.id, "cadence": "manual", "trigger": trigger])
        await loadAutonomyReview()
    }

    func currentLocationTriggerEvent(phase: LocationTriggerPhase) async -> String? {
        await locationTriggers.currentLocationEvent(phase: phase)
    }

    func deleteAutonomyGoal(_ goal: AutonomyGoal) async {
        _ = try? await link.rpc("goals.delete", ["id": goal.id])
        autonomyGoals.removeAll { $0.id == goal.id }
        autonomyGoalRuns.removeAll { $0.goalId == goal.id }
    }

    func runAutonomyGoal(_ goal: AutonomyGoal) async -> String? {
        guard goal.isActive else { return nil }
        return await runAutonomyGoal(id: goal.id, refreshReview: true)
    }

    func runAutonomyGoal(id: String, refreshReview: Bool = false, resumeRunId: String? = nil) async -> String? {
        var params: [String: Any] = ["id": id]
        if let resumeRunId { params["resumeRunId"] = resumeRunId }
        guard let result = try? await link.rpc("goals.run", params),
              let sessionId = result["sessionId"] as? String else { return nil }
        await refresh()
        if refreshReview {
            await loadAutonomyReview()
        } else {
            await loadHomeProactiveSnapshot()
        }
        return sessionId
    }

    func reviewAutonomyGoalRun(id: String) async {
        _ = try? await link.rpc("goals.reviewRun", ["id": id])
        await loadAutonomyReview()
        await loadHomeProactiveSnapshot()
    }

    func resumeAutonomyGoalRun(_ run: AutonomyGoalRun) async -> String? {
        guard run.canResume else { return nil }
        return await resumeAutonomyGoalRun(goalId: run.goalId, resumeRunId: run.id, refreshReview: true)
    }

    func resumeAutonomyGoalRun(goalId: String, resumeRunId: String? = nil, refreshReview: Bool = true) async -> String? {
        _ = try? await link.rpc("goals.update", ["id": goalId, "status": "active"])
        var params: [String: Any] = ["id": goalId]
        if let resumeRunId { params["resumeRunId"] = resumeRunId }
        guard let result = try? await link.rpc("goals.run", params),
              let sessionId = result["sessionId"] as? String else {
            if refreshReview { await loadAutonomyReview() }
            return nil
        }
        await refresh()
        if refreshReview {
            await loadAutonomyReview()
        } else {
            await loadHomeProactiveSnapshot()
        }
        return sessionId
    }

    private func autonomyGoalTrigger(kind: String, path: String) -> [String: Any]? {
        let cleanPath = path.trimmingCharacters(in: .whitespacesAndNewlines)
        if kind == "file_change" {
            guard !cleanPath.isEmpty else { return nil }
            return ["kind": "file_change", "path": cleanPath]
        }
        if kind == "app_event" {
            guard !cleanPath.isEmpty else { return nil }
            return ["kind": "app_event", "event": cleanPath]
        }
        return ["kind": "schedule"]
    }

    func updateAutonomySettings(mode: String? = nil, hourLocal: Int? = nil, nightBudget: Int? = nil, autopilotDailyLimit: Int? = nil) async {
        var params: [String: Any] = [:]
        if let mode { params["mode"] = mode }
        if let hourLocal { params["hourLocal"] = hourLocal }
        if let nightBudget { params["nightBudget"] = nightBudget }
        if let autopilotDailyLimit { params["autopilotDailyLimit"] = autopilotDailyLimit }
        guard !params.isEmpty else { return }
        if let result = try? await link.rpc("autonomy.updateSettings", params),
           let json = result["settings"] as? [String: Any],
           let settings = AutonomySettings(json: json) {
            autonomySettings = settings
            await loadAutonomyBriefing()
        }
    }

    func revertLatestPersonaPatch() async {
        guard let result = try? await link.rpc("persona.revertLatest") else { return }
        if let json = result["improvement"] as? [String: Any] {
            latestSelfImprovement = SelfImprovementRecord(json: json)
        } else {
            latestSelfImprovement = nil
        }
    }
}

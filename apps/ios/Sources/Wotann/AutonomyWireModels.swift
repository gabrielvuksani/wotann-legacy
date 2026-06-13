import Foundation

struct AutonomySettings: Sendable, Equatable {
    var mode: String
    var hourLocal: Int
    var nightBudget: Int
    var autopilotDailyLimit: Int

    init(mode: String = "off", hourLocal: Int = 6, nightBudget: Int = 40, autopilotDailyLimit: Int = 6) {
        self.mode = mode
        self.hourLocal = hourLocal
        self.nightBudget = nightBudget
        self.autopilotDailyLimit = autopilotDailyLimit
    }

    init?(json: [String: Any]) {
        self.mode = json["mode"] as? String ?? "off"
        self.hourLocal = json["hourLocal"] as? Int ?? 6
        self.nightBudget = json["nightBudget"] as? Int ?? 40
        self.autopilotDailyLimit = json["autopilotDailyLimit"] as? Int ?? 6
    }

    var modeTitle: String {
        switch mode {
        case "journal": return "Journal"
        case "on": return "On"
        case "autopilot": return "Autopilot"
        default: return "Off"
        }
    }
}

// The Mac's Stay-available state (#172): whether it holds a sleep-prevention assertion so this
// phone can always reach the daemon. The assertion only holds on AC power - never on battery.
struct MacPowerStatus: Sendable, Equatable {
    var available: Bool
    var enabled: Bool
    var active: Bool

    init(json: [String: Any]) {
        available = json["available"] as? Bool ?? false
        enabled = json["enabled"] as? Bool ?? false
        active = json["active"] as? Bool ?? false
    }
}

struct AutonomyBriefingGoal: Identifiable, Sendable, Equatable {
    let id: String
    let title: String
    let mode: String
    let cadence: String
    let triggerKind: String
    let triggerTitle: String
    let detail: String
    let reason: String
    let autopilotLane: String
    let queueLabel: String
    let queueDetail: String
    let recipeName: String?
    let recipePreapprovedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        let mode = json["mode"] as? String ?? "prepare"
        let lane = json["autopilotLane"] as? String ?? (mode == "act" ? "limited_act" : "prepare")
        self.id = id
        self.title = json["title"] as? String ?? "Goal"
        self.mode = mode
        self.cadence = json["cadence"] as? String ?? "daily"
        self.triggerKind = json["triggerKind"] as? String ?? "schedule"
        self.triggerTitle = json["triggerTitle"] as? String ?? AutonomyGoal.cadenceTitle(cadence)
        self.detail = json["detail"] as? String ?? triggerTitle
        self.reason = json["reason"] as? String ?? detail
        self.autopilotLane = lane
        self.queueLabel = json["queueLabel"] as? String ?? Self.defaultQueueLabel(lane)
        self.queueDetail = json["queueDetail"] as? String ?? Self.defaultQueueDetail(lane)
        self.recipeName = json["recipeName"] as? String
        self.recipePreapprovedAt = json["recipePreapprovedAt"] as? String
    }

    var modeTitle: String { mode == "act" ? "Act" : "Prepare" }

    var queueSymbol: String {
        switch autopilotLane {
        case "preapproved_recipe": return "shield.checkered"
        case "limited_act": return "hand.raised.fill"
        default: return "play.fill"
        }
    }

    private static func defaultQueueLabel(_ lane: String) -> String {
        switch lane {
        case "preapproved_recipe": return "Approved recipe"
        case "limited_act": return "Review boundary"
        default: return "Ready"
        }
    }

    private static func defaultQueueDetail(_ lane: String) -> String {
        switch lane {
        case "preapproved_recipe": return "Can act through a pre-approved recipe; high-risk steps still stop."
        case "limited_act": return "Can start in Autopilot; external commits and high-stakes steps park for review."
        default: return "Runs read-only and cannot change the world."
        }
    }
}

struct AutonomyBriefingRun: Identifiable, Sendable, Equatable {
    let id: String
    let goalId: String
    let goalTitle: String
    let sessionId: String
    let mode: String
    let source: String
    let outcome: String
    let note: String
    let ranAt: String
    let reviewedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String,
              let goalId = json["goalId"] as? String,
              let sessionId = json["sessionId"] as? String
        else { return nil }
        self.id = id
        self.goalId = goalId
        self.goalTitle = json["goalTitle"] as? String ?? "Goal run"
        self.sessionId = sessionId
        self.mode = json["mode"] as? String ?? "prepare"
        self.source = json["source"] as? String ?? "rpc"
        self.outcome = json["outcome"] as? String ?? "blocked"
        self.note = json["note"] as? String ?? ""
        self.ranAt = json["ranAt"] as? String ?? ""
        self.reviewedAt = json["reviewedAt"] as? String
    }

    var outcomeTitle: String {
        if reviewedAt != nil { return "Reviewed" }
        return outcome == "failed" ? "Failed" : "Needs review"
    }
    var canReview: Bool { (outcome == "blocked" || outcome == "failed") && reviewedAt == nil }
}

struct AutonomyBriefingAppEvent: Identifiable, Sendable, Equatable {
    let id: String
    let event: String
    let observedAt: String
    let seenCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String,
              let event = json["event"] as? String
        else { return nil }
        self.id = id
        self.event = event
        self.observedAt = json["observedAt"] as? String ?? ""
        self.seenCount = json["seenCount"] as? Int ?? 1
    }

    var shortTitle: String {
        event.replacingOccurrences(of: "Calendar: ", with: "")
            .replacingOccurrences(of: "Reminders: ", with: "")
            .replacingOccurrences(of: "Mail: ", with: "")
            .replacingOccurrences(of: "Notes: ", with: "")
            .replacingOccurrences(of: "Music: ", with: "")
    }
}

struct AutonomyBriefing: Sendable, Equatable {
    var mode: String
    var hourLocal: Int
    var nightBudget: Int
    var autopilotDailyLimit: Int
    var proactiveRunsToday: Int
    var autopilotRunsRemaining: Int?
    var activeGoalCount: Int
    var activeActGoalCount: Int
    var readyToRunCount: Int
    var needsReviewCount: Int
    var blockedReviewCount: Int
    var failedRunCount: Int
    var waitingCount: Int
    var heldByLimitCount: Int
    var preapprovedRecipeCount: Int
    var dueNow: [AutonomyBriefingGoal]
    var heldByAutopilotLimit: [AutonomyBriefingGoal]
    var waitingOnEvents: [AutonomyBriefingGoal]
    var recentReviewRuns: [AutonomyBriefingRun]
    var recentFailedRuns: [AutonomyBriefingRun]
    var recentBlockedRuns: [AutonomyBriefingRun]
    var recentAppEvents: [AutonomyBriefingAppEvent]

    init(
        mode: String = "off",
        hourLocal: Int = 6,
        nightBudget: Int = 40,
        autopilotDailyLimit: Int = 6,
        proactiveRunsToday: Int = 0,
        autopilotRunsRemaining: Int? = nil,
        activeGoalCount: Int = 0,
        activeActGoalCount: Int = 0,
        readyToRunCount: Int = 0,
        needsReviewCount: Int = 0,
        blockedReviewCount: Int = 0,
        failedRunCount: Int = 0,
        waitingCount: Int = 0,
        heldByLimitCount: Int = 0,
        preapprovedRecipeCount: Int = 0,
        dueNow: [AutonomyBriefingGoal] = [],
        heldByAutopilotLimit: [AutonomyBriefingGoal] = [],
        waitingOnEvents: [AutonomyBriefingGoal] = [],
        recentReviewRuns: [AutonomyBriefingRun] = [],
        recentFailedRuns: [AutonomyBriefingRun] = [],
        recentBlockedRuns: [AutonomyBriefingRun] = [],
        recentAppEvents: [AutonomyBriefingAppEvent] = []
    ) {
        self.mode = mode
        self.hourLocal = hourLocal
        self.nightBudget = nightBudget
        self.autopilotDailyLimit = autopilotDailyLimit
        self.proactiveRunsToday = proactiveRunsToday
        self.autopilotRunsRemaining = autopilotRunsRemaining
        self.activeGoalCount = activeGoalCount
        self.activeActGoalCount = activeActGoalCount
        self.readyToRunCount = readyToRunCount
        self.needsReviewCount = needsReviewCount
        self.blockedReviewCount = blockedReviewCount
        self.failedRunCount = failedRunCount
        self.waitingCount = waitingCount
        self.heldByLimitCount = heldByLimitCount
        self.preapprovedRecipeCount = preapprovedRecipeCount
        self.dueNow = dueNow
        self.heldByAutopilotLimit = heldByAutopilotLimit
        self.waitingOnEvents = waitingOnEvents
        self.recentReviewRuns = recentReviewRuns
        self.recentFailedRuns = recentFailedRuns
        self.recentBlockedRuns = recentBlockedRuns
        self.recentAppEvents = recentAppEvents
    }

    init?(json: [String: Any]) {
        self.mode = json["mode"] as? String ?? "off"
        self.hourLocal = json["hourLocal"] as? Int ?? 6
        self.nightBudget = json["nightBudget"] as? Int ?? 40
        self.autopilotDailyLimit = json["autopilotDailyLimit"] as? Int ?? 6
        self.proactiveRunsToday = json["proactiveRunsToday"] as? Int ?? 0
        self.autopilotRunsRemaining = json["autopilotRunsRemaining"] as? Int
        self.activeGoalCount = json["activeGoalCount"] as? Int ?? 0
        self.activeActGoalCount = json["activeActGoalCount"] as? Int ?? 0
        self.readyToRunCount = json["readyToRunCount"] as? Int ?? 0
        self.needsReviewCount = json["needsReviewCount"] as? Int ?? 0
        self.blockedReviewCount = json["blockedReviewCount"] as? Int ?? self.needsReviewCount
        self.failedRunCount = json["failedRunCount"] as? Int ?? 0
        self.waitingCount = json["waitingCount"] as? Int ?? 0
        self.heldByLimitCount = json["heldByLimitCount"] as? Int ?? 0
        self.preapprovedRecipeCount = json["preapprovedRecipeCount"] as? Int ?? 0
        self.dueNow = (json["dueNow"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingGoal(json: $0) }
        self.heldByAutopilotLimit = (json["heldByAutopilotLimit"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingGoal(json: $0) }
        self.waitingOnEvents = (json["waitingOnEvents"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingGoal(json: $0) }
        self.recentBlockedRuns = (json["recentBlockedRuns"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingRun(json: $0) }
        let reviewRuns = (json["recentReviewRuns"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingRun(json: $0) }
        let failedRuns = (json["recentFailedRuns"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingRun(json: $0) }
        self.recentReviewRuns = reviewRuns.isEmpty ? self.recentBlockedRuns.filter { $0.outcome != "failed" } : reviewRuns
        self.recentFailedRuns = failedRuns.isEmpty ? self.recentBlockedRuns.filter { $0.outcome == "failed" } : failedRuns
        self.recentAppEvents = (json["recentAppEvents"] as? [[String: Any]] ?? []).compactMap { AutonomyBriefingAppEvent(json: $0) }
    }

    var queueTitle: String {
        if readyToRunCount > 0 { return "\(readyToRunCount) ready" }
        if needsReviewCount > 0 { return "\(needsReviewCount) review" }
        if failedRunCount > 0 { return "\(failedRunCount) failed" }
        if heldByLimitCount > 0 { return "\(heldByLimitCount) held" }
        if waitingCount > 0 { return "\(waitingCount) waiting" }
        return "Clear"
    }

    var runsLeftTitle: String {
        guard mode == "autopilot", let autopilotRunsRemaining else { return "Off" }
        return "\(autopilotRunsRemaining) left"
    }

    var hasWork: Bool {
        readyToRunCount > 0 ||
            needsReviewCount > 0 ||
            failedRunCount > 0 ||
            heldByLimitCount > 0 ||
            waitingCount > 0 ||
            !dueNow.isEmpty ||
            !heldByAutopilotLimit.isEmpty ||
            !waitingOnEvents.isEmpty ||
            !recentReviewRuns.isEmpty ||
            !recentFailedRuns.isEmpty ||
            !recentBlockedRuns.isEmpty
    }
}

// A standing goal is a durable autonomy instruction on the Mac. The phone reviews and steers it; the
// daemon decides whether it can run and how much access it gets.
struct AutonomyGoal: Identifiable, Sendable, Equatable {
    let id: String
    let title: String
    let prompt: String
    let status: String
    let cadence: String
    let triggerKind: String
    let triggerPath: String?
    let triggerSettleSeconds: Int
    let mode: String
    let projectId: String?
    let createdAt: String
    let updatedAt: String
    let lastRunAt: String?
    let lastSessionId: String?
    let runCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.title = json["title"] as? String ?? "Goal"
        self.prompt = json["prompt"] as? String ?? ""
        self.status = json["status"] as? String ?? "active"
        self.cadence = json["cadence"] as? String ?? "daily"
        let trigger = json["trigger"] as? [String: Any] ?? [:]
        self.triggerKind = trigger["kind"] as? String ?? "schedule"
        self.triggerPath = (trigger["path"] as? String) ?? (trigger["event"] as? String)
        self.triggerSettleSeconds = trigger["settleSeconds"] as? Int ?? 5
        self.mode = json["mode"] as? String ?? "prepare"
        self.projectId = json["projectId"] as? String
        self.createdAt = json["createdAt"] as? String ?? ""
        self.updatedAt = json["updatedAt"] as? String ?? ""
        self.lastRunAt = json["lastRunAt"] as? String
        self.lastSessionId = json["lastSessionId"] as? String
        self.runCount = json["runCount"] as? Int ?? 0
    }

    var isActive: Bool { status == "active" }
    var modeTitle: String { mode == "act" ? "Act" : "Prepare" }
    var statusTitle: String { isActive ? "Active" : "Paused" }
    var cadenceTitle: String { Self.cadenceTitle(cadence) }
    var isFileTrigger: Bool { triggerKind == "file_change" }
    var isAppEventTrigger: Bool { triggerKind == "app_event" }
    var triggerTitle: String {
        if isFileTrigger { return "File changes" }
        if isAppEventTrigger {
            if let triggerPath, let title = LocationTriggerEvent.compactTitle(for: triggerPath) { return title }
            return "App event"
        }
        return cadenceTitle
    }
    var triggerDetailTitle: String {
        if isFileTrigger {
            guard let triggerPath, !triggerPath.isEmpty else { return "File changes" }
            return "File changes: \(triggerPath)"
        }
        if isAppEventTrigger {
            guard let triggerPath, !triggerPath.isEmpty else { return "App event" }
            if let title = LocationTriggerEvent.detailTitle(for: triggerPath) { return title }
            return "App event: \(triggerPath)"
        }
        return cadenceTitle
    }

    static func cadenceTitle(_ cadence: String) -> String {
        switch cadence {
        case "manual": return "Manual"
        case "weekdays": return "Weekdays"
        case "weekends": return "Weekends"
        case "weekly": return "Weekly"
        default: return "Daily"
        }
    }
}

// One durable standing-goal run record. This is the trust log for autonomy: why it ran, with what access,
// and which conversation contains the resulting work.
struct AutonomyGoalRun: Identifiable, Sendable, Equatable {
    let id: String
    let goalId: String
    let goalTitle: String
    let sessionId: String
    let mode: String
    let cadence: String
    let source: String
    let accessLevel: String
    let resumedRunId: String?
    let outcome: String
    let finishedAt: String?
    let note: String
    let ranAt: String
    let reviewedAt: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String,
              let goalId = json["goalId"] as? String,
              let sessionId = json["sessionId"] as? String
        else { return nil }
        self.id = id
        self.goalId = goalId
        self.goalTitle = json["goalTitle"] as? String ?? "Goal run"
        self.sessionId = sessionId
        self.mode = json["mode"] as? String ?? "prepare"
        self.cadence = json["cadence"] as? String ?? "daily"
        self.source = json["source"] as? String ?? "rpc"
        self.accessLevel = json["accessLevel"] as? String ?? "read"
        self.resumedRunId = json["resumedRunId"] as? String
        self.outcome = json["outcome"] as? String ?? "completed"
        self.finishedAt = json["finishedAt"] as? String
        self.note = json["note"] as? String ?? ""
        self.ranAt = json["ranAt"] as? String ?? ""
        self.reviewedAt = json["reviewedAt"] as? String
    }

    var modeTitle: String { mode == "act" ? "Act" : "Prepare" }
    var sourceTitle: String {
        if resumedRunId != nil { return "Resumed" }
        switch source {
        case "scheduler": return "Scheduled"
        case "trigger": return "Triggered"
        default: return "Run now"
        }
    }
    var accessTitle: String {
        switch accessLevel {
        case "autopilot": return "Autopilot"
        case "full": return "Full access"
        default: return "Read only"
        }
    }
    var cadenceTitle: String { AutonomyGoal.cadenceTitle(cadence) }
    var outcomeTitle: String {
        if reviewedAt != nil { return "Reviewed" }
        switch outcome {
        case "running": return "Running"
        case "blocked": return "Needs review"
        case "failed": return "Failed"
        default: return "Completed"
        }
    }
    var canResume: Bool { outcome == "blocked" || outcome == "failed" }
    var canReview: Bool { (outcome == "blocked" || outcome == "failed") && reviewedAt == nil }
}

struct JournalRecord: Identifiable, Sendable {
    let id: String
    let title: String
    let summary: String
    let memoryId: String?
    let artifactId: String?
    let ranAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.title = json["title"] as? String ?? "Morning briefing"
        self.summary = json["summary"] as? String ?? ""
        self.memoryId = json["memoryId"] as? String
        self.artifactId = json["artifactId"] as? String
        self.ranAt = json["ranAt"] as? String ?? ""
    }
}

struct SelfImprovementRecord: Identifiable, Sendable {
    let id: String
    let title: String
    let summary: String
    let appliedMemoryCount: Int
    let hasPersonaPatch: Bool
    let personaPatchRevertedAt: String?
    let draftRecipeIds: [String]
    let artifactId: String?
    let ranAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String else { return nil }
        self.id = id
        self.title = json["title"] as? String ?? "Self-improvement"
        self.summary = json["summary"] as? String ?? ""
        self.appliedMemoryCount = (json["appliedMemoryIds"] as? [String] ?? []).count
        let before = json["personaPatchBefore"]
        let after = json["personaPatchAfter"]
        self.hasPersonaPatch = before != nil && !(before is NSNull) && after != nil && !(after is NSNull)
        self.personaPatchRevertedAt = json["personaPatchRevertedAt"] as? String
        self.draftRecipeIds = json["draftRecipeIds"] as? [String] ?? []
        self.artifactId = json["artifactId"] as? String
        self.ranAt = json["ranAt"] as? String ?? ""
    }

    var canRevertPersonaPatch: Bool {
        hasPersonaPatch && personaPatchRevertedAt == nil
    }
}

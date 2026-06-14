import SwiftUI
import Foundation

// App-wide state: the daemon connection and which conversation (if any) is open. The detail
// pane shows Today when no thread is open, and the open Thread otherwise.
@MainActor
@Observable
final class AppModel {
    var client: DaemonClient?
    var connectionError: String?
    var openThread: ThreadViewModel?
    var sessions: [SessionSummary] = []
    var projects: [Project] = []
    var collapsedProjects: Set<String> = []
    /// The open project sheet (new or edit), or nil when none. Drives the ProjectEditor sheet.
    var projectSheet: ProjectSheet?
    var memories: [Memory] = []
    var memorySuggestions: [Memory] = []
    var memoryOverview = MemoryOverview()
    var memoryRecall: [MemoryRecall] = []
    var memoryRecallSummary = MemoryRecallSummary()
    var memoryActivity: [MemoryActivity] = []
    var memoryScanningSessionId: String?
    var memoryScanningRecent = false
    var memoryReviewingSuggestions = false
    var memoryScanStatus: String?
    /// The artifacts library (summaries), for the artifacts page.
    var artifacts: [ArtifactSummary] = []
    /// Saved repeatable workflows, built from prior conversations.
    var recipes: [RecipeSummary] = []
    var autonomySettings = AutonomySettings()
    var autonomyBriefing = AutonomyBriefing()
    var powerStatus: MacPowerStatus?
    /// Whether a pmset repeating wake is scheduled (read root-free from `pmset -g sched`).
    var scheduledWakeEnabled: Bool?
    var scheduledWakeError: String?
    var memoryPrivacy = MemoryPrivacySettings()
    var browserAllowlist = BrowserAllowlistSettings()
    var browserAllowlistStatus: String?
    var mcpServers: [McpServerInfo] = []
    var mcpProbeByServer: [String: McpServerProbe] = [:]
    var mcpProbeStatusByServer: [String: String] = [:]
    var mcpCheckingServerIds: Set<String> = []
    var mcpInstallStatus: String?
    var autonomyGoals: [AutonomyGoal] = []
    var autonomyGoalRuns: [AutonomyGoalRun] = []
    var latestJournal: JournalRecord?
    var latestSelfImprovement: SelfImprovementRecord?
    var pendingApprovals: [ApprovalRequest] = []
    var pendingQuestions: [PendingQuestion] = []
    var activity: [ActivityEntry] = []
    var browserHistory: [BrowserHistoryEntry] = []
    var chatImportPath: String?
    var chatImportPreview: ChatImportPreview?
    var chatImportBusy = false
    var chatImportStatus: String?
    var chatImportDirectoryPath: String?
    var chatImportDirectoryPreview: ChatImportDirectoryPreview?
    var chatImportDirectoryBusy = false
    var chatImportDirectoryStatus: String?
    /// Whether the daemon is signed in and ready (from auth.status). nil until first checked. Mirrors
    /// readiness onto AppChrome so the title-bar New conversation button can hide during onboarding.
    var auth: AuthStatus? {
        didSet { AppChrome.shared.signedIn = auth?.ready ?? false }
    }
    /// Onboarding sign-in: in-progress, the last error to show, and whether the sign-in helper is missing.
    var signingIn = false
    var signInError: String?
    var needsCli = false
    /// Provider switching from Settings (auth.useApiKey / auth.usePlan): in-flight and the last error.
    var providerSwitching = false
    var providerSwitchError: String?
    // Every provider configured in the daemon's store (non-secret), for the Settings list.
    var configuredProviders: [ConfiguredProvider] = []
    /// The model catalog the entry composers' pills draw from (loaded once on connect).
    var models: [ModelOption] = []
    /// Every configured provider's menu; with more than one, the pills show provider sections.
    var modelGroups: [ModelGroup] = []
    /// The agent's real abilities from tools.list, shown in Settings as "What Wotann can do."
    var tools: [ToolInfo] = []
    var defaultModelId = ""
    /// The new-conversation draft config set from the Today composer's pills; applied when you ask.
    var draftAccess: AccessLevel = .ask
    var draftModel: String? = "gpt-5.5" // out-of-the-box seed; loadModels reseeds it to the configured provider's default
    var draftEffort: String? = "low"
    /// The provider kind a draft pick outside the active group pins, or nil for the active provider.
    var draftProvider: String?
    var draftProject: String?
    /// Whether the Mac has granted Wotann the Accessibility permission its computer-use needs. nil until
    /// first checked, true when granted, false when the user has not allowed it yet (so Today can offer to
    /// ask). Checked without prompting; the user is prompted only when they tap Allow.
    var computerControlReady: Bool?
    /// Whether the Mac has granted Screen Recording, needed for visual fallback screenshots.
    var screenRecordingReady: Bool?
    /// Whether macOS Automation / Apple Events prompts have been granted for the Apple app tools.
    var appAutomationReady: Bool?
    var appAutomationItems: [AutomationPermissionItem] = []
    /// Whether Wotann may show local Mac notifications when work is ready.
    var notificationsReady: Bool?
    /// Whether Wotann may take voice dictation in the composer.
    var voiceInputReady: Bool?
    /// Whether Mac permissions are fully done, and whether the user temporarily skipped the first-run
    /// gate in this app run. Missing grants should not be treated as complete just because setup was
    /// deferred.
    var permissionsOnboardingDone = UserDefaults.standard.bool(forKey: AppModel.permissionsOnboardingDoneKey)
    var permissionsOnboardingDeferred = false
    /// True while the grant dialog is up and we are polling for the user to allow it.
    var requestingComputerControl = false
    var requestingScreenRecording = false
    var requestingAppAutomation = false
    var requestingNotifications = false
    var requestingVoiceInput = false

    // Connect to a locally running daemon. For now the token is read from a path (set
    // AGENT_TOKEN_PATH, else the repo's .agent/token in development). Later the app will spawn
    // and host the daemon itself.
    func connectIfNeeded() {
        guard client == nil else { return }
        // Use the token DaemonHost actually authenticated against (it probes the known locations, so an
        // app of one variant can adopt a daemon another variant or a terminal `bun run daemon` started),
        // falling back to this variant's own path before the host has resolved one.
        let tokenPath = DaemonHost.shared.activeTokenPath ?? Workspace.tokenPath
        guard let token = DaemonConfig.loadToken(at: tokenPath) else {
            connectionError = "Wotann's engine isn't ready yet. Try reopening the app."
            return
        }
        connectionError = nil
        client = DaemonClient(token: token)
        checkAuth()
        loadModels()
        loadTools()
    }

    func startConversation(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        let sessionId = "mac-\(Int(Date().timeIntervalSince1970))"
        let thread = ThreadViewModel(
            title: shortTitle(trimmed),
            sessionId: sessionId,
            client: client,
            accessLevel: draftAccess,
            model: draftModel,
            effort: draftEffort,
            provider: draftProvider,
            projectId: draftProject,
            isNew: true
        )
        thread.startStream()
        thread.sendInitial(trimmed) // persist the picked access/model/project, then send
        openThread = thread
    }

    // Reopen a past conversation: load its messages, then subscribe for any new turns.
    func openSession(_ summary: SessionSummary) {
        connectIfNeeded()
        guard let client else { return }
        let thread = ThreadViewModel(
            title: summary.title,
            sessionId: summary.id,
            client: client,
            accessLevel: summary.accessLevel,
            model: summary.model,
            effort: summary.effort,
            provider: summary.provider,
            projectId: summary.projectId,
            initialQuestion: pendingQuestions.first { $0.sessionId == summary.id }
        )
        thread.loadHistory()
        thread.startStream()
        openThread = thread
    }

    // Open a past conversation by id (e.g. to review a request waiting on Today).
    func openSession(id: String) {
        connectIfNeeded()
        guard let client else { return }
        let summary = sessions.first { $0.id == id }
        let thread = ThreadViewModel(
            title: summary?.title ?? "Conversation",
            sessionId: id,
            client: client,
            accessLevel: summary?.accessLevel ?? .ask,
            model: summary?.model,
            effort: summary?.effort,
            provider: summary?.provider,
            projectId: summary?.projectId,
            initialQuestion: pendingQuestions.first { $0.sessionId == id }
        )
        thread.loadHistory()
        thread.startStream()
        openThread = thread
    }

    func openQuestion(_ question: PendingQuestion) {
        connectIfNeeded()
        guard let client else { return }
        let summary = sessions.first { $0.id == question.sessionId }
        let thread = ThreadViewModel(
            title: summary?.title ?? "Conversation",
            sessionId: question.sessionId,
            client: client,
            accessLevel: summary?.accessLevel ?? .ask,
            model: summary?.model,
            effort: summary?.effort,
            provider: summary?.provider,
            projectId: summary?.projectId,
            initialQuestion: question
        )
        thread.loadHistory()
        thread.startStream()
        openThread = thread
    }

    // Pull the list of past conversations for the Conversations surface.
    func refreshSessions() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.listSessions()) ?? []
            self.sessions = list
        }
    }

    func refreshAutonomyReview() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.autonomySettings = (try? await client.autonomySettings()) ?? AutonomySettings()
            self.autonomyBriefing = (try? await client.autonomyBriefing()) ?? AutonomyBriefing(
                mode: self.autonomySettings.mode,
                hourLocal: self.autonomySettings.hourLocal,
                nightBudget: self.autonomySettings.nightBudget,
                autopilotDailyLimit: self.autonomySettings.autopilotDailyLimit
            )
            self.memoryPrivacy = (try? await client.memoryPrivacy()) ?? MemoryPrivacySettings()
            self.memorySuggestions = (try? await client.listMemorySuggestions()) ?? []
            self.browserAllowlist = (try? await client.browserAllowlist()) ?? BrowserAllowlistSettings()
            self.mcpServers = (try? await client.mcpServers()) ?? []
            self.memoryOverview = (try? await client.memoryOverview()) ?? MemoryOverview()
            self.autonomyGoals = (try? await client.listGoals()) ?? []
            self.autonomyGoalRuns = (try? await client.listGoalRuns()) ?? []
            self.latestJournal = try? await client.latestJournal()
            self.latestSelfImprovement = try? await client.latestSelfImprovement()
        }
    }

    /// R3 remote half (#172): a closed sleeping Mac cannot be woken from cellular, but pmset
    /// can WAKE IT ON A SCHEDULE so parked work still drains. Reading the schedule is
    /// root-free; setting it rides ONE macOS administrator prompt per change (osascript).
    func refreshScheduledWake() {
        Task {
            scheduledWakeEnabled = await Self.readScheduledWakeEnabled()
        }
    }

    func setScheduledWake(_ enabled: Bool) {
        let hour = autonomySettings.hourLocal
        let command = enabled
            ? "pmset repeat wakeorpoweron MTWRFSU \(String(format: "%02d", hour)):00:00"
            : "pmset repeat cancel"
        Task {
            let didChange = await Self.applyScheduledWakeCommand(command)
            scheduledWakeError = didChange ? nil : "Not changed - the administrator prompt was cancelled or failed."
            refreshScheduledWake()
        }
    }

    nonisolated private static func readScheduledWakeEnabled() async -> Bool {
        await Task.detached {
            let out = (try? Self.runProcess("/usr/bin/pmset", ["-g", "sched"])) ?? ""
            // pmset prints the repeat as wakeorpoweron OR wakepoweron depending on version; accept both.
            return out.contains("wakeorpoweron") || out.contains("wakepoweron")
        }.value
    }

    nonisolated private static func applyScheduledWakeCommand(_ command: String) async -> Bool {
        await Task.detached {
            do {
                _ = try Self.runProcess(
                    "/usr/bin/osascript",
                    ["-e", "do shell script \"\(command)\" with administrator privileges"]
                )
                return true
            } catch {
                // The user cancelling the password prompt lands here - reflect, never pretend.
                return false
            }
        }.value
    }

    nonisolated private static func runProcess(_ path: String, _ args: [String]) throws -> String {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = Pipe()
        try process.run()
        process.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        guard process.terminationStatus == 0 else { throw DaemonError.badResponse }
        return String(data: data, encoding: .utf8) ?? ""
    }

    func refreshPowerStatus() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.powerStatus = try? await client.powerStatus()
        }
    }

    func setStayAvailable(_ enabled: Bool) {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.powerStatus = try? await client.updatePower(stayAvailable: enabled)
        }
    }

    func updateAutonomySettings(mode: String? = nil, hourLocal: Int? = nil, nightBudget: Int? = nil, autopilotDailyLimit: Int? = nil) {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            if let settings = try? await client.updateAutonomySettings(
                mode: mode,
                hourLocal: hourLocal,
                nightBudget: nightBudget,
                autopilotDailyLimit: autopilotDailyLimit
            ) {
                self.autonomySettings = settings
                self.autonomyBriefing = (try? await client.autonomyBriefing()) ?? AutonomyBriefing(
                    mode: settings.mode,
                    hourLocal: settings.hourLocal,
                    nightBudget: settings.nightBudget,
                    autopilotDailyLimit: settings.autopilotDailyLimit
                )
            }
        }
    }

    func updateMemoryPrivacy(learning: String? = nil, retentionDays: Int? = nil, keepForever: Bool = false, captureKinds: [String]? = nil) {
        guard let client else { return }
        Task { [weak self] in
            if let privacy = try? await client.updateMemoryPrivacy(
                learning: learning,
                retentionDays: retentionDays,
                keepForever: keepForever,
                captureKinds: captureKinds
            ) {
                self?.memoryPrivacy = privacy
            }
        }
    }

    func refreshBrowserAllowlist() {
        guard let client else { return }
        Task { [weak self] in
            if let allowlist = try? await client.browserAllowlist() {
                self?.browserAllowlist = allowlist
                self?.browserAllowlistStatus = nil
            }
        }
    }

    func addBrowserAllowlistHost(_ host: String) {
        let clean = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, let client else { return }
        Task { [weak self] in
            do {
                self?.browserAllowlist = try await client.updateBrowserAllowlist(add: [clean])
                self?.browserAllowlistStatus = "Added \(clean)"
            } catch {
                self?.browserAllowlistStatus = "Could not add that site"
            }
        }
    }

    func removeBrowserAllowlistHost(_ host: String) {
        guard let client else { return }
        Task { [weak self] in
            do {
                self?.browserAllowlist = try await client.updateBrowserAllowlist(remove: [host])
                self?.browserAllowlistStatus = "Removed \(host)"
            } catch {
                self?.browserAllowlistStatus = "Could not remove that site"
            }
        }
    }

    func probeMcpServer(_ server: McpServerInfo) {
        guard let client, !mcpCheckingServerIds.contains(server.id) else { return }
        mcpCheckingServerIds.insert(server.id)
        mcpProbeStatusByServer[server.id] = nil
        Task { [weak self] in
            do {
                let probe = try await client.probeMcpServer(id: server.id)
                self?.mcpProbeByServer[server.id] = probe
                self?.mcpProbeStatusByServer[server.id] = probe.summaryTitle
            } catch {
                self?.mcpProbeStatusByServer[server.id] = "Could not check live tools"
            }
            self?.mcpCheckingServerIds.remove(server.id)
        }
    }

    private func parseMcpEnv(_ text: String) -> [String: String]? {
        var env: [String: String] = [:]
        for line in text.components(separatedBy: .newlines) {
            let clean = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if clean.isEmpty { continue }
            let parts = clean.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2 else { return nil }
            let key = String(parts[0]).trimmingCharacters(in: .whitespaces)
            guard key.range(of: #"^[A-Za-z_][A-Za-z0-9_]{0,127}$"#, options: .regularExpression) != nil else { return nil }
            env[key] = String(parts[1])
        }
        return env
    }

    private func parseMcpArgs(_ text: String) -> [String]? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        if trimmed.contains(where: { $0.isNewline }) {
            return trimmed.components(separatedBy: .newlines)
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
        }
        var args: [String] = []
        var current = ""
        var quote: Character?
        var escaping = false
        for char in trimmed {
            if escaping {
                current.append(char)
                escaping = false
            } else if char == "\\" {
                escaping = true
            } else if let activeQuote = quote {
                if char == activeQuote {
                    quote = nil
                } else {
                    current.append(char)
                }
            } else if char == "\"" || char == "'" {
                quote = char
            } else if char.isWhitespace {
                if !current.isEmpty {
                    args.append(current)
                    current = ""
                }
            } else {
                current.append(char)
            }
        }
        guard quote == nil else { return nil }
        if escaping { current.append("\\") }
        if !current.isEmpty { args.append(current) }
        return args
    }

    func installMcpServer(name: String, command: String?, url: String?, argsText: String, envText: String, checkAfterInstall: Bool = false) {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let commandValue = command?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let urlValue = url?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cleanCommand = commandValue.isEmpty ? nil : commandValue
        let cleanUrl = urlValue.isEmpty ? nil : urlValue
        guard let args = parseMcpArgs(argsText) else {
            mcpInstallStatus = "Arguments have an unfinished quote."
            return
        }
        guard let env = parseMcpEnv(envText) else {
            mcpInstallStatus = "Environment lines must be KEY=value."
            return
        }
        guard let client, !cleanName.isEmpty, (cleanCommand == nil) != (cleanUrl == nil) else {
            mcpInstallStatus = "Enter a name and either a command or a URL."
            return
        }
        mcpInstallStatus = checkAfterInstall ? "Adding and checking \(cleanName)..." : "Adding \(cleanName)..."
        Task { [weak self] in
            do {
                try await client.installMcpServer(name: cleanName, command: cleanCommand, url: cleanUrl, args: args, env: env)
                self?.mcpServers = (try? await client.mcpServers()) ?? []
                if checkAfterInstall {
                    let serverId = "user/wotann-install/\(cleanName)"
                    do {
                        let probe = try await client.probeMcpServer(id: serverId)
                        self?.mcpProbeByServer[serverId] = probe
                        self?.mcpProbeStatusByServer[serverId] = probe.summaryTitle
                        self?.mcpInstallStatus = "Added and checked \(cleanName): \(probe.summaryTitle)"
                    } catch {
                        self?.mcpInstallStatus = "Added \(cleanName), but live check failed."
                    }
                } else {
                    self?.mcpInstallStatus = "Added \(cleanName). Check tools before using it."
                }
            } catch {
                self?.mcpInstallStatus = "Could not add \(cleanName)."
            }
        }
    }

    func revertLatestPersonaPatch() {
        guard let client else { return }
        Task { [weak self] in
            self?.latestSelfImprovement = try? await client.revertLatestPersonaPatch()
        }
    }

    func createAutonomyGoal(title: String, prompt: String, mode: String, cadence: String, triggerKind: String = "schedule", triggerPath: String = "") {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanTriggerPath = triggerPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard triggerKind == "schedule" || !cleanTriggerPath.isEmpty else { return }
        guard !cleanTitle.isEmpty, !cleanPrompt.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.createGoal(
                title: cleanTitle,
                prompt: cleanPrompt,
                mode: mode,
                cadence: cadence,
                triggerKind: triggerKind,
                triggerPath: cleanTriggerPath
            )
            self?.refreshAutonomyReview()
        }
    }

    func toggleAutonomyGoalStatus(_ goal: AutonomyGoal) {
        guard let client else { return }
        let next = goal.isActive ? "paused" : "active"
        Task { [weak self] in
            _ = try? await client.updateGoal(id: goal.id, status: next)
            self?.refreshAutonomyReview()
        }
    }

    func toggleAutonomyGoalMode(_ goal: AutonomyGoal) {
        guard let client else { return }
        let next = goal.mode == "act" ? "prepare" : "act"
        Task { [weak self] in
            _ = try? await client.updateGoal(id: goal.id, mode: next)
            self?.refreshAutonomyReview()
        }
    }

    func updateAutonomyGoalCadence(_ goal: AutonomyGoal, cadence: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.updateGoal(id: goal.id, cadence: cadence, triggerKind: "schedule")
            self?.refreshAutonomyReview()
        }
    }

    func updateAutonomyGoalFileTrigger(_ goal: AutonomyGoal, path: String) {
        let cleanPath = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanPath.isEmpty else { return }
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.updateGoal(id: goal.id, cadence: "manual", triggerKind: "file_change", triggerPath: cleanPath)
            self?.refreshAutonomyReview()
        }
    }

    func updateAutonomyGoalAppEventTrigger(_ goal: AutonomyGoal, event: String) {
        let cleanEvent = event.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEvent.isEmpty else { return }
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.updateGoal(id: goal.id, cadence: "manual", triggerKind: "app_event", triggerPath: cleanEvent)
            self?.refreshAutonomyReview()
        }
    }

    func deleteAutonomyGoal(_ goal: AutonomyGoal) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.deleteGoal(id: goal.id)
            self?.refreshAutonomyReview()
        }
    }

    func runAutonomyGoal(_ goal: AutonomyGoal) {
        guard goal.isActive else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self, let sessionId = try? await client.runGoal(id: goal.id) else { return }
            self.openSession(id: sessionId)
            self.refreshAutonomyReview()
            self.refreshSessions()
        }
    }

    func resumeAutonomyGoalRun(_ run: AutonomyGoalRun) {
        guard run.canResume else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            _ = try? await client.updateGoal(id: run.goalId, status: "active")
            guard let sessionId = try? await client.runGoal(id: run.goalId, resumeRunId: run.id) else {
                self.refreshAutonomyReview()
                return
            }
            self.openSession(id: sessionId)
            self.refreshAutonomyReview()
            self.refreshSessions()
        }
    }

    func resumeAutonomyBriefingRun(_ run: AutonomyBriefingRun) {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            _ = try? await client.updateGoal(id: run.goalId, status: "active")
            guard let sessionId = try? await client.runGoal(id: run.goalId, resumeRunId: run.id) else {
                self.refreshAutonomyReview()
                return
            }
            self.openSession(id: sessionId)
            self.refreshAutonomyReview()
            self.refreshSessions()
        }
    }

    func reviewAutonomyGoalRun(id: String) {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.reviewGoalRun(id: id)
            self?.refreshAutonomyReview()
        }
    }

    // Everything Today shows: recent conversations, anything parked needing your consent, and what
    // the agent has been doing.
    func refreshToday() {
        checkAuth()
        refreshSessions()
        refreshApprovals()
        refreshQuestions()
        refreshActivity()
        refreshBrowserHistory()
    }

    func refreshActivity() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.recentActivity()) ?? []
            self.activity = list
        }
    }

    func refreshBrowserHistory(
        kind: String? = nil,
        host: String? = nil,
        query: String? = nil,
        ok: Bool? = nil,
        verified: Bool? = nil,
        rollback: String? = nil
    ) {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.browserHistory = (try? await client.browserHistory(
                limit: 80,
                kind: kind,
                host: host,
                query: query,
                ok: ok,
                verified: verified,
                rollback: rollback
            )) ?? []
        }
    }

    func refreshApprovals() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.pendingApprovals()) ?? []
            self.pendingApprovals = list
        }
    }

    func refreshQuestions() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.pendingQuestions()) ?? []
            self.pendingQuestions = list
        }
    }

    // Approve or decline a parked request from Today, then drop it from the list and refresh.
    func respondToApproval(_ request: ApprovalRequest, approved: Bool) {
        pendingApprovals.removeAll { $0.id == request.id }
        guard let client else { return }
        Task { [weak self] in
            try? await client.approve(callId: request.id, approved: approved)
            self?.refreshApprovals()
        }
    }

    // Answer a parked question from Today. This resumes the waiting turn with chat.answer; it does not
    // create a new message in the conversation.
    func respondToQuestion(_ question: PendingQuestion, answer: String) {
        let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let client else { return }
        Task { [weak self] in
            let ok = (try? await client.answer(callId: question.id, answer: trimmed)) ?? false
            if ok {
                self?.pendingQuestions.removeAll { $0.id == question.id }
            }
            self?.refreshQuestions()
        }
    }

    func closeThread() {
        openThread?.stop()
        openThread = nil
    }
}

// A short title from the first message, for the thread header and the sidebar later.
func shortTitle(_ text: String) -> String {
    let normalized = text
        .replacingOccurrences(of: "\n", with: " ")
        .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    var sentence = normalized.split(whereSeparator: { ".!?;,".contains($0) }).first.map(String.init) ?? normalized
    let prefixes = [
        "handle this: ", "handle this ", "hey wotann: ", "hey wotann ", "wotann: ", "wotann ",
        "can you please ", "could you please ", "would you please ", "can you ", "could you ",
        "would you ", "reply with exactly ", "reply exactly ", "respond with exactly ",
        "say exactly ", "please ", "i need you to ", "help me with: ", "help me with ",
        "help me: ", "help me ", "take care of: ", "take care of ", "look into: ", "look into "
    ]
    for _ in 0..<3 {
        let lowered = sentence.lowercased()
        var stripped = false
        for prefix in prefixes {
            if lowered.hasPrefix(prefix) {
                sentence = String(sentence.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                stripped = true
                break
            }
        }
        if !stripped { break }
    }
    let cleanWords = sentence
        .split(separator: " ")
        .map { String($0).trimmingCharacters(in: CharacterSet.alphanumerics.inverted) }
        .filter { !$0.isEmpty }
    var words = Array(cleanWords.prefix(4))
    while words.count > 1 && words.joined(separator: " ").count > 34 {
        words.removeLast()
    }
    let trailing = Set(["a", "an", "and", "at", "for", "from", "i", "in", "my", "of", "on", "or", "the", "to", "with"])
    while words.count > 1, let last = words.last, trailing.contains(last.lowercased()) {
        words.removeLast()
    }
    let title = words.joined(separator: " ")
    guard !title.isEmpty else { return "New" }
    return title.prefix(1).uppercased() + String(title.dropFirst())
}

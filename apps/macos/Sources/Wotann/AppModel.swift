import SwiftUI
import Foundation
import AppKit
import UserNotifications

// Which project sheet is open: creating a new one, or editing an existing one. Both use the same
// editor (ProjectEditor); the caller decides whether to create or update on save.
enum ProjectSheet: Identifiable {
    case new
    case edit(Project)
    var id: String { if case .edit(let p) = self { return p.id } else { return "new" } }
}

enum MacPermissionSettingsPane {
    case accessibility
    case screenRecording
    case automation
    case notifications
    case voiceInput

    var urls: [URL] {
        urlStrings.compactMap(URL.init(string:))
    }

    private var urlStrings: [String] {
        switch self {
        case .accessibility:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        case .screenRecording:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenRecording",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        case .automation:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        case .notifications:
            return [
                "x-apple.systempreferences:com.apple.preference.notifications?Wotann",
                "x-apple.systempreferences:com.apple.preference.notifications"
            ]
        case .voiceInput:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
                "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        }
    }
}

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
    /// Whether onboarding already asked for Mac permissions. Missing grants can still be offered later,
    /// but first-run onboarding should not trap someone who chooses to continue.
    var permissionsOnboardingDone = UserDefaults.standard.bool(forKey: AppModel.permissionsOnboardingDoneKey)
    /// True while the grant dialog is up and we are polling for the user to allow it.
    var requestingComputerControl = false
    var requestingScreenRecording = false
    var requestingAppAutomation = false
    var requestingNotifications = false
    var requestingVoiceInput = false

    private static let permissionsOnboardingDoneKey = "wotann.permissionsOnboardingDone"

    var needsPermissionsOnboarding: Bool {
        guard auth?.ready == true, !permissionsOnboardingDone else { return false }
        return computerControlReady != true ||
            screenRecordingReady != true ||
            appAutomationReady != true ||
            notificationsReady != true ||
            voiceInputReady != true
    }

    var macPermissionReadyCount: Int {
        [
            computerControlReady,
            screenRecordingReady,
            appAutomationReady,
            notificationsReady,
            voiceInputReady
        ].filter { $0 == true }.count
    }

    var macPermissionTotalCount: Int { 5 }

    var macPermissionsReady: Bool { macPermissionReadyCount == macPermissionTotalCount }

    var requestingMacPermissions: Bool {
        requestingComputerControl ||
            requestingScreenRecording ||
            requestingAppAutomation ||
            requestingNotifications ||
            requestingVoiceInput
    }

    var macPermissionSummaryTitle: String {
        if macPermissionReadyCount == macPermissionTotalCount { return "Ready" }
        if macPermissionReadyCount == 0 { return "Needs setup" }
        return "\(macPermissionReadyCount) of \(macPermissionTotalCount) allowed"
    }

    var appAutomationPermissionNote: String {
        guard !appAutomationItems.isEmpty else { return "Finder selection, Calendar triggers, Reminders, Notes, Mail, Music" }
        let denied = appAutomationItems.filter { $0.status == "denied" }.map(\.name)
        if !denied.isEmpty { return "Denied: \(denied.prefix(2).joined(separator: ", "))" }
        let allowedCount = appAutomationItems.filter(\.ready).count
        if allowedCount == appAutomationItems.count { return "Finder selection, Calendar triggers, Reminders, Notes, Mail, Music" }
        if allowedCount > 0 { return "\(allowedCount) of \(appAutomationItems.count) Apple apps allowed" }
        return "Finder selection, Calendar triggers, Reminders, Notes, Mail, Music"
    }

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
    }

    // Load the model catalog so the entry composers (Today, the first screen) can offer it. Reseeds the
    // Today draft when its model is not on the served menu (the configured provider changed under it).
    func loadModels() {
        guard let client else { return }
        Task { [weak self] in
            guard let self, let catalog = try? await client.listModels() else { return }
            self.models = catalog.models
            self.modelGroups = catalog.groups
            self.defaultModelId = catalog.defaultId
            // Reseed only a draft on the ACTIVE menu; a draft pinned to another provider's group
            // (draftProvider set) is intentionally off that menu and must survive the reload.
            if self.draftProvider == nil, !catalog.models.contains(where: { $0.id == self.draftModel }) {
                self.draftModel = catalog.defaultId.isEmpty ? nil : catalog.defaultId
                let efforts = catalog.models.first(where: { $0.id == catalog.defaultId })?.efforts ?? []
                if let effort = self.draftEffort, !efforts.contains(where: { $0.value == effort }) {
                    self.draftEffort = efforts.first?.value
                }
            }
        }
    }

    // Ask the daemon whether it is signed in and ready, so the app can prompt sign-in honestly
    // instead of letting the first turn fail with a cryptic auth error.
    func checkAuth() {
        guard let client else { return }
        Task { [weak self] in
            self?.auth = try? await client.authStatus()
            if self?.auth?.ready == true { self?.checkMacPermissions() }
        }
        loadProviders()
    }

    // The configured-provider list for Settings (saved keys and local servers, active one flagged).
    func loadProviders() {
        guard let client else { return }
        Task { [weak self] in
            guard let self, let listed = try? await client.listProviders() else { return }
            self.configuredProviders = listed.providers
        }
    }

    // One-tap switch to an already-configured provider; nothing is forgotten.
    func switchProvider(kind: String) {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await client.setActiveProvider(kind: kind)
                self.configuredProviders = result.providers
                self.auth = result.status
                self.loadModels()
                self.openThread?.loadModels()
            } catch {
                self.providerSwitchError = "Could not switch. Try again."
            }
            self.providerSwitching = false
        }
    }

    // Forget a configured provider (and its stored key). Removing the active one falls back to the plan.
    func forgetProvider(kind: String) {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await client.removeProvider(kind: kind)
                self.configuredProviders = result.providers
                self.auth = result.status
                self.loadModels()
            } catch {
                self.providerSwitchError = "Could not remove that provider. Try again."
            }
            self.providerSwitching = false
        }
    }

    // Switch the engine to a pasted API key, then reload the catalog so every pill serves the new
    // provider's menu. The daemon persists the choice and adopts it live - no restart.
    func useApiKey(provider: String, apiKey: String?, model: String?, baseUrl: String?) {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                self.auth = try await client.useApiKey(provider: provider, apiKey: apiKey, model: model, baseUrl: baseUrl)
                self.loadModels()
                self.loadProviders()
                self.openThread?.loadModels()
            } catch {
                self.providerSwitchError = "Could not switch the model provider. Check the key and try again."
            }
            self.providerSwitching = false
        }
    }

    // Go back to the signed-in plan (or an env key). Honest when nothing usable remains: auth turns
    // not-ready and the gate offers sign-in again.
    func usePlan() {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                self.auth = try await client.usePlan()
                self.loadModels()
                self.loadProviders()
                self.openThread?.loadModels()
            } catch {
                self.providerSwitchError = "Could not switch back. Try again."
            }
            self.providerSwitching = false
        }
    }

    // Sign in with the user's existing ChatGPT plan, from the onboarding wizard. The daemon opens the
    // browser OAuth; we poll auth.status until it reports ready (the gate then reveals the app) or
    // failed. No terminal, no keys - the whole point of onboarding.
    func signIn() {
        connectIfNeeded()
        guard let client else { return }
        signingIn = true
        signInError = nil
        needsCli = false
        Task { [weak self] in
            guard let self else { return }
            do {
                let start = try await client.signIn()
                if start.needsCli {
                    self.needsCli = true
                    self.signingIn = false
                    return
                }
                if !start.started {
                    self.signInError = start.reason ?? "Sign-in could not start."
                    self.signingIn = false
                    return
                }
                await self.pollUntilSignedIn(client)
            } catch {
                self.signInError = "Could not reach the engine. Try again."
                self.signingIn = false
            }
        }
    }

    // While the sign-in is in the browser, poll auth.status. Stop when it is ready (the gate swaps to
    // the app) or failed (show why and let the user retry). Bounded so a never-finished login ends.
    private func pollUntilSignedIn(_ client: DaemonClient) async {
        for _ in 0..<150 { // about three and a half minutes at 1.4s apart
            try? await Task.sleep(nanoseconds: 1_400_000_000)
            guard let status = try? await client.authStatus() else { continue }
            self.auth = status
            if status.ready {
                self.checkMacPermissions()
                self.signingIn = false
                return
            }
            if status.phase == "failed" {
                self.signInError = status.detail.isEmpty ? "Sign-in didn't finish. Try again." : status.detail
                self.signingIn = false
                return
            }
        }
        self.signInError = "Sign-in is taking a while. Try again when you're ready."
        self.signingIn = false
    }

    // Install the sign-in helper from the wizard (the tap is the consent), then start the sign-in if it
    // worked. Keeps the "no terminal" promise for a user who doesn't have the helper yet.
    func installCli() {
        guard let client else { return }
        signingIn = true
        needsCli = false
        signInError = nil
        Task { [weak self] in
            guard let self else { return }
            let installed = (try? await client.installCli()) ?? false
            self.signingIn = false
            if installed {
                self.signIn()
            } else {
                self.signInError = "Couldn't install the sign-in helper automatically. See the steps below."
            }
        }
    }

    // Check whether the Mac has granted the Accessibility permission computer-use needs, without
    // prompting, so Today can quietly offer to set it up. Leaves the state unknown (no offer) when the
    // helper is not installed. Safe to call repeatedly.
    func checkComputerControl() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await client.desktopPermission(prompt: false) else { return }
            self.computerControlReady = result.available ? result.trusted : nil
        }
    }

    func checkScreenRecording() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await client.screenPermission(prompt: false) else { return }
            self.screenRecordingReady = result.available ? result.trusted : nil
        }
    }

    func checkAppAutomation() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await client.automationPermission(prompt: false) else { return }
            self.appAutomationReady = result.available ? result.trusted : nil
            self.appAutomationItems = result.items
        }
    }

    func checkNotifications() {
        Task { [weak self] in
            let status = await Self.notificationAuthorization()
            let allowed = status == .authorized || status == .provisional
            await MainActor.run { self?.notificationsReady = allowed }
        }
    }

    /// Fetched via the callback API so only the Sendable status enum crosses the actor boundary;
    /// the settings object itself is not Sendable and newer compilers reject awaiting it here.
    private static func notificationAuthorization() async -> UNAuthorizationStatus {
        await withCheckedContinuation { continuation in
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                continuation.resume(returning: settings.authorizationStatus)
            }
        }
    }

    func checkVoiceInput() {
        let summary = VoicePermissionSummary.current
        voiceInputReady = summary.ready
    }

    func checkMacPermissions() {
        BridgeHost.shared.start()
        checkComputerControl()
        checkScreenRecording()
        checkAppAutomation()
        checkNotifications()
        checkVoiceInput()
    }

    // Ask macOS for the grant: this shows the system dialog (with its own "Open System Settings" button),
    // then polls so the offer clears itself the moment the user allows it, no manual refresh needed.
    func requestComputerControl() {
        guard let client, !requestingComputerControl else { return }
        requestingComputerControl = true
        Task { [weak self] in
            guard let self else { return }
            _ = try? await client.desktopPermission(prompt: true) // shows the macOS grant dialog
            for _ in 0..<24 { // poll for a while as the user allows it in System Settings
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if let result = try? await client.desktopPermission(prompt: false), result.trusted {
                    self.computerControlReady = true
                    break
                }
            }
            self.requestingComputerControl = false
        }
    }

    func requestScreenRecording() {
        guard let client, !requestingScreenRecording else { return }
        requestingScreenRecording = true
        Task { [weak self] in
            guard let self else { return }
            _ = try? await client.screenPermission(prompt: true)
            for _ in 0..<12 {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if let result = try? await client.screenPermission(prompt: false), result.trusted {
                    self.screenRecordingReady = true
                    break
                }
            }
            self.requestingScreenRecording = false
        }
    }

    func requestAppAutomation() {
        guard let client, !requestingAppAutomation else { return }
        requestingAppAutomation = true
        Task { [weak self] in
            guard let self else { return }
            if let result = try? await client.automationPermission(prompt: true) {
                self.appAutomationReady = result.available ? result.trusted : nil
                self.appAutomationItems = result.items
            }
            self.requestingAppAutomation = false
        }
    }

    func requestNotifications() {
        guard !requestingNotifications else { return }
        requestingNotifications = true
        Task { [weak self] in
            let center = UNUserNotificationCenter.current()
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            let status = await Self.notificationAuthorization()
            let allowed = status == .authorized || status == .provisional
            await MainActor.run {
                self?.notificationsReady = allowed
                self?.requestingNotifications = false
            }
        }
    }

    func requestVoiceInput() {
        guard !requestingVoiceInput else { return }
        requestingVoiceInput = true
        Task { [weak self] in
            let summary = await VoicePermissionSummary.requestAll()
            await MainActor.run {
                self?.voiceInputReady = summary.ready
                self?.requestingVoiceInput = false
            }
        }
    }

    func requestAllMacPermissionsFromOnboarding() {
        BridgeHost.shared.start()
        requestComputerControl()
        requestScreenRecording()
        requestAppAutomation()
        requestNotifications()
        requestVoiceInput()
    }

    func openMacPermissionSettings(_ pane: MacPermissionSettingsPane) {
        for url in pane.urls {
            if NSWorkspace.shared.open(url) { return }
        }
        if let fallback = URL(string: "x-apple.systempreferences:") {
            NSWorkspace.shared.open(fallback)
        }
    }

    func finishPermissionsOnboarding() {
        permissionsOnboardingDone = true
        UserDefaults.standard.set(true, forKey: Self.permissionsOnboardingDoneKey)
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

    func previewChatImport(path: String) {
        let clean = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, !chatImportBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportPath = clean
        chatImportPreview = nil
        chatImportStatus = nil
        chatImportBusy = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportBusy = false }
            do {
                guard let preview = try await client.previewChatImport(path: clean) else {
                    self.chatImportStatus = "Could not read that file"
                    return
                }
                self.chatImportPreview = preview
                self.chatImportStatus = preview.messageCount == 0 ? "No messages found" : "Ready to import"
            } catch {
                self.chatImportStatus = "Could not preview import"
            }
        }
    }

    func runChatImport() {
        guard let path = chatImportPath, chatImportPreview?.messageCount ?? 0 > 0, !chatImportBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportBusy = true
        chatImportStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportBusy = false }
            do {
                guard let result = try await client.runChatImport(path: path) else {
                    self.chatImportStatus = "Could not import"
                    return
                }
                self.chatImportPreview = result.preview
                self.chatImportStatus = result.statusTitle
                self.refreshSessions()
                if result.preview.messageCount > 0 {
                    self.openSession(id: result.preview.sessionId)
                }
            } catch {
                self.chatImportStatus = "Could not import"
            }
        }
    }

    func previewChatImportDirectory(path: String) {
        let clean = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, !chatImportDirectoryBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportDirectoryPath = clean
        chatImportDirectoryPreview = nil
        chatImportDirectoryStatus = nil
        chatImportDirectoryBusy = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportDirectoryBusy = false }
            do {
                guard let preview = try await client.previewChatImportDirectory(path: clean) else {
                    self.chatImportDirectoryStatus = "Could not read that folder"
                    return
                }
                self.chatImportDirectoryPreview = preview
                self.chatImportDirectoryStatus = preview.importableCount == 0 ? "No importable chats" : "Ready to import"
            } catch {
                self.chatImportDirectoryStatus = "Could not preview folder"
            }
        }
    }

    func runChatImportDirectory() {
        guard let path = chatImportDirectoryPath, chatImportDirectoryPreview?.importableCount ?? 0 > 0, !chatImportDirectoryBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportDirectoryBusy = true
        chatImportDirectoryStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportDirectoryBusy = false }
            do {
                guard let result = try await client.runChatImportDirectory(path: path) else {
                    self.chatImportDirectoryStatus = "Could not import folder"
                    return
                }
                self.chatImportDirectoryPreview = result.preview
                self.chatImportDirectoryStatus = result.statusTitle
                self.refreshSessions()
                if let first = result.results.first(where: { $0.imported || $0.skippedReason == "already_imported" }) {
                    self.openSession(id: first.preview.sessionId)
                }
            } catch {
                self.chatImportDirectoryStatus = "Could not import folder"
            }
        }
    }

    // Everything the projects-first sidebar shows: the projects and every conversation (grouped by
    // project, with loose chats on their own). Called when the shell appears and on refresh.
    func refreshShell() {
        refreshSessions()
        refreshProjects()
    }

    func refreshProjects() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.listProjects()) ?? []
            self.projects = list
        }
    }

    // Load what the agent remembers about you, for the Memory tab.
    func refreshMemories(query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        connectIfNeeded()
        guard let client else { return }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        Task { [weak self] in
            guard let self else { return }
            let list = trimmed.isEmpty
                ? ((try? await client.listMemories(kind: kind, sourceKind: sourceKind)) ?? [])
                : ((try? await client.searchMemories(query: trimmed, kind: kind, sourceKind: sourceKind)) ?? [])
            self.memories = list
        }
        refreshMemorySuggestions()
    }

    func refreshMemorySuggestions() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memorySuggestions = (try? await client.listMemorySuggestions()) ?? []
            self.memoryOverview = (try? await client.memoryOverview()) ?? MemoryOverview()
        }
    }

    func refreshMemoryOverview() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memoryOverview = (try? await client.memoryOverview()) ?? MemoryOverview()
        }
    }

    func refreshMemoryRecall() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memoryRecall = (try? await client.recentMemoryRecall()) ?? []
            self.memoryRecallSummary = (try? await client.memoryRecallSummary()) ?? MemoryRecallSummary()
        }
    }

    func refreshMemoryActivity() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memoryActivity = (try? await client.memoryActivity()) ?? []
        }
    }

    func scanMemorySource(_ sessionId: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        let cleanSessionId = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSessionId.isEmpty, memoryScanningSessionId != cleanSessionId, !memoryScanningRecent else { return }
        connectIfNeeded()
        guard let client else { return }
        memoryScanningSessionId = cleanSessionId
        memoryScanStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryScanningSessionId = nil }
            guard let result = try? await client.scanSessionMemories(sessionId: cleanSessionId) else {
                self.memoryScanStatus = "Memory scan failed"
                return
            }
            self.memoryScanStatus = result.label
            self.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
            self.refreshMemorySuggestions()
            self.refreshMemoryRecall()
            self.refreshMemoryActivity()
        }
    }

    func scanRecentMemories(query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        guard !memoryScanningRecent, memoryScanningSessionId == nil else { return }
        connectIfNeeded()
        guard let client else { return }
        memoryScanningRecent = true
        memoryScanStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryScanningRecent = false }
            guard let result = try? await client.scanRecentMemories() else {
                self.memoryScanStatus = "Memory scan failed"
                return
            }
            self.memoryScanStatus = result.label
            self.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
            self.refreshMemorySuggestions()
            self.refreshMemoryRecall()
            self.refreshMemoryActivity()
        }
    }

    func approveMemorySuggestion(_ id: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.approveMemorySuggestion(id: id)
            self?.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
        }
    }

    func dismissMemorySuggestion(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.dismissMemorySuggestion(id: id)
            self?.refreshMemorySuggestions()
        }
    }

    func approveAllMemorySuggestions(query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        let ids = memorySuggestions.map(\.id)
        guard !ids.isEmpty, !memoryReviewingSuggestions, let client else { return }
        memoryReviewingSuggestions = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryReviewingSuggestions = false }
            for id in ids {
                _ = try? await client.approveMemorySuggestion(id: id)
            }
            self.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
            self.refreshMemoryActivity()
        }
    }

    func dismissAllMemorySuggestions() {
        let ids = memorySuggestions.map(\.id)
        guard !ids.isEmpty, !memoryReviewingSuggestions, let client else { return }
        memoryReviewingSuggestions = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryReviewingSuggestions = false }
            for id in ids {
                _ = try? await client.dismissMemorySuggestion(id: id)
            }
            self.refreshMemorySuggestions()
            self.refreshMemoryActivity()
        }
    }

    // Add a manual memory, then reload the current review/search view.
    func createMemory(kind: String, text: String, query: String = "", kindFilter: String? = nil, sourceKind: String? = nil) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let client else { return }
        Task { [weak self] in
            _ = try? await client.createMemory(kind: kind, text: trimmed)
            self?.refreshMemories(query: query, kind: kindFilter, sourceKind: sourceKind)
        }
    }

    // Forget one memory, then refresh the list.
    func forgetMemory(_ id: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.forgetMemory(id: id)
            self?.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
        }
    }

    // Correct one memory, then reload the current review/search view so filters remain honest.
    func updateMemory(_ id: String, kind: String, text: String, query: String = "", kindFilter: String? = nil, sourceKind: String? = nil) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let client else { return }
        Task { [weak self] in
            _ = try? await client.updateMemory(id: id, kind: kind, text: trimmed)
            self?.refreshMemories(query: query, kind: kindFilter, sourceKind: sourceKind)
        }
    }

    // Forget every memory learned from one source conversation/run, then refresh the current list.
    func forgetMemorySource(_ source: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        let cleanSource = source.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSource.isEmpty, let client else { return }
        Task { [weak self] in
            _ = try? await client.forgetMemorySource(cleanSource)
            self?.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
        }
    }

    // Load the artifacts library, for the artifacts page.
    func refreshArtifacts() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.artifacts = (try? await client.listArtifacts()) ?? []
        }
    }

    // Forget an artifact, then refresh the library.
    func forgetArtifact(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.deleteArtifact(id: id)
            self?.refreshArtifacts()
        }
    }

    // Open an artifact from the library: open the conversation that made it, then load it into its Canvas.
    func openArtifact(_ summary: ArtifactSummary) {
        openSession(id: summary.sessionId)
        openThread?.loadArtifact(id: summary.id)
    }

    // Load saved recipes, for the Recipes tab.
    func refreshRecipes() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.recipes = (try? await client.listRecipes()) ?? []
        }
    }

    // Turn an existing conversation into a repeatable recipe. The daemon derives the prompt and step
    // summary from the session log; this action never grants extra permissions by itself.
    func saveRecipe(sessionId: String, name: String?) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.createRecipe(sessionId: sessionId, name: name)
            self?.refreshRecipes()
        }
    }

    // Run a recipe into a fresh conversation and open it immediately.
    func runRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let sessionId = try? await client.runRecipe(id: recipe.id) else { return }
            self.openSession(id: sessionId)
            self.refreshRecipes()
            self.refreshSessions()
        }
    }

    func activateRecipe(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.activateRecipe(id: id)
            self?.refreshRecipes()
        }
    }

    func copyRecipeShare(_ recipe: RecipeSummary) {
        guard let client else { return }
        Task {
            guard let text = try? await client.exportRecipe(id: recipe.id) else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        }
    }

    func scheduleRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(id: recipe.id)
            self?.refreshAutonomyReview()
        }
    }

    func scheduleActionRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive, recipe.isPreapproved, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(id: recipe.id, mode: "act")
            self?.refreshAutonomyReview()
        }
    }

    func scheduleRecipeOnFile(_ recipe: RecipeSummary, path: String, actionMode: Bool = false) {
        let cleanPath = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanPath.isEmpty else { return }
        guard recipe.isActive, !actionMode || recipe.isPreapproved, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(
                id: recipe.id,
                cadence: "manual",
                mode: actionMode ? "act" : "prepare",
                triggerKind: "file_change",
                triggerPath: cleanPath
            )
            self?.refreshAutonomyReview()
        }
    }

    func scheduleRecipeOnAppEvent(_ recipe: RecipeSummary, event: String, actionMode: Bool = false) {
        let cleanEvent = event.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEvent.isEmpty else { return }
        guard recipe.isActive, !actionMode || recipe.isPreapproved, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(
                id: recipe.id,
                cadence: "manual",
                mode: actionMode ? "act" : "prepare",
                triggerKind: "app_event",
                triggerPath: cleanEvent
            )
            self?.refreshAutonomyReview()
        }
    }

    func preapproveRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive, let client else { return }
        Task { [weak self] in
            _ = try? await client.preapproveRecipe(id: recipe.id, enabled: !recipe.isPreapproved)
            self?.refreshRecipes()
        }
    }

    func deleteRecipe(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.deleteRecipe(id: id)
            self?.refreshRecipes()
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

    // Create a project with the full set of fields from the editor (a code project when a folder is
    // given), then refresh so it appears in the sidebar.
    func createProject(name: String, color: String? = nil, instructions: String = "", folder: String? = nil, branch: String? = nil) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.createProject(name: trimmed, color: color, instructions: instructions, folder: folder, branch: branch)
            self?.refreshProjects()
        }
    }

    // Save edits to a project (name / color / instructions / folder / branch), then refresh the sidebar.
    // A nil folder un-codes the project (a plain context project again).
    func updateProject(id: String, name: String, color: String, instructions: String, folder: String?, branch: String?) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.updateProject(
                id: id, name: trimmed, color: color, instructions: instructions, folder: folder, branch: branch
            )
            self?.refreshProjects()
        }
    }

    // Persist a new sidebar order (drag to reorder). The daemon returns the canonical ordering.
    func reorderProjects(_ orderedIds: [String]) {
        guard let client else { return }
        Task { [weak self] in
            let updated = (try? await client.reorderProjects(orderedIds: orderedIds)) ?? []
            if !updated.isEmpty { self?.projects = updated }
        }
    }

    func toggleProject(_ id: String) {
        if collapsedProjects.contains(id) { collapsedProjects.remove(id) } else { collapsedProjects.insert(id) }
    }

    // Drag-reorder: move one project to just before another, updating the sidebar immediately and
    // persisting the new order (the daemon returns the canonical ordering).
    func moveProject(_ draggedId: String, before targetId: String) {
        var ordered = projects
        guard let from = ordered.firstIndex(where: { $0.id == draggedId }) else { return }
        let dragged = ordered.remove(at: from)
        guard let insertAt = ordered.firstIndex(where: { $0.id == targetId }) else { return }
        ordered.insert(dragged, at: insertAt)
        projects = ordered
        reorderProjects(ordered.map { $0.id })
    }

    // Start a fresh conversation, optionally filed under a project (the "+ new chat" controls). The
    // session is assigned before the user types, so its first turn already carries the project's
    // instructions. A nil projectId is a loose chat.
    func newChat(projectId: String?) {
        connectIfNeeded()
        guard let client else { return }
        let sessionId = "mac-\(UUID().uuidString)"
        if let projectId {
            Task { try? await client.assignSession(sessionId: sessionId, projectId: projectId) }
        }
        let thread = ThreadViewModel(
            title: "New conversation",
            sessionId: sessionId,
            client: client,
            projectId: projectId,
            isNew: true
        )
        thread.startStream()
        openThread = thread
    }

    // Conversations filed under a given project, newest first (sessions arrive pre-sorted).
    func chats(in projectId: String) -> [SessionSummary] {
        sessions.filter { $0.projectId == projectId }
    }

    func moveChat(_ sessionId: String, projectId: String?) {
        guard let client else { return }
        if let index = sessions.firstIndex(where: { $0.id == sessionId }) {
            sessions[index].projectId = projectId
        }
        if openThread?.sessionId == sessionId { openThread?.projectId = projectId }
        Task { [weak self] in
            try? await client.assignSession(sessionId: sessionId, projectId: projectId)
            self?.refreshSessions()
        }
    }

    // Conversations not filed under any project.
    var looseChats: [SessionSummary] {
        sessions.filter { $0.projectId == nil }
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

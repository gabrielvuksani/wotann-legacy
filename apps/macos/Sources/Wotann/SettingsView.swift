import AppKit
import SwiftUI
import UniformTypeIdentifiers

private let goalCadenceChoices: [(value: String, title: String)] = [
    ("daily", "Daily"),
    ("weekdays", "Weekdays"),
    ("weekends", "Weekends"),
    ("weekly", "Weekly"),
    ("manual", "Manual"),
]

struct SettingsView: View {
    @Bindable var app: AppModel
    @AppStorage(MacAppearance.storageKey) private var appearanceRaw = MacAppearance.defaultRaw
    @AppStorage(ThemePack.storageKey) private var themePackRaw = ThemePack.nightfall.rawValue
    @State private var goalTitle = ""
    @State private var goalPrompt = ""
    @State private var goalMode = "prepare"
    @State private var goalCadence = "daily"
    @State private var goalTriggerKind = "schedule"
    @State private var goalTriggerPath = ""
    @State private var browserHost = ""
    @State private var mcpAddPresented = false
    @State private var mcpAddName = ""
    @State private var mcpAddCommand = ""
    @State private var mcpAddUrl = ""
    @State private var mcpAddArgs = ""
    @State private var mcpAddEnv = ""
    @State private var apiKeyPresented = false
    @State private var apiKeyProvider = "openai-compatible"
    @State private var apiKeyValue = ""
    @State private var apiKeyModel = ""
    @State private var apiKeyBaseUrl = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                appearanceControls
                modelProviderSection
                permissionsSection
                browserAllowlistControls
                mcpServersSection
                memoryPrivacyControls
                chatImportControls
                autonomyControls
                goalsSection
                goalRunsSection
                journalSection
                improvementSection
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .onAppear {
            app.refreshAutonomyReview()
            app.checkMacPermissions()
            app.refreshPowerStatus()
            app.refreshScheduledWake()
        }
        .refreshable {
            app.refreshAutonomyReview()
            app.checkMacPermissions()
            app.refreshPowerStatus()
            app.refreshScheduledWake()
        }
        .sheet(isPresented: $mcpAddPresented) {
            McpAddServerSheet(
                name: $mcpAddName,
                command: $mcpAddCommand,
                url: $mcpAddUrl,
                args: $mcpAddArgs,
                env: $mcpAddEnv
            ) { checkAfterInstall in
                app.installMcpServer(
                    name: mcpAddName,
                    command: mcpAddCommand,
                    url: mcpAddUrl,
                    argsText: mcpAddArgs,
                    envText: mcpAddEnv,
                    checkAfterInstall: checkAfterInstall
                )
                mcpAddPresented = false
                mcpAddName = ""
                mcpAddCommand = ""
                mcpAddUrl = ""
                mcpAddArgs = ""
                mcpAddEnv = ""
            }
        }
        .sheet(isPresented: $apiKeyPresented) {
            ApiKeySheet(
                provider: $apiKeyProvider,
                apiKey: $apiKeyValue,
                model: $apiKeyModel,
                baseUrl: $apiKeyBaseUrl
            ) {
                let model = apiKeyModel.trimmingCharacters(in: .whitespacesAndNewlines)
                let base = apiKeyBaseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
                app.useApiKey(
                    provider: apiKeyProvider,
                    apiKey: apiKeyValue.trimmingCharacters(in: .whitespacesAndNewlines),
                    model: model.isEmpty ? nil : model,
                    baseUrl: base.isEmpty ? nil : base
                )
                apiKeyPresented = false
                apiKeyValue = "" // never keep a pasted secret in view state
            }
        }
    }

    // The advanced path: run on your own API key instead of the signed-in plan. The current status row
    // is honest about which provider and model actually serve turns right now.
    private var modelProviderSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Model provider")
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    Image(systemName: "key")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.ink2)
                        .frame(width: 18)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(app.auth?.label ?? "Not signed in")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(Theme.ink)
                        Text(app.auth?.detail ?? "Sign in with your AI plan to start.")
                            .font(.caption)
                            .foregroundStyle(Theme.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    if app.providerSwitching {
                        ProgressView().controlSize(.small)
                    }
                    Button("Use an API key...") { apiKeyPresented = true }
                        .buttonStyle(OutlineButtonStyle())
                        .disabled(app.providerSwitching)
                    if isApiKeyProviderActive {
                        Button("Use my plan instead") { app.usePlan() }
                            .buttonStyle(OutlineButtonStyle())
                            .disabled(app.providerSwitching)
                    }
                }
                if let error = app.providerSwitchError {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(Theme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                }
                // Saved-but-inactive providers: everything configured stays one tap away.
                let saved = app.configuredProviders.filter { !$0.active }
                if !saved.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(saved) { provider in
                            HStack(spacing: 8) {
                                Text(provider.displayName)
                                    .font(.system(size: 12.5, weight: .medium))
                                    .foregroundStyle(Theme.ink2)
                                if let model = provider.model {
                                    Text(model)
                                        .font(.caption)
                                        .foregroundStyle(Theme.ink3)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                                Spacer()
                                Button("Use") { app.switchProvider(kind: provider.kind) }
                                    .buttonStyle(OutlineButtonStyle())
                                    .disabled(app.providerSwitching)
                                if provider.removable {
                                    Button("Forget") { app.forgetProvider(kind: provider.kind) }
                                        .buttonStyle(OutlineButtonStyle())
                                        .disabled(app.providerSwitching)
                                }
                            }
                        }
                    }
                    .padding(.top, 2)
                }
                Text("Advanced: run Wotann on your own OpenAI, Google, or NVIDIA key - or a local model through LM Studio or Ollama. Everything you set up stays saved for one-tap switching, and keys never leave this Mac.")
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onAppear { app.loadProviders() }
    }

    private var isApiKeyProviderActive: Bool {
        ["openai-compatible", "gemini", "nvidia", "lmstudio", "ollama"].contains(app.auth?.provider ?? "")
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Settings")
                .font(Theme.display(29, .bold)).tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("Autonomy is local to this Mac. Review what changed, then undo or activate anything before trusting it.")
                .font(.system(size: 15)).foregroundStyle(Theme.ink2)
        }
    }

    private var autonomyControls: some View {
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
                    SettingTitle(symbol: "moon", title: "Scheduled effort", value: "\(app.autonomySettings.nightBudget) steps")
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

    private var appearanceControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Appearance")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "circle.lefthalf.filled", title: "Theme", value: "\(selectedPack.title) \u{00B7} \(selectedAppearance.title)")
                HStack(spacing: 8) {
                    ForEach(MacAppearance.allCases) { option in
                        ModeButton(title: option.title, active: selectedAppearance == option) {
                            appearanceRaw = option.rawValue
                            MacAppearance.apply(rawValue: option.rawValue)
                        }
                    }
                }
                // The identity packs: each swatch previews its dark paper + accent in its own
                // display face. The whole app re-skins on click; the iPhone offers the same four.
                HStack(spacing: 8) {
                    ForEach(ThemePack.allCases) { pack in
                        Button {
                            themePackRaw = pack.rawValue
                        } label: {
                            HStack(spacing: 7) {
                                ZStack {
                                    Circle()
                                        .fill(Color(hex: pack.dark.paper))
                                        .frame(width: 16, height: 16)
                                        .overlay(Circle().strokeBorder(Theme.hair2, lineWidth: 0.5))
                                    Circle()
                                        .fill(Color(hex: pack.dark.accent))
                                        .frame(width: 7, height: 7)
                                }
                                Text(pack.title)
                                    .font(.system(size: 11.5, weight: .semibold, design: pack.display))
                                    .foregroundStyle(selectedPack == pack ? Theme.ink : Theme.ink3)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                selectedPack == pack ? AnyShapeStyle(Theme.accentSoft) : AnyShapeStyle(Color.clear),
                                in: RoundedRectangle(cornerRadius: Theme.Radius.button)
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: Theme.Radius.button)
                                    .strokeBorder(selectedPack == pack ? Theme.accent.opacity(0.4) : Theme.hair, lineWidth: 0.5)
                            )
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(pack.title) theme")
                    }
                }
            }
            .settingsCard()
        }
    }

    private var selectedAppearance: MacAppearance {
        MacAppearance(rawValue: appearanceRaw) ?? .dark
    }

    private var selectedPack: ThemePack {
        ThemePack(rawValue: themePackRaw) ?? .nightfall
    }

    private var permissionsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Permissions")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "hand.raised", title: "Mac access", value: app.macPermissionSummaryTitle)
                Text("Grant these once during setup. If macOS denies or forgets one, repair it here before asking Wotann to act on screen.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Button(action: { app.requestAllMacPermissionsFromOnboarding() }) {
                        Label("Ask all", systemImage: "checklist")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(InkButtonStyle())
                    Button(action: { app.checkMacPermissions() }) {
                        Label("Refresh", systemImage: "arrow.clockwise")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(OutlineButtonStyle())
                }
                Divider().overlay(Theme.hair)
                MacPermissionRepairRow(
                    symbol: "cursorarrow.click",
                    title: "Computer control",
                    note: "Accessibility",
                    ready: app.computerControlReady == true,
                    requesting: app.requestingComputerControl,
                    ask: { app.requestComputerControl() },
                    openSettings: { app.openMacPermissionSettings(.accessibility) }
                )
                MacPermissionRepairRow(
                    symbol: "eye",
                    title: "Screen vision",
                    note: "Screen Recording",
                    ready: app.screenRecordingReady == true,
                    requesting: app.requestingScreenRecording,
                    ask: { app.requestScreenRecording() },
                    openSettings: { app.openMacPermissionSettings(.screenRecording) }
                )
                MacPermissionRepairRow(
                    symbol: "app.badge",
                    title: "App actions & triggers",
                    note: app.appAutomationPermissionNote,
                    ready: app.appAutomationReady == true,
                    requesting: app.requestingAppAutomation,
                    ask: { app.requestAppAutomation() },
                    openSettings: { app.openMacPermissionSettings(.automation) }
                )
                MacPermissionRepairRow(
                    symbol: "bell",
                    title: "Notifications",
                    note: "Alerts when work is ready",
                    ready: app.notificationsReady == true,
                    requesting: app.requestingNotifications,
                    ask: { app.requestNotifications() },
                    openSettings: { app.openMacPermissionSettings(.notifications) }
                )
                MacPermissionRepairRow(
                    symbol: "waveform",
                    title: "Voice input",
                    note: "Microphone and Speech Recognition",
                    ready: app.voiceInputReady == true,
                    requesting: app.requestingVoiceInput,
                    ask: { app.requestVoiceInput() },
                    openSettings: { app.openMacPermissionSettings(.voiceInput) }
                )
            }
            .settingsCard()
        }
    }

    private var browserAllowlistControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Browser access")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "safari", title: "Allowed sites", value: app.browserAllowlist.summaryTitle)
                if !app.browserAllowlist.configured.isEmpty {
                    BrowserAccessNote(symbol: "lock.shield", title: "Built in", text: app.browserAllowlist.configuredTitle)
                }
                HStack(spacing: 8) {
                    TextField("example.com or https://example.com", text: $browserHost)
                        .font(.system(size: 12.5, design: .monospaced))
                        .textFieldStyle(.roundedBorder)
                        .onSubmit(addBrowserHost)
                    Button(action: addBrowserHost) {
                        Image(systemName: "plus")
                            .frame(width: 34)
                    }
                    .buttonStyle(InkButtonStyle())
                    .disabled(browserHost.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if let status = app.browserAllowlistStatus {
                    Text(status)
                        .font(.caption)
                        .foregroundStyle(status.hasPrefix("Could") ? Theme.danger : Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Divider().overlay(Theme.hair)
                if app.browserAllowlist.user.isEmpty {
                    Text("No added sites.")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.ink3)
                } else {
                    VStack(spacing: 8) {
                        ForEach(app.browserAllowlist.user, id: \.self) { host in
                            BrowserHostRow(host: host) {
                                app.removeBrowserAllowlistHost(host)
                            }
                        }
                    }
                }
            }
            .settingsCard()
        }
    }

    private var mcpServersSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Extensions")
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    SettingTitle(symbol: "puzzlepiece.extension", title: "MCP servers", value: mcpServersValue)
                    Spacer()
                    Button {
                        mcpAddPresented = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .buttonStyle(InkButtonStyle())
                }
                if app.mcpServers.isEmpty {
                    Text("No configured MCP servers found.")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    VStack(spacing: 8) {
                        ForEach(app.mcpServers) { server in
                            McpServerRow(
                                server: server,
                                probe: app.mcpProbeByServer[server.id],
                                status: app.mcpProbeStatusByServer[server.id],
                                checking: app.mcpCheckingServerIds.contains(server.id)
                            ) {
                                app.probeMcpServer(server)
                            }
                        }
                    }
                }
                if let status = app.mcpInstallStatus {
                    Text(status)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .settingsCard()
        }
    }

    private var mcpServersValue: String {
        if app.mcpServers.isEmpty { return "None" }
        return "\(app.mcpServers.count) configured"
    }

    private var memoryPrivacyControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Memory privacy")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "lock", title: "Learning", value: app.memoryPrivacy.learningTitle)
                SettingTitle(symbol: "calendar", title: "Retention", value: app.memoryPrivacy.retentionTitle)
                SettingTitle(symbol: "checklist", title: "Auto-capture", value: app.memoryPrivacy.captureTitle)
                SettingTitle(symbol: "desktopcomputer", title: "Storage", value: app.memoryPrivacy.storageTitle)
                SettingTitle(symbol: "icloud", title: "Sync", value: app.memoryPrivacy.syncTitle)
                HStack(spacing: 8) {
                    ModeButton(title: "Learning", active: app.memoryPrivacy.learningEnabled) {
                        app.updateMemoryPrivacy(learning: "on")
                    }
                    ModeButton(title: "Review", active: app.memoryPrivacy.learningReviewing) {
                        app.updateMemoryPrivacy(learning: "review")
                    }
                    ModeButton(title: "Paused", active: app.memoryPrivacy.learningPaused) {
                        app.updateMemoryPrivacy(learning: "off")
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        ModeButton(title: "About you", active: app.memoryPrivacy.captures("profile")) {
                            app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("profile"))
                        }
                        ModeButton(title: "Prefs", active: app.memoryPrivacy.captures("preference")) {
                            app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("preference"))
                        }
                    }
                    HStack(spacing: 8) {
                        ModeButton(title: "Facts", active: app.memoryPrivacy.captures("fact")) {
                            app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("fact"))
                        }
                        ModeButton(title: "Moments", active: app.memoryPrivacy.captures("episode")) {
                            app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("episode"))
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        ModeButton(title: "Forever", active: app.memoryPrivacy.retentionDays == nil) {
                            app.updateMemoryPrivacy(keepForever: true)
                        }
                        ModeButton(title: "1 year", active: app.memoryPrivacy.retentionDays == 365) {
                            app.updateMemoryPrivacy(retentionDays: 365)
                        }
                    }
                    HStack(spacing: 8) {
                        ModeButton(title: "90 days", active: app.memoryPrivacy.retentionDays == 90) {
                            app.updateMemoryPrivacy(retentionDays: 90)
                        }
                        ModeButton(title: "30 days", active: app.memoryPrivacy.retentionDays == 30) {
                            app.updateMemoryPrivacy(retentionDays: 30)
                        }
                    }
                }
            }
            .settingsCard()
        }
    }

    private var chatImportControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Chat history import")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "tray.and.arrow.down", title: "JSONL conversation", value: app.chatImportPreview?.statusTitle ?? "Choose file")
                HStack(spacing: 8) {
                    Button(action: chooseChatImportFile) {
                        Label(app.chatImportPath == nil ? "Choose file" : "Change file", systemImage: "doc.badge.plus")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(OutlineButtonStyle())
                    Button(action: { app.runChatImport() }) {
                        Label(app.chatImportBusy ? "Working" : "Import", systemImage: app.chatImportBusy ? "clock" : "square.and.arrow.down")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(InkButtonStyle())
                    .disabled(app.chatImportBusy || (app.chatImportPreview?.messageCount ?? 0) == 0)
                    .opacity((app.chatImportPreview?.messageCount ?? 0) == 0 ? 0.55 : 1)
                }
                if let path = app.chatImportPath {
                    BrowserAccessNote(symbol: "doc.text", title: "Selected", text: URL(fileURLWithPath: path).lastPathComponent)
                }
                if let preview = app.chatImportPreview {
                    ChatImportPreviewRow(preview: preview)
                }
                if let status = app.chatImportStatus {
                    HStack(spacing: 8) {
                        if app.chatImportBusy { ProgressView().controlSize(.small) }
                        Text(status)
                            .font(.caption)
                            .foregroundStyle(importStatusIsProblem(status) ? Theme.danger : Theme.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Divider().overlay(Theme.hair)
                SettingTitle(symbol: "folder.badge.plus", title: "Folder import", value: app.chatImportDirectoryPreview?.statusTitle ?? "Choose folder")
                HStack(spacing: 8) {
                    Button(action: chooseChatImportFolder) {
                        Label(app.chatImportDirectoryPath == nil ? "Choose folder" : "Change folder", systemImage: "folder")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(OutlineButtonStyle())
                    Button(action: { app.runChatImportDirectory() }) {
                        Label(app.chatImportDirectoryBusy ? "Working" : "Import all", systemImage: app.chatImportDirectoryBusy ? "clock" : "square.stack.3d.down.right")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(InkButtonStyle())
                    .disabled(app.chatImportDirectoryBusy || (app.chatImportDirectoryPreview?.importableCount ?? 0) == 0)
                    .opacity((app.chatImportDirectoryPreview?.importableCount ?? 0) == 0 ? 0.55 : 1)
                }
                if let path = app.chatImportDirectoryPath {
                    BrowserAccessNote(symbol: "folder", title: "Selected folder", text: URL(fileURLWithPath: path).lastPathComponent)
                }
                if let preview = app.chatImportDirectoryPreview {
                    ChatImportDirectoryPreviewRow(preview: preview)
                }
                if let status = app.chatImportDirectoryStatus {
                    HStack(spacing: 8) {
                        if app.chatImportDirectoryBusy { ProgressView().controlSize(.small) }
                        Text(status)
                            .font(.caption)
                            .foregroundStyle(importStatusIsProblem(status) ? Theme.danger : Theme.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .settingsCard()
        }
    }

    private var goalsSection: some View {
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

    private var goalRunsSection: some View {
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

    private func addBrowserHost() {
        let clean = browserHost.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        app.addBrowserAllowlistHost(clean)
        browserHost = ""
    }

    private func chooseChatImportFile() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Pick a Codex, Claude Code, Hermes, OpenClaw, or role/content JSONL conversation"
        if let jsonl = UTType(filenameExtension: "jsonl") {
            panel.allowedContentTypes = [jsonl]
        }
        if panel.runModal() == .OK, let url = panel.url {
            app.previewChatImport(path: url.path)
        }
    }

    private func chooseChatImportFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Pick a folder of Codex, Claude Code, Hermes, OpenClaw, or role/content JSONL conversations"
        if panel.runModal() == .OK, let url = panel.url {
            app.previewChatImportDirectory(path: url.path)
        }
    }

    private func importStatusIsProblem(_ status: String) -> Bool {
        let lower = status.lowercased()
        return lower.hasPrefix("could not") || lower.hasPrefix("no messages") || lower.hasPrefix("no importable")
    }

    private func resetGoalComposer() {
        goalTitle = ""
        goalPrompt = ""
        goalMode = "prepare"
        goalCadence = "daily"
        goalTriggerKind = "schedule"
        goalTriggerPath = ""
    }

    private var journalSection: some View {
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

    private var improvementSection: some View {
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

    private var hourLabel: String {
        let hour = app.autonomySettings.hourLocal
        let suffix = hour < 12 ? "AM" : "PM"
        let face = hour % 12 == 0 ? 12 : hour % 12
        return "\(face):00 \(suffix)"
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

private struct MacPermissionRepairRow: View {
    let symbol: String
    let title: String
    let note: String
    let ready: Bool
    let requesting: Bool
    let ask: () -> Void
    let openSettings: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8)
                    .fill(ready ? Theme.accentSoft : Theme.surface2)
                Image(systemName: ready ? "checkmark" : symbol)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(ready ? Theme.ok : Theme.ink2)
            }
            .frame(width: 32, height: 32)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 7) {
                    Text(title)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(statusTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(ready ? Theme.ok : Theme.ink3)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(ready ? Theme.accentSoft : Theme.surface2, in: Capsule())
                }
                Text(note)
                    .font(.system(size: 12.2))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            if !ready {
                Button(action: ask) {
                    Label(requesting ? "Waiting" : "Ask", systemImage: requesting ? "clock" : "arrow.up.right")
                }
                .buttonStyle(OutlineButtonStyle())
                .disabled(requesting)
            }
            Button(action: openSettings) {
                Image(systemName: "gearshape")
                    .frame(width: 30)
            }
            .buttonStyle(OutlineButtonStyle())
            .help("Open System Settings")
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private var statusTitle: String {
        if ready { return "Allowed" }
        if requesting { return "Waiting" }
        return "Needed"
    }
}

private struct BrowserAccessNote: View {
    let symbol: String
    let title: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13))
                .foregroundStyle(Theme.ink2)
                .frame(width: 18)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                Text(text)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}

private struct BrowserHostRow: View {
    let host: String
    let remove: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "globe")
                .font(.system(size: 13))
                .foregroundStyle(Theme.ink2)
                .frame(width: 18)
            Text(host)
                .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(role: .destructive, action: remove) {
                Image(systemName: "trash")
                    .frame(width: 30)
            }
            .buttonStyle(OutlineButtonStyle())
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct ApiKeySheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var provider: String
    @Binding var apiKey: String
    @Binding var model: String
    @Binding var baseUrl: String
    let onSave: () -> Void

    private static let providers: [(value: String, title: String)] = [
        ("openai-compatible", "OpenAI"),
        ("gemini", "Google"),
        ("nvidia", "NVIDIA"),
        ("lmstudio", "LM Studio"),
        ("ollama", "Ollama"),
    ]

    private var isLocal: Bool { provider == "lmstudio" || provider == "ollama" }

    private var canSave: Bool {
        isLocal || apiKey.trimmingCharacters(in: .whitespacesAndNewlines).count >= 8
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(isLocal ? "Use a local model" : "Use an API key")
                    .font(Theme.display(18, .bold))
                    .foregroundStyle(Theme.ink)
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink3)
            }
            Picker("Provider", selection: $provider) {
                ForEach(Self.providers, id: \.value) { choice in
                    Text(choice.title).tag(choice.value)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            if !isLocal {
                SecureField("API key", text: $apiKey)
                    .textFieldStyle(.roundedBorder)
            }
            TextField(isLocal ? "Model (optional - the server's first model otherwise)" : "Model (optional - the provider's default otherwise)", text: $model)
                .textFieldStyle(.roundedBorder)
            TextField(isLocal ? "Base URL (optional - for a non-default port)" : "Base URL (optional - for gateways and local servers)", text: $baseUrl)
                .textFieldStyle(.roundedBorder)
            Text(isLocal
                ? "Runs entirely on this Mac through \(provider == "lmstudio" ? "LM Studio" : "Ollama") - keep it open with a model loaded. Nothing leaves your computer."
                : "The key is stored only on this Mac (owner-only file) and used directly against the provider. Switch back anytime with \"Use my plan instead\".")
                .font(.caption)
                .foregroundStyle(Theme.ink3)
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button(isLocal ? "Use this server" : "Use this key") {
                    onSave()
                    dismiss()
                }
                .buttonStyle(InkButtonStyle())
                .disabled(!canSave)
            }
        }
        .padding(18)
        .frame(width: 430)
        .background(Theme.paper)
    }
}

private struct McpAddServerSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var name: String
    @Binding var command: String
    @Binding var url: String
    @Binding var args: String
    @Binding var env: String
    let onSave: (_ checkAfterInstall: Bool) -> Void

    private var canSave: Bool {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasCommand = !command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasUrl = !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return !cleanName.isEmpty && hasCommand != hasUrl
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Add MCP Server")
                    .font(Theme.display(18, .bold))
                    .foregroundStyle(Theme.ink)
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink3)
            }
            TextField("Name, e.g. linear", text: $name)
                .textFieldStyle(.roundedBorder)
            TextField("Command, e.g. npx", text: $command)
                .textFieldStyle(.roundedBorder)
            TextField("URL, e.g. https://example.com/mcp", text: $url)
                .textFieldStyle(.roundedBorder)
            TextEditor(text: $args)
                .font(.system(size: 12, design: .monospaced))
                .frame(minHeight: 58)
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.hair, lineWidth: 0.5))
            Text("Args can be one per line, or one shell-style line with quotes.")
                .font(.caption)
                .foregroundStyle(Theme.ink3)
                .fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $env)
                .font(.system(size: 12, design: .monospaced))
                .frame(minHeight: 74)
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.hair, lineWidth: 0.5))
            Text("Env lines are KEY=value. Wotann writes only its own MCP config, redacts env values in review, then you can check tools before using it.")
                .font(.caption)
                .foregroundStyle(Theme.ink3)
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button("Add server") {
                    onSave(false)
                    dismiss()
                }
                .buttonStyle(OutlineButtonStyle())
                .disabled(!canSave)
                Button("Add & Check") {
                    onSave(true)
                    dismiss()
                }
                .buttonStyle(InkButtonStyle())
                .disabled(!canSave)
            }
        }
        .padding(18)
        .frame(width: 430)
        .background(Theme.paper)
    }
}

private struct McpServerRow: View {
    let server: McpServerInfo
    let probe: McpServerProbe?
    let status: String?
    let checking: Bool
    let onProbe: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: server.disabled ? "pause.circle" : "puzzlepiece.extension")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(server.disabled ? Theme.ink3 : Theme.ink2)
                .frame(width: 18)
            VStack(alignment: .leading, spacing: 5) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(server.name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(server.statusTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(server.disabled ? Theme.ink3 : Theme.ink2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Theme.surface, in: Capsule())
                }
                Text(server.targetTitle)
                    .font(.system(size: 12.2, weight: .medium, design: .monospaced))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.sourceTitle)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.riskTitle)
                    .font(.caption)
                    .foregroundStyle(server.riskLevel == "high" ? Theme.danger : Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                McpReviewBadges(server: server)
                if !server.envKeys.isEmpty {
                    Text("\(server.envKeys.joined(separator: ", ")) values redacted")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    Button {
                        onProbe()
                    } label: {
                        Label(checking ? "Checking" : "Check tools", systemImage: checking ? "hourglass" : "checkmark.seal")
                    }
                    .buttonStyle(InkButtonStyle())
                    .disabled(checking || server.disabled || server.transport == "unknown")
                    if let status {
                        Text(status)
                            .font(.caption)
                            .foregroundStyle(status.hasPrefix("Could") ? Theme.danger : Theme.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let probe {
                    Text(probe.boundary)
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct McpReviewBadges: View {
    let server: McpServerInfo

    private var badges: [String] {
        var values = [server.transport.uppercased(), server.sourceLabel]
        values.append(contentsOf: server.riskReasons.prefix(4))
        if !server.envKeys.isEmpty { values.append("Env redacted") }
        return values
    }

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 92), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
            ForEach(badges, id: \.self) { badge in
                Text(badge)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(server.riskLevel == "high" ? Theme.danger : Theme.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.78)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 4)
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
            }
        }
        .padding(.top, 2)
    }
}

private struct ChatImportPreviewRow: View {
    let preview: ChatImportPreview

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8)
                    .fill(preview.messageCount > 0 ? Theme.accentSoft : Theme.surface2)
                Image(systemName: preview.messageCount > 0 ? "bubble.left.and.bubble.right" : "exclamationmark.triangle")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(preview.messageCount > 0 ? Theme.accent : Theme.ink3)
            }
            .frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(preview.sourceTitle)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(preview.detailTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(Theme.ink3)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Theme.surface, in: Capsule())
                }
                Text(preview.firstPromptPreview)
                    .font(.system(size: 12.3))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                if !footer.isEmpty {
                    Text(footer)
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private var footer: String {
        var parts: [String] = [preview.countTitle]
        if let originalId = preview.originalId, !originalId.isEmpty {
            parts.append("source \(String(originalId.prefix(10)))")
        }
        if let last = preview.lastActivity {
            let rel = shortRelative(last)
            if !rel.isEmpty { parts.append(rel) }
        }
        return parts.joined(separator: " \u{00B7} ")
    }
}

private struct ChatImportDirectoryPreviewRow: View {
    let preview: ChatImportDirectoryPreview

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(preview.importableCount > 0 ? Theme.accentSoft : Theme.surface2)
                    Image(systemName: preview.importableCount > 0 ? "folder.badge.gearshape" : "exclamationmark.triangle")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(preview.importableCount > 0 ? Theme.accent : Theme.ink3)
                }
                .frame(width: 34, height: 34)
                VStack(alignment: .leading, spacing: 5) {
                    Text(preview.statusTitle)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(preview.detailTitle)
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            ForEach(Array(preview.previews.prefix(3).enumerated()), id: \.element.sessionId) { _, item in
                HStack(spacing: 8) {
                    Image(systemName: item.messageCount > 0 ? "bubble.left.and.bubble.right" : "circle.slash")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(item.messageCount > 0 ? Theme.accent : Theme.ink3)
                        .frame(width: 18)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.firstPromptPreview)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Theme.ink2)
                            .lineLimit(2)
                        Text(item.detailTitle)
                            .font(.system(size: 10.5))
                            .foregroundStyle(Theme.ink3)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct SettingTitle: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Theme.ink2).frame(width: 18)
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.ink2)
            Spacer()
            Text(value).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink)
        }
    }
}

private struct ModeButton: View {
    let title: String
    let active: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(active ? Theme.onInk : Theme.ink2)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
                .background(active ? Theme.ink : Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

private struct ReviewCard: View {
    let symbol: String
    let title: String
    let text: String
    let foot: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.accentSoft)
                    Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Theme.accent)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 5) {
                    Text(title)
                        .font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.ink)
                    Text(text)
                        .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                        .lineLimit(4).fixedSize(horizontal: false, vertical: true)
                    if !foot.isEmpty {
                        Text(foot).font(.caption).foregroundStyle(Theme.ink3)
                    }
                }
                Spacer(minLength: 0)
            }
            if let actionTitle, let action {
                Button(action: action) {
                    Label(actionTitle, systemImage: "arrow.uturn.backward")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
            }
        }
        .settingsCard()
    }
}

private struct BriefingMetric: View {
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

private struct BriefingGoalRow: View {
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

private struct BriefingRunRow: View {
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

private struct GoalCard: View {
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

private struct GoalRunCard: View {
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

private extension View {
    func settingsCard() -> some View {
        self
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

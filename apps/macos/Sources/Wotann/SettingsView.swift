import AppKit
import SwiftUI
import UniformTypeIdentifiers

let goalCadenceChoices: [(value: String, title: String)] = [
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
    @State var goalTitle = ""
    @State var goalPrompt = ""
    @State var goalMode = "prepare"
    @State var goalCadence = "daily"
    @State var goalTriggerKind = "schedule"
    @State var goalTriggerPath = ""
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
                capabilitiesSection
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
            app.loadTools()
        }
        .refreshable {
            app.refreshAutonomyReview()
            app.checkMacPermissions()
            app.refreshPowerStatus()
            app.refreshScheduledWake()
            app.loadTools()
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

}

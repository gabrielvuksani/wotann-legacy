import SwiftUI

private let goalCadenceChoices: [(value: String, title: String)] = [
    ("daily", "Daily"),
    ("weekdays", "Weekdays"),
    ("weekends", "Weekends"),
    ("weekly", "Weekly"),
    ("manual", "Manual"),
]

struct SettingsView: View {
    @Environment(AppModel.self) private var app
    @Environment(AppLock.self) private var appLock
    let openThread: ThreadOpenAction
    @State private var goalTitle = ""
    @State private var goalPrompt = ""
    @State private var goalMode = "prepare"
    @State private var goalCadence = "daily"
    @State private var goalTriggerKind = "schedule"
    @State private var goalTriggerPath = ""
    @State private var browserHost = ""
    @State private var chatImportPath = ""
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

    // Settings used to be one ~15-card scroll; the calm top level keeps the two
    // glance-and-set controls inline and pushes everything deep onto focused subpages.
    var body: some View {
        VStack(spacing: 0) {
            ScreenHeader(title: "Settings")
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    appearanceControl
                    appLockControl
                    IPhoneAccessRepairCard()
                    awayModeControl
                    settingsLink("cpu", "Models & providers", value: nil) {
                        settingsPage("Models & providers") { modelProviderControl }
                    }
                    settingsLink("sparkles", "Autonomy", value: autonomyModeLabel) {
                        autonomyPage
                    }
                    settingsLink("bookmark", "Memory & privacy", value: nil) {
                        settingsPage("Memory & privacy") { memoryPrivacyControl }
                    }
                    settingsLink("globe", "Web access", value: nil) {
                        settingsPage("Web access") { browserAllowlistControl }
                    }
                    settingsLink("wrench.and.screwdriver", "Tools & MCP servers", value: mcpSummary) {
                        settingsPage("Tools & MCP servers") { mcpServersControl }
                    }
                    settingsLink("square.and.arrow.down", "Import chats", value: nil) {
                        settingsPage("Import chats") { chatImportControl }
                    }
                }
                .padding(.horizontal, 18).padding(.top, 4).padding(.bottom, 36)
            }
        }
        .background(Ink.paper)
        .sheet(isPresented: $mcpAddPresented) {
            McpAddServerSheet(
                name: $mcpAddName,
                command: $mcpAddCommand,
                url: $mcpAddUrl,
                args: $mcpAddArgs,
                env: $mcpAddEnv
            ) { checkAfterInstall in
                Task {
                    await app.installMcpServer(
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
        }
    }

    private var autonomyModeLabel: String {
        let mode = app.autonomySettings.mode
        return mode == "off" ? "Off" : mode.prefix(1).uppercased() + mode.dropFirst()
    }

    private var mcpSummary: String? {
        app.mcpServers.isEmpty ? nil : "\(app.mcpServers.count)"
    }

    // One focused subpage: the existing control(s), unchanged, on their own calm screen.
    private func settingsPage<Content: View>(_ title: String, @ViewBuilder content: @escaping () -> Content) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12, content: content)
                .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 36)
        }
        .background(Ink.paper)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var autonomyPage: some View {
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
                title: "Scheduled effort",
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

    // A navigation row to one settings subpage: icon, name, current value at a glance.
    private func settingsLink<Destination: View>(
        _ symbol: String,
        _ title: String,
        value: String?,
        @ViewBuilder destination: @escaping () -> Destination
    ) -> some View {
        NavigationLink {
            destination()
        } label: {
            HStack(spacing: 10) {
                Image(systemName: symbol)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 22)
                Text(title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.ink)
                Spacer(minLength: 8)
                if let value {
                    Text(value).font(.system(size: 12)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
            }
            .padding(.horizontal, 13).padding(.vertical, 13)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(TouchButton())
    }

    private var hourLabel: String {
        let hour = app.autonomySettings.hourLocal
        let suffix = hour < 12 ? "AM" : "PM"
        let face = hour % 12 == 0 ? 12 : hour % 12
        return "\(face):00 \(suffix)"
    }

    private var appearanceControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "circle.lefthalf.filled", title: "Appearance", value: "\(app.themePack.label) \u{00B7} \(app.appearance.label)")
            HStack(spacing: 6) {
                ForEach(AppModel.Appearance.allCases) { option in
                    Button { app.appearance = option } label: {
                        Text(option.label)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(app.appearance == option ? Ink.onInk : Ink.ink2)
                            .frame(maxWidth: .infinity).padding(.vertical, 9)
                            .background(app.appearance == option ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }
            }
            // The identity packs: each swatch previews its dark paper + accent, in its own display
            // face, so the choice reads before it is made. The whole app re-skins on tap.
            HStack(spacing: 6) {
                ForEach(ThemePack.allCases) { pack in
                    Button {
                        Tactile.selection()
                        app.themePack = pack
                    } label: {
                        VStack(spacing: 5) {
                            ZStack {
                                Circle()
                                    .fill(Color(hex: pack.dark.paper))
                                    .frame(width: 26, height: 26)
                                    .overlay(Circle().stroke(Ink.hair2, lineWidth: 0.5))
                                Circle()
                                    .fill(Color(hex: pack.dark.accent))
                                    .frame(width: 10, height: 10)
                            }
                            Text(pack.label)
                                .font(.system(size: 10.5, weight: .semibold, design: pack.display))
                                .foregroundStyle(app.themePack == pack ? Ink.ink : Ink.ink3)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 7)
                        .background(app.themePack == pack ? AnyShapeStyle(Ink.sunk) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(app.themePack == pack ? Ink.clayLine : Color.clear, lineWidth: 1))
                    }
                    .buttonStyle(TouchButton())
                    .accessibilityLabel("\(pack.label) theme")
                }
            }
        }
        .settingCard()
    }

    private var memoryPrivacyControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "lock", title: "Memory privacy", value: app.memoryPrivacy.learningTitle)
            SettingTitle(symbol: "calendar", title: "Retention", value: app.memoryPrivacy.retentionTitle)
            SettingTitle(symbol: "checklist", title: "Auto-capture", value: app.memoryPrivacy.captureTitle)
            SettingTitle(symbol: "desktopcomputer", title: "Storage", value: app.memoryPrivacy.storageTitle)
            SettingTitle(symbol: "icloud", title: "Sync", value: app.memoryPrivacy.syncTitle)
            HStack(spacing: 6) {
                ModeButton(title: "Learning", active: app.memoryPrivacy.learningEnabled) {
                    Task { await app.updateMemoryPrivacy(learning: "on") }
                }
                ModeButton(title: "Review", active: app.memoryPrivacy.learningReviewing) {
                    Task { await app.updateMemoryPrivacy(learning: "review") }
                }
                ModeButton(title: "Paused", active: app.memoryPrivacy.learningPaused) {
                    Task { await app.updateMemoryPrivacy(learning: "off") }
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    ModeButton(title: "About you", active: app.memoryPrivacy.captures("profile")) {
                        Task { await app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("profile")) }
                    }
                    ModeButton(title: "Prefs", active: app.memoryPrivacy.captures("preference")) {
                        Task { await app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("preference")) }
                    }
                }
                HStack(spacing: 6) {
                    ModeButton(title: "Facts", active: app.memoryPrivacy.captures("fact")) {
                        Task { await app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("fact")) }
                    }
                    ModeButton(title: "Moments", active: app.memoryPrivacy.captures("episode")) {
                        Task { await app.updateMemoryPrivacy(captureKinds: app.memoryPrivacy.toggledCaptureKinds("episode")) }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    ModeButton(title: "Forever", active: app.memoryPrivacy.retentionDays == nil) {
                        Task { await app.updateMemoryPrivacy(keepForever: true) }
                    }
                    ModeButton(title: "1 year", active: app.memoryPrivacy.retentionDays == 365) {
                        Task { await app.updateMemoryPrivacy(retentionDays: 365) }
                    }
                }
                HStack(spacing: 6) {
                    ModeButton(title: "90 days", active: app.memoryPrivacy.retentionDays == 90) {
                        Task { await app.updateMemoryPrivacy(retentionDays: 90) }
                    }
                    ModeButton(title: "30 days", active: app.memoryPrivacy.retentionDays == 30) {
                        Task { await app.updateMemoryPrivacy(retentionDays: 30) }
                    }
                }
            }
        }
        .settingCard()
    }

    private var awayModeControl: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(
                get: { app.awayModeEnabled },
                set: { app.awayModeEnabled = $0 }
            )) {
                SettingTitle(
                    symbol: "iphone.radiowaves.left.and.right",
                    title: "Away Mode",
                    value: app.awayModeEnabled
                        ? (app.awayProviderCount > 0
                            ? "\(app.awayProviderCount) provider\(app.awayProviderCount == 1 ? "" : "s") ready"
                            : "Waiting for sync")
                        : "Off"
                )
            }
            .tint(Ink.clay)
            Text("When your Mac is unreachable, chat keeps working directly from this iPhone using provider keys synced securely over your pairing link. Turning this off removes the keys from this phone.")
                .font(.system(size: 12))
                .foregroundStyle(Ink.ink3)
        }
        .settingCard()
    }

    private var appLockControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "faceid", title: "Face ID", value: appLock.statusTitle)
            HStack(spacing: 6) {
                ModeButton(title: "Off", active: !appLock.isEnabled) {
                    Task { await appLock.setEnabled(false) }
                }
                ModeButton(title: "On", active: appLock.isEnabled) {
                    Task { await appLock.setEnabled(true) }
                }
                .disabled((!appLock.canEnable && !appLock.isEnabled) || appLock.isAuthenticating)
                .opacity((!appLock.canEnable && !appLock.isEnabled) ? 0.45 : 1)
            }
            Text(appLock.settingsDetail)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(appLock.canEnable ? Ink.ink3 : Ink.clayInk)
                .lineLimit(2)
        }
        .settingCard()
        .task { appLock.refreshAvailability() }
    }

    // The advanced path: run the Mac's engine on your own API key instead of the signed-in plan. The
    // status line is honest about which provider and model actually serve turns right now.
    private var modelProviderControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "key", title: "Model provider", value: app.auth?.label ?? "Not signed in")
            Text(app.auth?.detail ?? "Sign in on your Mac to start.")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                ModeButton(title: "Use an API key", active: false) { apiKeyPresented = true }
                if isApiKeyProviderActive {
                    ModeButton(title: "Use my plan", active: false) { app.usePlanOnMac() }
                }
            }
            .disabled(app.providerSwitching)
            .opacity(app.providerSwitching ? 0.45 : 1)
            // Saved-but-inactive providers on the Mac: everything configured stays one tap away.
            let saved = app.configuredProviders.filter { !$0.active }
            if !saved.isEmpty {
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(saved) { provider in
                        HStack(spacing: 7) {
                            Text(provider.displayName)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Ink.ink2)
                            if let model = provider.model {
                                Text(model)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Ink.ink3)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                            Spacer()
                            ModeButton(title: "Use", active: false) { app.switchProviderOnMac(kind: provider.kind) }
                            if provider.removable {
                                ModeButton(title: "Forget", active: false) { app.forgetProviderOnMac(kind: provider.kind) }
                            }
                        }
                    }
                }
                .disabled(app.providerSwitching)
                .opacity(app.providerSwitching ? 0.45 : 1)
            }
            if app.providerSwitching {
                Text("Switching...")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
            }
            if let error = app.providerSwitchError {
                Text(error)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Ink.clayInk)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .settingCard()
        .sheet(isPresented: $apiKeyPresented) {
            ApiKeySheet(
                provider: $apiKeyProvider,
                apiKey: $apiKeyValue,
                model: $apiKeyModel,
                baseUrl: $apiKeyBaseUrl
            ) {
                let model = apiKeyModel.trimmingCharacters(in: .whitespacesAndNewlines)
                let base = apiKeyBaseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
                app.useApiKeyOnMac(
                    provider: apiKeyProvider,
                    apiKey: apiKeyValue.trimmingCharacters(in: .whitespacesAndNewlines),
                    model: model.isEmpty ? nil : model,
                    baseUrl: base.isEmpty ? nil : base
                )
                apiKeyValue = "" // never keep a pasted secret in view state
            }
        }
    }

    private var isApiKeyProviderActive: Bool {
        ["openai-compatible", "gemini", "nvidia", "lmstudio", "ollama"].contains(app.auth?.provider ?? "")
    }

    private var browserAllowlistControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "safari", title: "Browser access", value: app.browserAllowlist.summaryTitle)
            if !app.browserAllowlist.configured.isEmpty {
                BrowserAccessNote(symbol: "lock.shield", title: "Built in", text: app.browserAllowlist.configuredTitle)
            }
            HStack(spacing: 7) {
                TextField("example.com", text: $browserHost)
                    .font(.system(size: 12.5, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(.horizontal, 10)
                    .padding(.vertical, 9)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                    .onSubmit(addBrowserHost)
                Button(action: addBrowserHost) {
                    Image(systemName: "plus")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Ink.onInk)
                        .frame(width: 38, height: 38)
                        .background(Ink.ink, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                .disabled(browserHost.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(browserHost.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.42 : 1)
            }
            if let status = app.browserAllowlistStatus {
                Text(status)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(status.hasPrefix("Could") ? Ink.clayInk : Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Divider().overlay(Ink.hair)
            if app.browserAllowlist.user.isEmpty {
                Text("No added sites.")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
            } else {
                VStack(spacing: 7) {
                    ForEach(app.browserAllowlist.user, id: \.self) { host in
                        BrowserHostRow(host: host) {
                            Task { await app.removeBrowserAllowlistHost(host) }
                        }
                    }
                }
            }
        }
        .settingCard()
    }

    private var mcpServersControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                SettingTitle(symbol: "puzzlepiece.extension", title: "MCP servers", value: mcpServersValue)
                Spacer()
                Button {
                    mcpAddPresented = true
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                        .frame(width: 30, height: 30)
                        .background(Ink.paper, in: Circle())
                        .overlay(Circle().stroke(Ink.hair, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
            }
            if app.mcpServers.isEmpty {
                Text("No configured MCP servers found.")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                VStack(spacing: 7) {
                    ForEach(app.mcpServers) { server in
                        McpServerRow(
                            server: server,
                            probe: app.mcpProbeByServer[server.id],
                            status: app.mcpProbeStatusByServer[server.id],
                            checking: app.mcpCheckingServerIds.contains(server.id)
                        ) {
                            Task { await app.probeMcpServer(server) }
                        }
                    }
                }
            }
            if let status = app.mcpInstallStatus {
                Text(status)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .settingCard()
    }

    private var mcpServersValue: String {
        if app.mcpServers.isEmpty { return "None" }
        return "\(app.mcpServers.count) configured"
    }

    private var chatImportControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "tray.and.arrow.down", title: "Chat history import", value: app.chatImportPreview?.statusTitle ?? "Agent JSONL")
            TextField("/Users/you/path/conversation.jsonl", text: $chatImportPath)
                .font(.system(size: 12.5, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(.horizontal, 10)
                .padding(.vertical, 9)
                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                .onSubmit(previewChatImport)
            HStack(spacing: 7) {
                Button(action: previewChatImport) {
                    Label(app.chatImportBusy ? "Working" : "Preview", systemImage: app.chatImportBusy ? "clock" : "doc.text.magnifyingglass")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                Button(action: importChatHistory) {
                    Label("Import", systemImage: "square.and.arrow.down")
                        .font(.system(size: 12.5, weight: .bold))
                        .foregroundStyle(Ink.onInk)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(Ink.ink, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                .disabled(app.chatImportBusy || (app.chatImportPreview?.messageCount ?? 0) == 0)
                .opacity((app.chatImportPreview?.messageCount ?? 0) == 0 ? 0.45 : 1)
            }
            BrowserAccessNote(symbol: "desktopcomputer", title: "Mac path", text: "Codex, Claude Code, Hermes, OpenClaw, or role/content JSONL is read on your paired Mac.")
            if let preview = app.chatImportPreview {
                ChatImportPreviewRow(preview: preview)
            }
            if let status = app.chatImportStatus {
                HStack(spacing: 7) {
                    if app.chatImportBusy { ProgressView().controlSize(.small) }
                    Text(status)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(app.chatImportFailed ? Ink.clayInk : Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .settingCard()
        .onAppear {
            if chatImportPath.isEmpty { chatImportPath = app.chatImportPath }
        }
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

    private func addBrowserHost() {
        let clean = browserHost.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        browserHost = ""
        Task { await app.addBrowserAllowlistHost(clean) }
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

    private func previewChatImport() {
        let path = chatImportPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !path.isEmpty else { return }
        app.chatImportPath = path
        Task { await app.previewChatImport() }
    }

    private func importChatHistory() {
        let path = chatImportPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !path.isEmpty else { return }
        app.chatImportPath = path
        Task {
            guard let result = await app.runChatImport() else { return }
            openThread(ThreadModel(sessionId: result.preview.sessionId, title: result.preview.sourceTitle, link: app.link, isNew: false))
        }
    }

}

private struct ChatImportPreviewRow: View {
    let preview: ChatImportPreview

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: preview.messageCount > 0 ? "bubble.left.and.bubble.right" : "exclamationmark.triangle")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(preview.messageCount > 0 ? Ink.ok : Ink.clayInk)
                .frame(width: 28, height: 28)
                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 7) {
                    Text(preview.sourceTitle)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                    Text(preview.detailTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(Ink.ink3)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Ink.sunk, in: Capsule())
                }
                Text(preview.firstPromptPreview)
                    .font(.system(size: 12))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(importFooter)
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Ink.paper, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Ink.hair, lineWidth: 0.5))
    }

    private var importFooter: String {
        var parts = [preview.countTitle]
        if let originalId = preview.originalId, !originalId.isEmpty {
            parts.append("source \(String(originalId.prefix(10)))")
        }
        if let last = preview.lastActivity {
            let when = shortRelative(last)
            if !when.isEmpty { parts.append(when) }
        }
        return parts.joined(separator: " · ")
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
                .foregroundStyle(Ink.ink2)
                .frame(width: 20)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                Text(text)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Ink.ink3)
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
                .foregroundStyle(Ink.ink2)
                .frame(width: 20)
            Text(host)
                .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                .foregroundStyle(Ink.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(action: remove) {
                Image(systemName: "trash")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.clayInk)
                    .frame(width: 32, height: 32)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 9))
            }
            .buttonStyle(.plain)
        }
        .padding(10)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.hair, lineWidth: 0.5))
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
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Picker("Provider", selection: $provider) {
                    ForEach(Self.providers, id: \.value) { choice in
                        Text(choice.title).tag(choice.value)
                    }
                }
                .pickerStyle(.segmented)
                if !isLocal {
                    SecureField("API key", text: $apiKey)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(size: 14, design: .monospaced))
                        .padding(11)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                }
                TextField("Model (optional)", text: $model)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextField("Base URL (optional)", text: $baseUrl)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                Text(isLocal
                    ? "Runs your Mac's engine through \(provider == "lmstudio" ? "LM Studio" : "Ollama") on the Mac itself - keep it open there with a model loaded. Nothing leaves your computer."
                    : "Runs your Mac's engine on your own key instead of a signed-in plan. The key is stored only on your Mac (owner-only file).")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    onSave()
                    dismiss()
                } label: {
                    Label(isLocal ? "Use this server" : "Use this key", systemImage: isLocal ? "desktopcomputer" : "key")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(!canSave)
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Ink.paper)
            .navigationTitle("Use an API key")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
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
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextField("Name, e.g. linear", text: $name)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextField("Command, e.g. npx", text: $command)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextField("URL, e.g. https://example.com/mcp", text: $url)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextEditor(text: $args)
                    .font(.system(size: 12, design: .monospaced))
                    .frame(minHeight: 62)
                    .padding(7)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
                Text("Args can be one per line, or one shell-style line with quotes.")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                TextEditor(text: $env)
                    .font(.system(size: 12, design: .monospaced))
                    .frame(minHeight: 76)
                    .padding(7)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
                Text("Env lines are KEY=value. Wotann writes only its own MCP config, redacts env values in review, then you can check tools before using it.")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    onSave(true)
                    dismiss()
                } label: {
                    Label("Add & Check", systemImage: "checkmark.shield")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(!canSave)
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Ink.paper)
            .navigationTitle("Add MCP Server")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        onSave(false)
                        dismiss()
                    }
                    .disabled(!canSave)
                }
            }
        }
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
                .foregroundStyle(server.disabled ? Ink.ink3 : Ink.ink2)
                .frame(width: 20)
            VStack(alignment: .leading, spacing: 4) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(server.name)
                        .font(.system(size: 13.2, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(server.statusTitle.uppercased())
                        .font(.system(size: 8.8, weight: .bold))
                        .foregroundStyle(server.disabled ? Ink.ink3 : Ink.ink2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Ink.paper, in: Capsule())
                }
                Text(server.targetTitle)
                    .font(.system(size: 11.7, weight: .medium, design: .monospaced))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.sourceTitle)
                    .font(.system(size: 10.8, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.riskTitle)
                    .font(.system(size: 10.8, weight: .medium))
                    .foregroundStyle(server.riskLevel == "high" ? Ink.clayInk : Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                McpReviewBadges(server: server)
                if !server.envKeys.isEmpty {
                    Text("\(server.envKeys.joined(separator: ", ")) values redacted")
                        .font(.system(size: 10.8, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    Button {
                        onProbe()
                    } label: {
                        Label(checking ? "Checking" : "Check tools", systemImage: checking ? "hourglass" : "checkmark.seal")
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(server.disabled ? Ink.ink3 : Ink.clayInk)
                    .disabled(checking || server.disabled || server.transport == "unknown")
                    if let status {
                        Text(status)
                            .font(.system(size: 10.8, weight: .medium))
                            .foregroundStyle(status.hasPrefix("Could") ? Ink.clayInk : Ink.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let probe {
                    Text(probe.boundary)
                        .font(.system(size: 10.8, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.hair, lineWidth: 0.5))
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
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 86), spacing: 5, alignment: .leading)], alignment: .leading, spacing: 5) {
            ForEach(badges, id: \.self) { badge in
                Text(badge)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(server.riskLevel == "high" ? Ink.clayInk : Ink.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.76)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 4)
                    .background(Ink.paper, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
        }
        .padding(.top, 2)
    }
}

private struct StepperRow: View {
    let symbol: String
    let title: String
    let value: String
    let range: ClosedRange<Int>
    let binding: Binding<Int>

    var body: some View {
        Stepper(value: binding, in: range) {
            SettingTitle(symbol: symbol, title: title, value: value)
        }
        .settingCard()
    }
}

private struct SettingTitle: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Ink.ink2).frame(width: 24)
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink2)
            Spacer()
            Text(value).font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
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
                .foregroundStyle(active ? Ink.onInk : Ink.ink2)
                .frame(maxWidth: .infinity).padding(.vertical, 9)
                .background(active ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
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
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: symbol)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Ink.ink)
                    Text(text).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(4)
                    if !foot.isEmpty {
                        Text(foot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            if let actionTitle, let action {
                Button(action: action) {
                    HStack(spacing: 7) {
                        Image(systemName: "arrow.uturn.backward").font(.system(size: 11, weight: .semibold))
                        Text(actionTitle).font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clayInk)
                    .frame(maxWidth: .infinity).padding(.vertical, 10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
        }
        .settingCard()
    }
}

private struct BriefingMetric: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title.uppercased())
                .font(.system(size: 8.5, weight: .bold))
                .foregroundStyle(Ink.ink3)
            Text(value)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Ink.ink)
                .lineLimit(2)
                .minimumScaleFactor(0.82)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }
}

private struct BriefingGoalRow: View {
    let symbol: String
    let label: String
    let goal: AutonomyBriefingGoal

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: symbol)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Ink.clay)
                .frame(width: 24, height: 24)
                .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 2) {
                Text(label.uppercased())
                    .font(.system(size: 8.5, weight: .bold))
                    .foregroundStyle(Ink.ink3)
                Text(goal.title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text([goal.queueDetail, goal.reason, goal.modeTitle].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }
}

private struct BriefingRunRow: View {
    let run: AutonomyBriefingRun
    let review: () -> Void
    let resume: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 9) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 24, height: 24)
                    .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 2) {
                    Text(run.outcomeTitle.uppercased())
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Ink.ink3)
                    Text(run.goalTitle)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if !run.note.isEmpty {
                        Text(run.note)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Ink.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 7) {
                Button(action: review) {
                    rowAction("Reviewed", symbol: "checkmark")
                }
                .buttonStyle(.plain)
                Button(action: resume) {
                    rowAction("Resume goal", symbol: "arrow.clockwise", filled: true)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }

    private func rowAction(_ title: String, symbol: String, filled: Bool = false) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol)
                .font(.system(size: 10, weight: .semibold))
            Text(title)
                .font(.system(size: 11.5, weight: .semibold))
        }
        .foregroundStyle(filled ? Ink.onInk : Ink.clayInk)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(filled ? Ink.ink : Ink.card, in: RoundedRectangle(cornerRadius: 9))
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

private struct GoalRunCard: View {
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

private extension View {
    func settingCard() -> some View {
        self
            .padding(13)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }
}

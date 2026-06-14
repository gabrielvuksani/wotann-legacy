import SwiftUI

let goalCadenceChoices: [(value: String, title: String)] = [
    ("daily", "Daily"),
    ("weekdays", "Weekdays"),
    ("weekends", "Weekends"),
    ("weekly", "Weekly"),
    ("manual", "Manual"),
]

struct SettingsView: View {
    @Environment(AppModel.self) var app
    @Environment(AppLock.self) private var appLock
    let openThread: ThreadOpenAction
    @State var goalTitle = ""
    @State var goalPrompt = ""
    @State var goalMode = "prepare"
    @State var goalCadence = "daily"
    @State var goalTriggerKind = "schedule"
    @State var goalTriggerPath = ""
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
                .padding(.horizontal, 18).padding(.top, 4).padding(.bottom, TabScrollMetrics.bottomTail)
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

    private var mcpSummary: String? {
        app.mcpServers.isEmpty ? nil : "\(app.mcpServers.count)"
    }

    // One focused subpage: the existing control(s), unchanged, on their own calm screen.
    func settingsPage<Content: View>(_ title: String, @ViewBuilder content: @escaping () -> Content) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12, content: content)
                .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, TabScrollMetrics.bottomTail)
        }
        .background(Ink.paper)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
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

    private func addBrowserHost() {
        let clean = browserHost.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        browserHost = ""
        Task { await app.addBrowserAllowlistHost(clean) }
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

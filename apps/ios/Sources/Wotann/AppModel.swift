import SwiftUI
import Foundation

// The app's shared state: the link to the home Mac, whether a Mac is paired, the connection status,
// and the Mission Control data (running and recent work, parked approvals). One instance, handed down
// through the environment. The agent's intelligence is all on the Mac; this orchestrates the surfaces.
@MainActor
@Observable
final class AppModel {
    private static let requiredEngineProtocol = 105

    enum Connection: Equatable {
        case idle
        case connecting
        case connected
        case failed(String)
    }

    let link = HomeLink()
    var homeNodeID: String?
    var pairingCode: String?
    var connection: Connection = .idle
    var sessions: [SessionSummary] = []
    var approvals: [ApprovalRequest] = []
    var questions: [PendingQuestion] = []
    var projects: [Project] = []
    var selectedProjectId: String?   // the home's active context (the project chip); nil = All work
    var tools: [ToolInfo] = []       // the agent's abilities (tools.list), for the "what Wotann can do" surface
    var artifacts: [ArtifactSummary] = []
    var recipes: [RecipeSummary] = []
    var artifactsLoadFailed = false
    var recipesLoadFailed = false
    var autonomySettings = AutonomySettings()
    var powerStatus: MacPowerStatus?
    /// Away Mode (#172): default ON - chat survives an unreachable Mac via Keychain-synced keys.
    var awayModeEnabled: Bool = UserDefaults.standard.object(forKey: AppModel.awayModeEnabledKey) == nil
        ? true
        : UserDefaults.standard.bool(forKey: AppModel.awayModeEnabledKey) {
        didSet {
            UserDefaults.standard.set(awayModeEnabled, forKey: AppModel.awayModeEnabledKey)
            Task { [weak self] in await self?.syncAwayCredentials() }
        }
    }
    var awayProviderCount = AwayCredentialsStore.load().count
    var autonomyBriefing = AutonomyBriefing()
    var memoryPrivacy = MemoryPrivacySettings()
    var browserAllowlist = BrowserAllowlistSettings()
    var browserAllowlistStatus: String?
    var mcpServers: [McpServerInfo] = []
    var mcpProbeByServer: [String: McpServerProbe] = [:]
    var mcpProbeStatusByServer: [String: String] = [:]
    var mcpCheckingServerIds: Set<String> = []
    var mcpInstallStatus: String?
    var chatImportPath = ""
    var chatImportPreview: ChatImportPreview?
    var chatImportBusy = false
    var chatImportStatus: String?
    var chatImportFailed = false // styling never sniffs status wording
    var autonomyGoals: [AutonomyGoal] = []
    var autonomyGoalRuns: [AutonomyGoalRun] = []
    var latestJournal: JournalRecord?
    var latestSelfImprovement: SelfImprovementRecord?
    var auth: AuthStatus?
    var signingIn = false
    var signInError: String?
    var needsCli = false
    /// Provider switching from Settings (auth.useApiKey / auth.usePlan): in-flight and the last error.
    var providerSwitching = false
    var providerSwitchError: String?
    // Every provider configured in the Mac's store (non-secret), for the Settings list.
    var configuredProviders: [ConfiguredProvider] = []
    /// The daemon's served default model and its first effort (provider-aware), so a new phone
    /// conversation starts on a model the configured provider actually serves. nil until loaded.
    var defaultModelId: String?
    var defaultEffort: String?
    var deviceID: String?
    var macName: String?   // the paired Mac's real name, reported by the daemon's health probe
    // The daemon's advertised RPC names, so newer phone features (like the live screen peek)
    // show only when the connected Mac actually speaks them - no protocol bump needed.
    var rpcMethods: Set<String> = []
    let locationTriggers = LocationTriggerCoordinator()
    var sharedIntakeQueue: [SharedIntakeItem] = []
    var pendingShortcutDestination: WotannDestination?
    var threadCoverVisible = false
    private var threadCoverDepth = 0

    // The app theme. Dark is the default (Gabriel's call, "dark is better design-wise"); both themes ship.
    // The choice persists and drives the whole app's color scheme; the switch lives in You for now (it moves
    // into Settings when #69 lands).
    var appearance: Appearance {
        didSet { UserDefaults.standard.set(appearance.rawValue, forKey: themeKey) }
    }

    // The visual identity pack (palette + display face). Switching writes the default and updates the
    // observable every Ink token and Font.display reads, so the whole app re-skins in place - no root
    // rebuild, so the open screen and scroll position are kept.
    var themePack: ThemePack {
        didSet {
            UserDefaults.standard.set(themePack.rawValue, forKey: CurrentTheme.storageKey)
            CurrentTheme.shared.pack = themePack
        }
    }

    enum Appearance: String, CaseIterable, Identifiable {
        case dark, light, system
        var id: String { rawValue }
        var label: String {
            switch self {
            case .dark: return "Dark"
            case .light: return "Light"
            case .system: return "Auto"
            }
        }
        var scheme: ColorScheme? {
            switch self {
            case .dark: return .dark
            case .light: return .light
            case .system: return nil
            }
        }
    }

    // The forced color scheme for the whole app; nil means follow the system (Auto).
    var colorScheme: ColorScheme? { appearance.scheme }

    // The project the home is currently scoped to (the chip), or nil for All work.
    var selectedProject: Project? {
        guard let pid = selectedProjectId else { return nil }
        return projects.first { $0.id == pid }
    }

    var nextSharedIntake: SharedIntakeItem? { sharedIntakeQueue.first }

    func threadCoverDidAppear() {
        threadCoverDepth += 1
        threadCoverVisible = true
    }

    func threadCoverDidDisappear() {
        threadCoverDepth = max(0, threadCoverDepth - 1)
        threadCoverVisible = threadCoverDepth > 0
    }

    private let nodeKey = "wotann.homeNodeID"
    private let pairingCodeKey = "wotann.homePairingCode"
    private let themeKey = "wotann.appearance"
    private let pendingLocationEventsKey = "wotann.pendingLocationEvents"

    init() {
        // Dark is the default until the user picks otherwise (the choice persists in UserDefaults).
        appearance = Appearance(rawValue: UserDefaults.standard.string(forKey: themeKey) ?? "") ?? .dark
        // The identity pack singleton already loaded itself from UserDefaults at startup.
        themePack = CurrentTheme.shared.pack
        // A real pairing persists in UserDefaults; WOTANN_HOME_NODE is a dev/testing seed (e.g. to point
        // the Simulator at a bridge on this Mac) that neither persists nor overrides a real pairing.
        homeNodeID = UserDefaults.standard.string(forKey: nodeKey)
            ?? ProcessInfo.processInfo.environment["WOTANN_HOME_NODE"]
        pairingCode = UserDefaults.standard.string(forKey: pairingCodeKey)
            ?? ProcessInfo.processInfo.environment["WOTANN_PAIRING_CODE"]
        locationTriggers.onEvent = { [weak self] event in
            Task { await self?.queueLocationTrigger(event) }
        }
    }

    var isPaired: Bool { homeNodeID != nil }

    // Pair with the home Mac by its node id (pasted or scanned in the pair-your-phone screen). The id is
    // the Mac's permanent address, so pairing is once; persist it and connect.
    func pair(nodeID: String, pairingCode manualCode: String? = nil) {
        let parsed = PairingPayload.parse(nodeID, manualCode: manualCode)
        guard !parsed.nodeID.isEmpty else { return }
        homeNodeID = parsed.nodeID
        UserDefaults.standard.set(parsed.nodeID, forKey: nodeKey)
        if let code = parsed.pairingCode, !code.isEmpty {
            pairingCode = code
            UserDefaults.standard.set(code, forKey: pairingCodeKey)
        }
        Task { await connect() }
    }

    func unpair() {
        homeNodeID = nil
        pairingCode = nil
        UserDefaults.standard.removeObject(forKey: nodeKey)
        UserDefaults.standard.removeObject(forKey: pairingCodeKey)
        // Unpairing severs the trust boundary the Away keys crossed on: wipe them, the away
        // transcript, and the cached memory snapshot - none of it belongs to the next Mac.
        AwayCredentialsStore.clear()
        AwayTranscriptStore.clear()
        UserDefaults.standard.removeObject(forKey: "wotann.awayMemoryFacts")
        awayProviderCount = 0
        link.disconnect()
        connection = .idle
        sessions = []
        approvals = []
        questions = []
        auth = nil
        signingIn = false
        signInError = nil
        needsCli = false
        Task { await WotannLiveActivityController.shared.endAll() }
    }

    // Connect to the paired Mac and load the workspace. Proves the link with a health round trip before
    // declaring connected, so a Mac that is asleep or not yet serving the bridge surfaces as a clear
    // failure rather than a half-open state.
    func connect() async {
        guard let nodeID = homeNodeID else { return }
        connection = .connecting
        do {
            try await link.connect(nodeId: nodeID)
            let checkIn = try await link.checkIn(pairingCode: pairingCode)
            if let remoteID = checkIn["deviceId"] as? String, !remoteID.isEmpty {
                deviceID = remoteID
            }
            let health = try await link.rpc("health")
            guard let engineProtocol = health["engineProtocol"] as? Int,
                  engineProtocol >= Self.requiredEngineProtocol
            else {
                throw LinkError.transport("Your Mac is running an older Wotann engine. Restart Wotann on your Mac, then reconnect.")
            }
            connection = .connected
            if let name = (health["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
                macName = name
            }
            rpcMethods = Set((health["rpcMethods"] as? [String]) ?? [])
            await syncAwayCredentials()
            if deviceID == nil { deviceID = await link.deviceID() }
            await loadAuth()
            guard auth?.ready == true else {
                sessions = []
                approvals = []
                questions = []
                projects = []
                tools = []
                await WotannLiveActivityController.shared.endAll()
                return
            }
            await mergeAwayTranscriptIfNeeded()
            await loadTools()
            await loadModelDefaults()
            await refresh()
            await flushLocationTriggers()
        } catch {
            connection = .failed((error as? LinkError)?.errorDescription ?? error.localizedDescription)
        }
    }

    // Reconnect when it makes sense to (the app came back to the foreground, or a prior attempt failed)
    // without stacking attempts: act only when paired and not already connected or mid-connect. Because
    // the Mac's pairing id is now stable across its restarts (the bridge persists its key), a reconnect
    // reliably finds the same address again, recovering the common asleep / network-changed / Mac-
    // restarted drops that previously surfaced as "couldn't reach your Mac".
    func reconnectIfNeeded() async {
        guard isPaired else { return }
        switch connection {
        case .connected, .connecting: return
        case .idle, .failed:
            // A failed link often means the Mac fell asleep: touch its Bonjour wake beacon
            // (sleep-proxy parked) before retrying, so arriving home wakes it transparently.
            if case .failed = connection {
                _ = await WakeTouch.touchSleepingMac()
            }
            await connect()
        }
    }

    func loadSharedIntake() {
        guard auth?.ready == true else { return }
        let items = SharedIntakeStore.drain()
        guard !items.isEmpty else { return }
        sharedIntakeQueue.append(contentsOf: items)
    }

    func loadShortcutHandoff() {
        if let destination = WotannIntentStore.takeDestination() {
            pendingShortcutDestination = destination
        }
        loadSharedIntake()
    }

    func consumeShortcutDestination() -> WotannDestination? {
        let destination = pendingShortcutDestination
        pendingShortcutDestination = nil
        return destination
    }

    func consumeSharedIntake(id: UUID) -> SharedIntakeItem? {
        guard let index = sharedIntakeQueue.firstIndex(where: { $0.id == id }) else { return nil }
        return sharedIntakeQueue.remove(at: index)
    }

    private static let awayModeEnabledKey = "wotann.awayModeEnabled"

    /// Pull portable provider keys into the Keychain (or clear them when Away Mode is off).
    /// Runs after every successful connect, so a key rotated on the Mac lands here next contact.
    func syncAwayCredentials() async {
        guard awayModeEnabled else {
            AwayCredentialsStore.clear()
            awayProviderCount = 0
            return
        }
        guard rpcMethods.contains("providers.awayCredentials"),
              let result = try? await link.rpc("providers.awayCredentials", [:]),
              let rows = result["providers"] as? [[String: Any]]
        else { return }
        let credentials = rows.compactMap(AwayProviderCredential.init(json:))
        AwayCredentialsStore.save(credentials)
        awayProviderCount = credentials.count
        // The Away memory snapshot: a small read-only slice of what the Mac knows, so an
        // away turn still knows the user. Refreshed on every contact; capped and on-device.
        if let memoryResult = try? await link.rpc("memory.list", ["limit": 48]),
           let rows = memoryResult["memories"] as? [[String: Any]] {
            let facts = rows.compactMap { row -> String? in
                guard let text = row["text"] as? String, !text.isEmpty else { return nil }
                let kind = row["kind"] as? String ?? ""
                return (kind == "profile" || kind == "preference" || kind == "fact") ? text : nil
            }
            UserDefaults.standard.set(Array(facts.prefix(24)), forKey: "wotann.awayMemoryFacts")
        }
    }

    static func awayMemoryFacts() -> [String] {
        UserDefaults.standard.stringArray(forKey: "wotann.awayMemoryFacts") ?? []
    }

    func loadPowerStatus() async {
        guard rpcMethods.contains("power.status") else { return }
        if let result = try? await link.rpc("power.status", [:]) {
            powerStatus = MacPowerStatus(json: result)
        }
    }

    func setStayAvailable(_ enabled: Bool) async {
        if let result = try? await link.rpc("power.update", ["stayAvailable": enabled]) {
            powerStatus = MacPowerStatus(json: result)
        }
    }

    func updateMemoryPrivacy(learning: String? = nil, retentionDays: Int? = nil, keepForever: Bool = false, captureKinds: [String]? = nil) async {
        var params: [String: Any] = [:]
        if let learning { params["learning"] = learning }
        if keepForever { params["retentionDays"] = NSNull() }
        else if let retentionDays { params["retentionDays"] = retentionDays }
        if let captureKinds { params["captureKinds"] = captureKinds }
        if let result = try? await link.rpc("memory.updatePrivacy", params),
           let json = result["privacy"] as? [String: Any],
           let privacy = MemoryPrivacySettings(json: json) {
            memoryPrivacy = privacy
        }
    }

    func addBrowserAllowlistHost(_ host: String) async {
        let clean = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        do {
            let result = try await link.rpc("browser.updateAllowlist", ["add": [clean]])
            if let json = result["allowlist"] as? [String: Any],
               let allowlist = BrowserAllowlistSettings(json: json) {
                browserAllowlist = allowlist
                browserAllowlistStatus = "Added \(clean)"
            }
        } catch {
            browserAllowlistStatus = "Could not add that site"
        }
    }

    func removeBrowserAllowlistHost(_ host: String) async {
        do {
            let result = try await link.rpc("browser.updateAllowlist", ["remove": [host]])
            if let json = result["allowlist"] as? [String: Any],
               let allowlist = BrowserAllowlistSettings(json: json) {
                browserAllowlist = allowlist
                browserAllowlistStatus = "Removed \(host)"
            }
        } catch {
            browserAllowlistStatus = "Could not remove that site"
        }
    }

    func probeMcpServer(_ server: McpServerInfo) async {
        guard !mcpCheckingServerIds.contains(server.id) else { return }
        mcpCheckingServerIds.insert(server.id)
        mcpProbeStatusByServer[server.id] = nil
        defer { mcpCheckingServerIds.remove(server.id) }
        guard let result = try? await link.rpc("mcp.server.probe", ["id": server.id]),
              let json = result["probe"] as? [String: Any],
              let probe = McpServerProbe(json: json) else {
            mcpProbeStatusByServer[server.id] = "Could not check live tools"
            return
        }
        mcpProbeByServer[server.id] = probe
        mcpProbeStatusByServer[server.id] = probe.summaryTitle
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

    func installMcpServer(name: String, command: String?, url: String?, argsText: String, envText: String, checkAfterInstall: Bool = false) async {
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
        guard !cleanName.isEmpty, (cleanCommand == nil) != (cleanUrl == nil) else {
            mcpInstallStatus = "Enter a name and either a command or a URL."
            return
        }
        mcpInstallStatus = checkAfterInstall ? "Adding and checking \(cleanName)..." : "Adding \(cleanName)..."
        var params: [String: Any] = ["name": cleanName, "args": args]
        if let cleanCommand { params["command"] = cleanCommand }
        if let cleanUrl { params["url"] = cleanUrl }
        if !env.isEmpty { params["env"] = env }
        guard (try? await link.rpc("mcp.server.install", params)) != nil else {
            mcpInstallStatus = "Could not add \(cleanName)."
            return
        }
        await loadAutonomyReview()
        guard checkAfterInstall else {
            mcpInstallStatus = "Added \(cleanName). Check tools before using it."
            return
        }
        let serverId = "user/wotann-install/\(cleanName)"
        guard let result = try? await link.rpc("mcp.server.probe", ["id": serverId]),
              let json = result["probe"] as? [String: Any],
              let probe = McpServerProbe(json: json) else {
            mcpInstallStatus = "Added \(cleanName), but live check failed."
            return
        }
        mcpProbeByServer[serverId] = probe
        mcpProbeStatusByServer[serverId] = probe.summaryTitle
        mcpInstallStatus = "Added and checked \(cleanName): \(probe.summaryTitle)"
    }

    func previewChatImport() async {
        let path = chatImportPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !path.isEmpty, !chatImportBusy else { return }
        chatImportPath = path
        chatImportPreview = nil
        chatImportStatus = nil
        chatImportFailed = false
        chatImportBusy = true
        defer { chatImportBusy = false }
        do {
            let result = try await link.rpc("imports.preview", ["path": path])
            guard let preview = ChatImportPreview(json: result) else {
                chatImportStatus = "Could not read that file"
                chatImportFailed = true
                return
            }
            chatImportPreview = preview
            chatImportStatus = preview.messageCount == 0 ? "No messages found" : "Ready to import"
            chatImportFailed = preview.messageCount == 0
        } catch {
            chatImportStatus = "Could not preview import"
            chatImportFailed = true
        }
    }

    func runChatImport() async -> ChatImportResult? {
        let path = chatImportPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !path.isEmpty, (chatImportPreview?.messageCount ?? 0) > 0, !chatImportBusy else { return nil }
        chatImportPath = path
        chatImportBusy = true
        chatImportStatus = nil
        chatImportFailed = false
        defer { chatImportBusy = false }
        do {
            let resultJson = try await link.rpc("imports.run", ["path": path])
            guard let result = ChatImportResult(json: resultJson) else {
                chatImportStatus = "Could not import"
                chatImportFailed = true
                return nil
            }
            chatImportPreview = result.preview
            chatImportStatus = result.statusTitle
            await refresh()
            return result
        } catch {
            chatImportStatus = "Could not import"
            chatImportFailed = true
            return nil
        }
    }

    // Reload Mission Control: the conversations and any parked consent requests.
    func refresh() async {
        if let result = try? await link.rpc("sessions.list") {
            sessions = (result["sessions"] as? [[String: Any]] ?? []).compactMap { SessionSummary(json: $0) }
        }
        if let result = try? await link.rpc("approvals.pending") {
            approvals = (result["approvals"] as? [[String: Any]] ?? []).compactMap { ApprovalRequest(json: $0) }
        }
        if let result = try? await link.rpc("questions.pending") {
            questions = (result["questions"] as? [[String: Any]] ?? []).compactMap { PendingQuestion(json: $0) }
        }
        if let result = try? await link.rpc("projects.list") {
            projects = (result["projects"] as? [[String: Any]] ?? []).compactMap { Project(json: $0) }
            // If the selected context was deleted on the Mac, fall back to All so the home is never stuck empty.
            if let pid = selectedProjectId, !projects.contains(where: { $0.id == pid }) { selectedProjectId = nil }
        }
        await WotannLiveActivityController.shared.sync(
            running: sessions.filter { $0.running },
            needsYouCount: approvals.count + questions.count,
            macName: macName
        )
    }

    // A fresh session id for new work. The daemon creates the session on the first chat.send (the same
    // way the Mac app does), so there is no separate create call; the "ios-" prefix marks the origin.
    func newSessionID() -> String { "ios-\(UUID().uuidString)" }

    // Approve or deny a parked consent request from Mission Control, then refresh so the card clears.
    func respond(to approval: ApprovalRequest, approved: Bool) async {
        _ = try? await link.rpc("chat.approve", ["callId": approval.id, "decision": approved ? "approve" : "deny"])
        await refresh()
    }

    // Answer a parked question from Mission Control. This resumes the existing turn with chat.answer,
    // not a new chat, then refreshes so the Needs-you card clears only from daemon truth.
    func answer(_ question: PendingQuestion, with text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        _ = try? await link.rpc("chat.answer", ["callId": question.callId, "answer": trimmed])
        await refresh()
    }

    private func queueLocationTrigger(_ event: String) async {
        var pending = UserDefaults.standard.stringArray(forKey: pendingLocationEventsKey) ?? []
        if !pending.contains(event) {
            pending.append(event)
            UserDefaults.standard.set(Array(pending.suffix(20)), forKey: pendingLocationEventsKey)
        }
        if isPaired {
            await reconnectIfNeeded()
            await flushLocationTriggers()
        }
    }

    func flushLocationTriggers() async {
        guard case .connected = connection else { return }
        let pending = UserDefaults.standard.stringArray(forKey: pendingLocationEventsKey) ?? []
        guard !pending.isEmpty else { return }
        var remaining: [String] = []
        for event in pending {
            if (try? await link.rpc("goals.triggerEvent", ["event": event])) == nil {
                remaining.append(event)
            }
        }
        UserDefaults.standard.set(remaining, forKey: pendingLocationEventsKey)
    }
}

private struct PairingPayload {
    let nodeID: String
    let pairingCode: String?

    static func parse(_ raw: String, manualCode: String?) -> PairingPayload {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let components = URLComponents(string: trimmed),
           components.scheme?.lowercased() == "wotann",
           components.host?.lowercased() == "pair" {
            let node = components.queryItems?.first { $0.name == "node" }?.value ?? ""
            let code = components.queryItems?.first { $0.name == "code" }?.value
            return PairingPayload(nodeID: cleanNode(node), pairingCode: cleanCode(code ?? manualCode))
        }
        if let marker = trimmed.range(of: "#") {
            let node = String(trimmed[..<marker.lowerBound])
            let code = String(trimmed[marker.upperBound...])
            return PairingPayload(nodeID: cleanNode(node), pairingCode: cleanCode(code))
        }
        return PairingPayload(nodeID: cleanNode(trimmed), pairingCode: cleanCode(manualCode))
    }

    private static func cleanNode(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func cleanCode(_ value: String?) -> String? {
        let normalized = (value ?? "")
            .filter { $0.isLetter || $0.isNumber }
            .uppercased()
        return normalized.isEmpty ? nil : normalized
    }
}

import Foundation

// One Server-Sent Events frame from the daemon's /events channel. It carries the raw JSON
// payload as a String so the frame stays Sendable (a [String: Any] would not be), and decodes
// it lazily on whichever thread reads `data`.
struct SSEFrame: Sendable {
    let event: String
    let payloadJSON: String
    /// The daemon stamps every published frame's data with a monotonically increasing per-session
    /// `seq` (turns.ts `withSeq`); it is parsed once here at receipt so the reconnect logic can track
    /// where it is and resume from there. Nil for frames the daemon sends without one (the `ready`
    /// handshake and heartbeat comments).
    let seq: Int?

    var data: [String: Any] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(payloadJSON.utf8)) else { return [:] }
        return obj as? [String: Any] ?? [:]
    }
}

enum DaemonError: Error {
    case http(Int)
    case rpc(String)
    case badResponse
}

// The Stay-available state (#172): whether this Mac holds a sleep-prevention assertion so the
// paired phone can always reach the daemon. `active` means the assertion child is running now;
// the OS only honors it while on AC power, so the mode can never drain a battery.
struct MacPowerStatus: Sendable {
    let available: Bool
    let enabled: Bool
    let active: Bool

    init(json: [String: Any]) {
        available = json["available"] as? Bool ?? false
        enabled = json["enabled"] as? Bool ?? false
        active = json["active"] as? Bool ?? false
    }
}

// The result of chat.send. A small Sendable value (not the raw [String: Any]) so it can cross
// from the client actor back to the main actor.
struct SendResult: Sendable {
    let turnId: String?
    let accepted: Bool
    let queued: Bool
    let reason: String?
}

// The result of starting a sign-in (auth.login). `needsCli` means the sign-in helper isn't installed
// yet, so the wizard offers to install it. A small Sendable value, so it can cross actors.
struct SignInStart: Sendable {
    let started: Bool
    let needsCli: Bool
    let reason: String?
}

struct AutomationPermissionItem: Identifiable, Sendable {
    let id: String
    let name: String
    let status: String

    init(json: [String: Any]) {
        id = json["id"] as? String ?? UUID().uuidString
        name = json["name"] as? String ?? id
        status = json["status"] as? String ?? "failed"
    }

    var ready: Bool { status == "allowed" }
    var label: String {
        switch status {
        case "allowed": return "Allowed"
        case "not_checked": return "Ready to ask"
        case "denied": return "Denied"
        case "timed_out": return "Timed out"
        default: return "Needs review"
        }
    }
}

struct AutomationPermissionResult: Sendable {
    let available: Bool
    let trusted: Bool
    let prompted: Bool
    let items: [AutomationPermissionItem]
}

struct MemoryScanResult: Sendable {
    let capturedCount: Int
    let suggestedCount: Int
    let scannedSessions: Int
    let skippedRunningCount: Int
    let skippedReason: String?

    init(json: [String: Any]) {
        capturedCount = json["capturedCount"] as? Int ?? 0
        suggestedCount = json["suggestedCount"] as? Int ?? 0
        scannedSessions = json["scannedSessions"] as? Int ?? 0
        skippedRunningCount = json["skippedRunningCount"] as? Int ?? 0
        skippedReason = json["skippedReason"] as? String
    }

    var label: String {
        if skippedReason == "learning_paused" { return "Memory paused" }
        if skippedReason == "capture_kinds_empty" { return "Auto-capture off" }
        if capturedCount > 0 { return "Saved \(capturedCount) \(capturedCount == 1 ? "memory" : "memories")" }
        if suggestedCount > 0 { return "\(suggestedCount) for review" }
        if scannedSessions > 1 { return "Scanned \(scannedSessions) chats, nothing new" }
        if skippedRunningCount > 0 { return "Skipped active chat" }
        return "Nothing new"
    }
}

// One past event from a session's log. Sendable so it can cross from the client actor to the main
// actor: a raw decoded data dictionary cannot, so the data is carried as JSON text and decoded lazily
// on the main actor (the same idiom as SSEFrame). This lets a reopened thread rebuild its full
// work-step feed - thinking, tool calls and results, memory - not just the answer text.
struct HistoryEvent: Sendable {
    let seq: Int?
    let kind: String
    let dataJSON: String
    var data: [String: Any] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(dataJSON.utf8)) else { return [:] }
        return obj as? [String: Any] ?? [:]
    }
}

// Where to find a locally running daemon and its token. The token file is written by the
// daemon (32 bytes as 64 hex chars); a client reads the same file. Defaults match the
// daemon's own config: 127.0.0.1:7777 and <workspace>/.agent/token.
enum DaemonConfig {
    static let defaultBaseURL = URL(string: "http://127.0.0.1:7777")!

    static func loadToken(at path: String) -> String? {
        guard let raw = try? String(contentsOfFile: path, encoding: .utf8) else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let isHex = trimmed.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
        return isHex ? trimmed : nil
    }
}

// The thin client over the daemon, mirroring src/cli/daemon-client.ts: POST /rpc for
// chat.send/chat.approve/chat.cancel, and a GET /events SSE stream for the live turn. All
// the agent's intelligence stays on the daemon; this is transport only.
actor DaemonClient {
    private let baseURL: URL
    private let token: String
    private let session: URLSession

    init(baseURL: URL = DaemonConfig.defaultBaseURL, token: String) {
        self.baseURL = baseURL
        self.token = token
        self.session = URLSession(configuration: .default)
    }

    private func rpc(_ method: String, _ params: [String: Any]) async throws -> [String: Any] {
        var req = URLRequest(url: baseURL.appendingPathComponent("rpc"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["method": method, "params": params])

        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw DaemonError.badResponse }
        guard (200..<300).contains(http.statusCode) else { throw DaemonError.http(http.statusCode) }
        guard let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw DaemonError.badResponse
        }
        if let ok = body["ok"] as? Bool, ok == false {
            let message = (body["error"] as? [String: Any])?["message"] as? String ?? "rpc \(method) failed"
            throw DaemonError.rpc(message)
        }
        return body["result"] as? [String: Any] ?? [:]
    }

    @discardableResult
    func send(sessionId: String, text: String, artifactId: String? = nil) async throws -> SendResult {
        var params: [String: Any] = [
            "sessionId": sessionId,
            "text": text,
            "client": ["surface": "macos", "deviceName": Host.current().localizedName ?? "Mac"]
        ]
        if let artifactId { params["artifactId"] = artifactId } // the open Canvas doc, so the turn can revise it
        let r = try await rpc("chat.send", params)
        return SendResult(
            turnId: r["turnId"] as? String,
            accepted: r["accepted"] as? Bool ?? false,
            queued: r["queued"] as? Bool ?? false,
            reason: r["reason"] as? String
        )
    }

    func approve(callId: String, approved: Bool) async throws {
        _ = try await rpc("chat.approve", ["callId": callId, "decision": approved ? "approve" : "deny"])
    }

    @discardableResult
    func answer(callId: String, answer: String) async throws -> Bool {
        let r = try await rpc("chat.answer", ["callId": callId, "answer": answer])
        return r["ok"] as? Bool ?? false
    }

    func cancel(sessionId: String) async throws {
        _ = try await rpc("chat.cancel", ["sessionId": sessionId])
    }

    // Whether the daemon is signed in and ready, plus which provider/model is active. The app shows
    // "sign in to start" when this is not ready, rather than failing the first turn cryptically.
    func authStatus() async throws -> AuthStatus {
        AuthStatus(json: try await rpc("auth.status", [:]))
    }

    // Switch the engine to a pasted API key (the advanced path; the plan sign-in stays the default).
    // The daemon persists the choice owner-only and adopts it live; the returned status is the fresh one.
    func useApiKey(provider: String, apiKey: String?, model: String?, baseUrl: String?) async throws -> AuthStatus {
        var params: [String: Any] = ["provider": provider]
        if let apiKey, !apiKey.isEmpty { params["apiKey"] = apiKey } // local servers are keyless
        if let model, !model.isEmpty { params["model"] = model }
        if let baseUrl, !baseUrl.isEmpty { params["baseUrl"] = baseUrl }
        return AuthStatus(json: try await rpc("auth.useApiKey", params))
    }

    // Make the plan active again. Configured keys and local servers stay saved for one-tap returns.
    func usePlan() async throws -> AuthStatus {
        AuthStatus(json: try await rpc("auth.usePlan", [:]))
    }

    // Every provider the user has configured (non-secret), with the active one flagged.
    func listProviders() async throws -> (providers: [ConfiguredProvider], status: AuthStatus) {
        let r = try await rpc("auth.providers", [:])
        let raw = r["providers"] as? [[String: Any]] ?? []
        return (raw.compactMap { ConfiguredProvider(json: $0) }, AuthStatus(json: r["status"] as? [String: Any] ?? [:]))
    }

    // One-tap switch among configured providers; the daemon adopts it live.
    func setActiveProvider(kind: String) async throws -> (providers: [ConfiguredProvider], status: AuthStatus) {
        let r = try await rpc("auth.setActive", ["provider": kind])
        let raw = r["providers"] as? [[String: Any]] ?? []
        return (raw.compactMap { ConfiguredProvider(json: $0) }, AuthStatus(json: r["status"] as? [String: Any] ?? [:]))
    }

    // Forget one configured provider (and its stored key).
    func removeProvider(kind: String) async throws -> (providers: [ConfiguredProvider], status: AuthStatus) {
        let r = try await rpc("auth.removeProvider", ["provider": kind])
        let raw = r["providers"] as? [[String: Any]] ?? []
        return (raw.compactMap { ConfiguredProvider(json: $0) }, AuthStatus(json: r["status"] as? [String: Any] ?? [:]))
    }

    // Start signing in with the user's existing ChatGPT plan. The daemon launches the browser OAuth
    // and returns immediately; the app then polls authStatus() until it reports ready, so a slow
    // sign-in never holds this call open. `needsCli` means the sign-in helper isn't installed yet.
    func signIn(deviceAuth: Bool = false) async throws -> SignInStart {
        var params: [String: Any] = [:]
        if deviceAuth { params["deviceAuth"] = true }
        let r = try await rpc("auth.login", params)
        return SignInStart(
            started: r["started"] as? Bool ?? false,
            needsCli: r["needsCli"] as? Bool ?? false,
            reason: r["reason"] as? String
        )
    }

    // Install the sign-in helper (after the user taps Install in the wizard - that tap is the consent).
    // Returns whether it succeeded; on failure the wizard shows manual steps.
    @discardableResult
    func installCli() async throws -> Bool {
        let r = try await rpc("auth.installCli", [:])
        return r["ok"] as? Bool ?? false
    }

    // Ask macOS for (prompt: true, shows the system grant dialog) or just check (prompt: false) the
    // Accessibility grant the desktop computer-use verbs need, so the app can prompt the user instead of
    // making them find the setting. Returns whether the helper is installed and whether it is now trusted.
    func desktopPermission(prompt: Bool) async throws -> (available: Bool, trusted: Bool) {
        let r = try await rpc("cu.permission", ["prompt": prompt])
        return (r["available"] as? Bool ?? false, r["trusted"] as? Bool ?? false)
    }

    // Ask macOS for (prompt: true) or just check (prompt: false) the Screen Recording grant needed for
    // visual computer-use fallback. Uses CoreGraphics preflight/request in the sidecar, not a screenshot.
    func screenPermission(prompt: Bool) async throws -> (available: Bool, trusted: Bool) {
        let r = try await rpc("cu.screenPermission", ["prompt": prompt])
        return (r["available"] as? Bool ?? false, r["trusted"] as? Bool ?? false)
    }

    // Ask macOS for Automation / Apple Events consent for the Apple app actions. The daemon uses the
    // same read-only osascript path as the real tools, so onboarding does not mutate user data.
    func automationPermission(prompt: Bool) async throws -> AutomationPermissionResult {
        let r = try await rpc("cu.automationPermission", ["prompt": prompt])
        let raw = r["items"] as? [[String: Any]] ?? []
        return AutomationPermissionResult(
            available: r["available"] as? Bool ?? false,
            trusted: r["trusted"] as? Bool ?? false,
            prompted: r["prompted"] as? Bool ?? false,
            items: raw.map { AutomationPermissionItem(json: $0) }
        )
    }

    // The most recent things the agent did across sessions, for the Activity tab and Today.
    func recentActivity(limit: Int = 60) async throws -> [ActivityEntry] {
        let r = try await rpc("activity.recent", ["limit": limit])
        let raw = r["activity"] as? [[String: Any]] ?? []
        return raw.compactMap { ActivityEntry(json: $0) }
    }

    // Browser-only review history, separated from the generic Activity feed so web plans have a
    // dedicated trust surface instead of requiring a full conversation replay.
    func browserHistory(
        limit: Int = 50,
        kind: String? = nil,
        host: String? = nil,
        query: String? = nil,
        ok: Bool? = nil,
        verified: Bool? = nil,
        rollback: String? = nil
    ) async throws -> [BrowserHistoryEntry] {
        var params: [String: Any] = ["limit": limit]
        if let kind { params["kind"] = kind }
        if let host, !host.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { params["host"] = host }
        if let query, !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { params["query"] = query }
        if let ok { params["ok"] = ok }
        if let verified { params["verified"] = verified }
        if let rollback { params["rollback"] = rollback }
        let r = try await rpc("browser.history", params)
        let raw = r["history"] as? [[String: Any]] ?? []
        return raw.compactMap { BrowserHistoryEntry(json: $0) }
    }

    // What the agent remembers about you, most recent first, for the Memory tab.
    func listMemories(limit: Int = 300, kind: String? = nil, sourceKind: String? = nil) async throws -> [Memory] {
        var params: [String: Any] = ["limit": limit]
        if let kind { params["kind"] = kind }
        if let sourceKind { params["sourceKind"] = sourceKind }
        let r = try await rpc("memory.list", params)
        let raw = r["memories"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    // Full-text memory search with the same provenance fields as memory.list.
    func searchMemories(query: String, limit: Int = 100, kind: String? = nil, sourceKind: String? = nil) async throws -> [Memory] {
        var params: [String: Any] = ["query": query, "limit": limit]
        if let kind { params["kind"] = kind }
        if let sourceKind { params["sourceKind"] = sourceKind }
        let r = try await rpc("memory.search", params)
        let raw = r["memories"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    // Memory candidates waiting for user approval when learning is set to Review.
    func listMemorySuggestions(limit: Int = 100) async throws -> [Memory] {
        let r = try await rpc("memory.suggestions", ["limit": limit])
        let raw = r["suggestions"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    func memoryOverview() async throws -> MemoryOverview {
        MemoryOverview(json: try await rpc("memory.overview", [:]))
    }

    func recentMemoryRecall(limit: Int = 40) async throws -> [MemoryRecall] {
        let r = try await rpc("memory.recentRecall", ["limit": limit])
        let raw = r["recall"] as? [[String: Any]] ?? []
        return raw.compactMap { MemoryRecall(json: $0) }
    }

    func memoryRecallSummary(limit: Int = 200) async throws -> MemoryRecallSummary {
        MemoryRecallSummary(json: try await rpc("memory.recallSummary", ["limit": limit]))
    }

    func memoryActivity(limit: Int = 60) async throws -> [MemoryActivity] {
        let r = try await rpc("memory.activity", ["limit": limit])
        let raw = r["activity"] as? [[String: Any]] ?? []
        return raw.compactMap { MemoryActivity(json: $0) }
    }

    func scanSessionMemories(sessionId: String) async throws -> MemoryScanResult {
        MemoryScanResult(json: try await rpc("memory.scanSession", ["sessionId": sessionId]))
    }

    func scanRecentMemories(limit: Int = 8) async throws -> MemoryScanResult {
        MemoryScanResult(json: try await rpc("memory.scanRecent", ["limit": limit]))
    }

    func approveMemorySuggestion(id: String) async throws -> Memory? {
        let r = try await rpc("memory.approveSuggestion", ["id": id])
        guard (r["approved"] as? Bool) == true, let raw = r["memory"] as? [String: Any] else { return nil }
        return Memory(json: raw)
    }

    @discardableResult
    func dismissMemorySuggestion(id: String) async throws -> Bool {
        let r = try await rpc("memory.dismissSuggestion", ["id": id])
        return r["dismissed"] as? Bool ?? false
    }

    // Add an explicit manual memory. The daemon fixes provenance to "user".
    func createMemory(kind: String, text: String) async throws -> Memory? {
        let r = try await rpc("memory.create", ["kind": kind, "text": text])
        guard (r["created"] as? Bool) == true, let raw = r["memory"] as? [String: Any] else { return nil }
        return Memory(json: raw)
    }

    // Correct one memory's text/type from the review surface. Provenance stays on the daemon.
    func updateMemory(id: String, kind: String, text: String) async throws -> Memory? {
        let r = try await rpc("memory.update", ["id": id, "kind": kind, "text": text])
        guard (r["updated"] as? Bool) == true, let raw = r["memory"] as? [String: Any] else { return nil }
        return Memory(json: raw)
    }

    // Forget one memory by id. Returns whether it existed.
    @discardableResult
    func forgetMemory(id: String) async throws -> Bool {
        let r = try await rpc("memory.forget", ["id": id])
        return r["forgotten"] as? Bool ?? false
    }

    // Forget every memory with one provenance source. Returns how many records were removed.
    @discardableResult
    func forgetMemorySource(_ source: String) async throws -> Int {
        let r = try await rpc("memory.forgetSource", ["source": source])
        return r["forgotten"] as? Int ?? 0
    }

    // Create or edit an artifact, returning it with its id. Pass a nil id to create (the Canvas does
    // this when you open a draft), or a known id to save an edit (which records a version). projectId
    // groups the artifact under a project when the conversation is in one.
    @discardableResult
    func upsertArtifact(id: String?, title: String, content: String, sessionId: String, projectId: String?) async throws -> Artifact? {
        var params: [String: Any] = ["title": title, "content": content, "sessionId": sessionId]
        if let id { params["id"] = id }
        if let projectId { params["projectId"] = projectId }
        let r = try await rpc("artifacts.upsert", params)
        guard let a = r["artifact"] as? [String: Any] else { return nil }
        return Artifact(json: a)
    }

    // Fetch one artifact in full, to open it in the Canvas.
    func getArtifact(id: String) async throws -> Artifact? {
        let r = try await rpc("artifacts.get", ["id": id])
        guard let a = r["artifact"] as? [String: Any] else { return nil }
        return Artifact(json: a)
    }

    // The artifacts library, newest first, for the artifacts page.
    func listArtifacts() async throws -> [ArtifactSummary] {
        let r = try await rpc("artifacts.list", [:])
        let raw = r["artifacts"] as? [[String: Any]] ?? []
        return raw.compactMap { ArtifactSummary(json: $0) }
    }

    // Forget an artifact. Returns whether it existed.
    @discardableResult
    func deleteArtifact(id: String) async throws -> Bool {
        let r = try await rpc("artifacts.delete", ["id": id])
        return r["deleted"] as? Bool ?? false
    }

    // Saved repeatable workflows from prior conversations. Running one starts a normal conversation
    // turn, so the same consent gates and access rules apply to any real-world action.
    func listRecipes() async throws -> [RecipeSummary] {
        let r = try await rpc("recipes.list", [:])
        let raw = r["recipes"] as? [[String: Any]] ?? []
        return raw.compactMap { RecipeSummary(json: $0) }
    }

    @discardableResult
    func createRecipe(sessionId: String, name: String?) async throws -> RecipeSummary? {
        var params: [String: Any] = ["sessionId": sessionId]
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            params["name"] = name
        }
        let r = try await rpc("recipes.create", params)
        guard let recipe = r["recipe"] as? [String: Any] else { return nil }
        return RecipeSummary(json: recipe)
    }

    func runRecipe(id: String) async throws -> String? {
        let r = try await rpc("recipes.run", ["id": id])
        return r["sessionId"] as? String
    }

    func exportRecipe(id: String) async throws -> String? {
        let r = try await rpc("recipes.export", ["id": id])
        return r["shareText"] as? String
    }

    @discardableResult
    func scheduleRecipe(id: String, cadence: String = "daily", mode: String = "prepare", triggerKind: String? = nil, triggerPath: String? = nil) async throws -> AutonomyGoal? {
        var params: [String: Any] = ["id": id, "cadence": cadence, "mode": mode]
        if let triggerKind {
            params["trigger"] = goalTriggerPayload(kind: triggerKind, path: triggerPath)
        }
        let r = try await rpc("recipes.schedule", params)
        guard let goal = r["goal"] as? [String: Any] else { return nil }
        return AutonomyGoal(json: goal)
    }

    @discardableResult
    func preapproveRecipe(id: String, enabled: Bool) async throws -> RecipeSummary? {
        let r = try await rpc("recipes.preapprove", ["id": id, "enabled": enabled])
        guard let recipe = r["recipe"] as? [String: Any] else { return nil }
        return RecipeSummary(json: recipe)
    }

    @discardableResult
    func activateRecipe(id: String) async throws -> RecipeSummary? {
        let r = try await rpc("recipes.activate", ["id": id])
        guard let recipe = r["recipe"] as? [String: Any] else { return nil }
        return RecipeSummary(json: recipe)
    }

    @discardableResult
    func deleteRecipe(id: String) async throws -> Bool {
        let r = try await rpc("recipes.delete", ["id": id])
        return r["deleted"] as? Bool ?? false
    }

    func autonomySettings() async throws -> AutonomySettings {
        let r = try await rpc("autonomy.settings", [:])
        guard let settings = r["settings"] as? [String: Any],
              let parsed = AutonomySettings(json: settings)
        else { return AutonomySettings() }
        return parsed
    }

    func autonomyBriefing() async throws -> AutonomyBriefing {
        let r = try await rpc("autonomy.briefing", [:])
        guard let briefing = r["briefing"] as? [String: Any],
              let parsed = AutonomyBriefing(json: briefing)
        else { return AutonomyBriefing() }
        return parsed
    }

    func memoryPrivacy() async throws -> MemoryPrivacySettings {
        let r = try await rpc("memory.privacy", [:])
        guard let privacy = r["privacy"] as? [String: Any],
              let parsed = MemoryPrivacySettings(json: privacy)
        else { return MemoryPrivacySettings() }
        return parsed
    }

    func browserAllowlist() async throws -> BrowserAllowlistSettings {
        let r = try await rpc("browser.allowlist", [:])
        guard let allowlist = r["allowlist"] as? [String: Any],
              let parsed = BrowserAllowlistSettings(json: allowlist)
        else { return BrowserAllowlistSettings() }
        return parsed
    }

    func mcpServers() async throws -> [McpServerInfo] {
        let r = try await rpc("mcp.servers", [:])
        return (r["servers"] as? [[String: Any]] ?? []).compactMap { McpServerInfo(json: $0) }
    }

    func probeMcpServer(id: String) async throws -> McpServerProbe {
        let r = try await rpc("mcp.server.probe", ["id": id])
        guard let json = r["probe"] as? [String: Any],
              let probe = McpServerProbe(json: json)
        else { throw DaemonError.badResponse }
        return probe
    }

    func installMcpServer(name: String, command: String?, url: String?, args: [String], env: [String: String]) async throws {
        var params: [String: Any] = ["name": name, "args": args]
        if let command { params["command"] = command }
        if let url { params["url"] = url }
        if !env.isEmpty { params["env"] = env }
        _ = try await rpc("mcp.server.install", params)
    }

    @discardableResult
    func updateBrowserAllowlist(add: [String] = [], remove: [String] = []) async throws -> BrowserAllowlistSettings {
        var params: [String: Any] = [:]
        if !add.isEmpty { params["add"] = add }
        if !remove.isEmpty { params["remove"] = remove }
        let r = try await rpc("browser.updateAllowlist", params)
        guard let allowlist = r["allowlist"] as? [String: Any],
              let parsed = BrowserAllowlistSettings(json: allowlist)
        else { return BrowserAllowlistSettings() }
        return parsed
    }

    @discardableResult
    func updateMemoryPrivacy(learning: String? = nil, retentionDays: Int? = nil, keepForever: Bool = false, captureKinds: [String]? = nil) async throws -> MemoryPrivacySettings {
        var params: [String: Any] = [:]
        if let learning { params["learning"] = learning }
        if keepForever { params["retentionDays"] = NSNull() }
        else if let retentionDays { params["retentionDays"] = retentionDays }
        if let captureKinds { params["captureKinds"] = captureKinds }
        let r = try await rpc("memory.updatePrivacy", params)
        guard let privacy = r["privacy"] as? [String: Any],
              let parsed = MemoryPrivacySettings(json: privacy)
        else { return MemoryPrivacySettings() }
        return parsed
    }

    @discardableResult
    func updateAutonomySettings(mode: String? = nil, hourLocal: Int? = nil, nightBudget: Int? = nil, autopilotDailyLimit: Int? = nil) async throws -> AutonomySettings {
        var params: [String: Any] = [:]
        if let mode { params["mode"] = mode }
        if let hourLocal { params["hourLocal"] = hourLocal }
        if let nightBudget { params["nightBudget"] = nightBudget }
        if let autopilotDailyLimit { params["autopilotDailyLimit"] = autopilotDailyLimit }
        let r = try await rpc("autonomy.updateSettings", params)
        guard let settings = r["settings"] as? [String: Any],
              let parsed = AutonomySettings(json: settings)
        else { return AutonomySettings() }
        return parsed
    }

    func powerStatus() async throws -> MacPowerStatus {
        MacPowerStatus(json: try await rpc("power.status", [:]))
    }

    @discardableResult
    func updatePower(stayAvailable: Bool) async throws -> MacPowerStatus {
        MacPowerStatus(json: try await rpc("power.update", ["stayAvailable": stayAvailable]))
    }

    func latestJournal() async throws -> JournalRecord? {
        let r = try await rpc("journal.latest", [:])
        guard let journal = r["journal"] as? [String: Any] else { return nil }
        return JournalRecord(json: journal)
    }

    func latestSelfImprovement() async throws -> SelfImprovementRecord? {
        let r = try await rpc("improvements.latest", [:])
        guard let improvement = r["improvement"] as? [String: Any] else { return nil }
        return SelfImprovementRecord(json: improvement)
    }

    @discardableResult
    func revertLatestPersonaPatch() async throws -> SelfImprovementRecord? {
        let r = try await rpc("persona.revertLatest", [:])
        guard let improvement = r["improvement"] as? [String: Any] else { return nil }
        return SelfImprovementRecord(json: improvement)
    }

    func listGoals() async throws -> [AutonomyGoal] {
        let r = try await rpc("goals.list", [:])
        let raw = r["goals"] as? [[String: Any]] ?? []
        return raw.compactMap { AutonomyGoal(json: $0) }
    }

    func listGoalRuns(limit: Int = 12) async throws -> [AutonomyGoalRun] {
        let r = try await rpc("goals.runs", ["limit": limit])
        let raw = r["runs"] as? [[String: Any]] ?? []
        return raw.compactMap { AutonomyGoalRun(json: $0) }
    }

    @discardableResult
    func createGoal(title: String, prompt: String, mode: String, cadence: String = "daily", triggerKind: String? = nil, triggerPath: String? = nil) async throws -> AutonomyGoal? {
        var params: [String: Any] = [
            "title": title,
            "prompt": prompt,
            "mode": mode,
            "cadence": cadence,
        ]
        if let triggerKind {
            params["trigger"] = goalTriggerPayload(kind: triggerKind, path: triggerPath)
        }
        let r = try await rpc("goals.create", params)
        guard let goal = r["goal"] as? [String: Any] else { return nil }
        return AutonomyGoal(json: goal)
    }

    @discardableResult
    func updateGoal(id: String, status: String? = nil, mode: String? = nil, cadence: String? = nil, triggerKind: String? = nil, triggerPath: String? = nil) async throws -> AutonomyGoal? {
        var params: [String: Any] = ["id": id]
        if let status { params["status"] = status }
        if let mode { params["mode"] = mode }
        if let cadence { params["cadence"] = cadence }
        if let triggerKind {
            params["trigger"] = goalTriggerPayload(kind: triggerKind, path: triggerPath)
        }
        let r = try await rpc("goals.update", params)
        guard let goal = r["goal"] as? [String: Any] else { return nil }
        return AutonomyGoal(json: goal)
    }

    private func goalTriggerPayload(kind: String, path: String?) -> [String: Any] {
        let clean = path?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if kind == "file_change", !clean.isEmpty { return ["kind": "file_change", "path": clean] }
        if kind == "app_event", !clean.isEmpty { return ["kind": "app_event", "event": clean] }
        return ["kind": "schedule"]
    }

    @discardableResult
    func deleteGoal(id: String) async throws -> Bool {
        let r = try await rpc("goals.delete", ["id": id])
        return r["deleted"] as? Bool ?? false
    }

    func runGoal(id: String, resumeRunId: String? = nil) async throws -> String? {
        var params: [String: Any] = ["id": id]
        if let resumeRunId { params["resumeRunId"] = resumeRunId }
        let r = try await rpc("goals.run", params)
        return r["sessionId"] as? String
    }

    @discardableResult
    func reviewGoalRun(id: String) async throws -> AutonomyGoalRun? {
        let r = try await rpc("goals.reviewRun", ["id": id])
        guard let run = r["run"] as? [String: Any] else { return nil }
        return AutonomyGoalRun(json: run)
    }

    // Every consent request currently parked, for Today's Needs-you card.
    func pendingApprovals() async throws -> [ApprovalRequest] {
        let r = try await rpc("approvals.pending", [:])
        let raw = r["approvals"] as? [[String: Any]] ?? []
        return raw.compactMap { ApprovalRequest(json: $0) }
    }

    // Every question the agent is parked on, for Today and thread resume.
    func pendingQuestions() async throws -> [PendingQuestion] {
        let r = try await rpc("questions.pending", [:])
        let raw = r["questions"] as? [[String: Any]] ?? []
        return raw.compactMap { PendingQuestion(json: $0) }
    }

    // Every session, newest activity first, for the Conversations list and Today.
    func listSessions() async throws -> [SessionSummary] {
        let r = try await rpc("sessions.list", [:])
        let raw = r["sessions"] as? [[String: Any]] ?? []
        return raw.compactMap { SessionSummary(json: $0) }
    }

    // Preview/import a local JSONL chat history. The daemon reads the Mac path; the app shows only a
    // bounded preview before writing an append-only Wotann session.
    func previewChatImport(path: String) async throws -> ChatImportPreview? {
        ChatImportPreview(json: try await rpc("imports.preview", ["path": path]))
    }

    func runChatImport(path: String) async throws -> ChatImportResult? {
        ChatImportResult(json: try await rpc("imports.run", ["path": path]))
    }

    func previewChatImportDirectory(path: String) async throws -> ChatImportDirectoryPreview? {
        ChatImportDirectoryPreview(json: try await rpc("imports.previewDirectory", ["path": path]))
    }

    func runChatImportDirectory(path: String) async throws -> ChatImportDirectoryResult? {
        ChatImportDirectoryResult(json: try await rpc("imports.runDirectory", ["path": path]))
    }

    // The user's projects, ascending by sidebar order, for the projects-first sidebar.
    func listProjects() async throws -> [Project] {
        let r = try await rpc("projects.list", [:])
        let raw = r["projects"] as? [[String: Any]] ?? []
        return raw.compactMap { Project(json: $0) }
    }

    // Create a project. Only the name is required; the daemon assigns a palette color when omitted.
    @discardableResult
    func createProject(name: String, color: String? = nil, instructions: String? = nil,
                       folder: String? = nil, branch: String? = nil) async throws -> Project? {
        var params: [String: Any] = ["name": name]
        if let color { params["color"] = color }
        if let instructions { params["instructions"] = instructions }
        if let folder { params["folder"] = folder }
        if let branch { params["branch"] = branch }
        let r = try await rpc("projects.create", params)
        guard let p = r["project"] as? [String: Any] else { return nil }
        return Project(json: p)
    }

    // Edit a project. The editor always sends every field; a nil folder/branch clears it (un-codes the
    // project) via JSON null. Returns the updated project.
    @discardableResult
    func updateProject(id: String, name: String, color: String, instructions: String,
                       folder: String?, branch: String?) async throws -> Project? {
        let params: [String: Any] = [
            "id": id,
            "name": name,
            "color": color,
            "instructions": instructions,
            "folder": folder ?? NSNull(),
            "branch": branch ?? NSNull(),
        ]
        let r = try await rpc("projects.update", params)
        guard let p = r["project"] as? [String: Any] else { return nil }
        return Project(json: p)
    }

    // Reorder the sidebar from a sequence of project ids; returns the new full ordering.
    @discardableResult
    func reorderProjects(orderedIds: [String]) async throws -> [Project] {
        let r = try await rpc("projects.reorder", ["orderedIds": orderedIds])
        let raw = r["projects"] as? [[String: Any]] ?? []
        return raw.compactMap { Project(json: $0) }
    }

    // File a session under a project, or pass nil to clear it back to a loose chat.
    func assignSession(sessionId: String, projectId: String?) async throws {
        _ = try await rpc("session.assign", ["sessionId": sessionId, "projectId": projectId ?? NSNull()])
    }

    // Branch a conversation at an event sequence. The source log is never rewritten.
    func forkSession(sourceSessionId: String, upToSeq: Int?) async throws -> String? {
        var params: [String: Any] = ["sourceSessionId": sourceSessionId]
        if let upToSeq { params["upToSeq"] = upToSeq }
        let r = try await rpc("session.fork", params)
        return r["sessionId"] as? String
    }

    // Edit a previous user message by creating a new branch and running the edited text there.
    func editMessage(sourceSessionId: String, userSeq: Int, text: String) async throws -> String? {
        let r = try await rpc("chat.edit", ["sourceSessionId": sourceSessionId, "userSeq": userSeq, "text": text])
        return r["sessionId"] as? String
    }

    // Set a conversation's access level (ask / read / full).
    func setAccess(sessionId: String, level: String) async throws {
        _ = try await rpc("session.access", ["sessionId": sessionId, "level": level])
    }

    // The whole grouped model menu from models.list {all:true}: the active provider's flat menu
    // (back-compat for callers that only want it) plus one group per configured provider, so the
    // pill can offer every provider's models and pin a conversation to the picked one.
    func listModels() async throws -> (models: [ModelOption], defaultId: String, groups: [ModelGroup]) {
        let r = try await rpc("models.list", ["all": true])
        let raw = r["models"] as? [[String: Any]] ?? []
        let models = raw.compactMap { ModelOption(json: $0) }
        let groups = (r["groups"] as? [[String: Any]] ?? []).compactMap { ModelGroup(json: $0) }
        return (models, r["defaultModel"] as? String ?? models.first?.id ?? "", groups)
    }

    // The real ability catalog from tools.list, in the same plain-language shape the iPhone uses for
    // "What Wotann can do." This is a trust surface, not a hardcoded marketing list.
    func listTools() async throws -> [ToolInfo] {
        let r = try await rpc("tools.list", [:])
        let raw = r["tools"] as? [[String: Any]] ?? []
        return raw.compactMap { ToolInfo(json: $0) }
    }

    // Set a conversation's model and (optionally) reasoning effort. A provider kind pins THIS
    // conversation to that configured provider (the grouped pill sends it for picks outside the
    // active group). The next turn reads all three from the session log and runs on them.
    func setModel(sessionId: String, model: String, effort: String?, provider: String? = nil) async throws {
        var params: [String: Any] = ["sessionId": sessionId, "model": model]
        if let effort { params["effort"] = effort }
        if let provider { params["provider"] = provider }
        _ = try await rpc("session.model", params)
    }

    // A past session's compact event projection, so the thread can rebuild the work-step feed without
    // replaying hundreds of repetitive perception frames from long CU/browser turns. The daemon keeps
    // raw logs append-only; compact mode preserves user/assistant text plus every consequential action.
    // Each event's data is carried as JSON text to stay Sendable across the actor boundary.
    func historyEvents(sessionId: String) async throws -> [HistoryEvent] {
        let r = try await rpc("session.history", ["sessionId": sessionId, "compact": true])
        let events = r["events"] as? [[String: Any]] ?? []
        return events.compactMap { event -> HistoryEvent? in
            guard let kind = event["kind"] as? String,
                  let dataDict = event["data"] as? [String: Any],
                  let json = try? JSONSerialization.data(withJSONObject: dataDict),
                  let text = String(data: json, encoding: .utf8) else { return nil }
            return HistoryEvent(seq: event["seq"] as? Int, kind: kind, dataJSON: text)
        }
    }

    // Reconnect tuning: a short first delay so a sleep/wake recovers promptly, growing for a daemon
    // that stays down, and a cap on consecutive empty attempts before the error is surfaced.
    private static let maxEmptyReconnects = 12
    private static func reconnectBackoff(_ streak: Int) -> UInt64 {
        let base: UInt64 = 500_000_000 // 0.5s
        let cap: UInt64 = 5_000_000_000 // 5s
        if streak <= 0 { return base }
        return min(base << UInt64(min(streak, 4)), cap) // 0.5, 1, 2, 4, then 5s
    }

    // The session's event channel, RESILIENT to dropped connections. It tracks the per-session `seq`
    // of every frame, and when the underlying stream drops (the Mac sleeps, the phone backgrounds, a
    // network blip, a daemon restart) it transparently reopens with `?last_seq=<seq>` so the daemon
    // replays the frames the client missed before resuming live - the consumer sees one continuous
    // stream and a turn never strands mid-flight. Mirrors the reconnect in src/cli/daemon-client.ts.
    // The loop ends only when the consuming task is cancelled (the conversation closed, or stop()).
    func events(sessionId: String, sinceSeq: Int? = nil) -> AsyncThrowingStream<SSEFrame, Error> {
        AsyncThrowingStream { continuation in
            let work = Task {
                var lastSeq = sinceSeq
                var emptyStreak = 0
                var lastError: Error?
                while !Task.isCancelled {
                    var gotFrame = false
                    do {
                        for try await frame in self.openEvents(sessionId: sessionId, sinceSeq: lastSeq) {
                            gotFrame = true
                            if let seq = frame.seq { lastSeq = seq } // remember where to resume on the next drop
                            continuation.yield(frame)
                        }
                    } catch is CancellationError {
                        break
                    } catch {
                        lastError = error // a transport drop; the loop reconnects below unless it has given up
                    }
                    if Task.isCancelled { break }
                    if gotFrame {
                        emptyStreak = 0 // the connection delivered something, so it is healthy
                    } else {
                        emptyStreak += 1
                        if emptyStreak >= Self.maxEmptyReconnects {
                            continuation.finish(throwing: lastError ?? DaemonError.badResponse)
                            return
                        }
                    }
                    try? await Task.sleep(nanoseconds: Self.reconnectBackoff(emptyStreak))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in work.cancel() }
        }
    }

    // One single connection to the event channel: yield decoded frames until the stream ends or the
    // task is cancelled. `events` wraps this in the reconnect loop. Uses a header-capable streaming
    // fetch (a URLSession data delegate), not the bare EventSource API, because the channel requires
    // an Authorization header. A reconnecting client passes `sinceSeq` so the daemon replays only the
    // frames newer than what it already saw. nonisolated: it reads only the immutable baseURL/token.
    nonisolated private func openEvents(sessionId: String, sinceSeq: Int?) -> AsyncThrowingStream<SSEFrame, Error> {
        var comps = URLComponents(url: baseURL.appendingPathComponent("events"), resolvingAgainstBaseURL: false)!
        var items = [URLQueryItem(name: "session", value: sessionId)]
        if let sinceSeq { items.append(URLQueryItem(name: "last_seq", value: String(sinceSeq))) }
        comps.queryItems = items
        var request = URLRequest(url: comps.url!)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding") // no compression on the live stream
        return SSEStream().start(request: request)
    }
}

// A delegate-based SSE reader. URLSession.bytes(...).lines proved unreliable against the Bun
// SSE server (the stream ended immediately with no frames). A data delegate that parses chunks
// in didReceive(data:) as they arrive is the dependable pattern every production SSE client uses.
private final class SSEStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private var continuation: AsyncThrowingStream<SSEFrame, Error>.Continuation?
    private var buffer = Data()
    private var session: URLSession?

    func start(request: URLRequest) -> AsyncThrowingStream<SSEFrame, Error> {
        AsyncThrowingStream { continuation in
            self.continuation = continuation
            let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
            self.session = session
            let task = session.dataTask(with: request)
            continuation.onTermination = { _ in
                task.cancel()
                session.invalidateAndCancel()
            }
            task.resume()
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            continuation?.finish(throwing: DaemonError.http(http.statusCode))
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        buffer.append(data)
        let separator = Data("\n\n".utf8)
        while let range = buffer.range(of: separator) {
            let frameData = buffer.subdata(in: buffer.startIndex..<range.lowerBound)
            buffer.removeSubrange(buffer.startIndex..<range.upperBound)
            if let frame = Self.parse(frameData) { continuation?.yield(frame) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error, (error as NSError).code != NSURLErrorCancelled {
            continuation?.finish(throwing: error)
        } else {
            continuation?.finish()
        }
    }

    private static func parse(_ data: Data) -> SSEFrame? {
        guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { return nil }
        var event = "message"
        var payload = ""
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("event: ") { event = String(line.dropFirst("event: ".count)) }
            else if line.hasPrefix("data: ") { payload = String(line.dropFirst("data: ".count)) }
        }
        return SSEFrame(event: event, payloadJSON: payload, seq: seq(in: payload))
    }

    // The per-session seq the daemon stamps into a frame's data, read once here so the reconnect path
    // does not re-parse every frame. Absent on the ready handshake and on heartbeat comments.
    private static func seq(in payload: String) -> Int? {
        guard !payload.isEmpty,
              let obj = try? JSONSerialization.jsonObject(with: Data(payload.utf8)) as? [String: Any]
        else { return nil }
        return obj["seq"] as? Int
    }
}

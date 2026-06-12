import Foundation

// Where the daemon, its state, and its token live - resolved so the app works the same whether it is
// run from the full codebase (dev) or shipped as a self-contained .app, and regardless of where it was
// launched from. A shipped app bundles a compiled daemon and keeps per-user state in Application Support;
// a dev build runs the daemon from the repo with bun and keeps state in the repo's .agent so existing
// work stays put. Every path has an env override so tests and power users can redirect it.
enum Workspace {
    private static var env: [String: String] { ProcessInfo.processInfo.environment }

    // The compiled daemon bundled inside a shipped .app (Contents/Resources/wotann-daemon, or next to
    // the app executable), or nil in a dev build (swift run) - which is also how we tell the two apart.
    static func bundledDaemonURL() -> URL? {
        if let url = Bundle.main.url(forResource: "wotann-daemon", withExtension: nil) { return url }
        if let exec = Bundle.main.executableURL?.deletingLastPathComponent().appendingPathComponent("wotann-daemon"),
           FileManager.default.isExecutableFile(atPath: exec.path) {
            return exec
        }
        return nil
    }

    // True when a compiled daemon is bundled (a shipped app), false in a dev build.
    static var isShipped: Bool { bundledDaemonURL() != nil }

    // The computer-use sidecar (#46 rung 3) the daemon spawns to drive native UI: bundled in a shipped
    // .app, or the dev build under the repo. Passed to the daemon as AGENT_CU_BIN so it finds it without
    // depending on its working directory. Nil when not built yet (the desktop verbs then say so cleanly).
    static func cuBinaryURL() -> URL? {
        if let url = Bundle.main.url(forResource: "wotann-cu", withExtension: nil) { return url }
        let dev = URL(fileURLWithPath: repoPath).appendingPathComponent("apps/macos/.build/debug/wotann-cu")
        return FileManager.default.isExecutableFile(atPath: dev.path) ? dev : nil
    }

    // The repo, for the dev fallback that runs `bun run daemon`.
    static var repoPath: String {
        env["AGENT_REPO"] ?? (NSHomeDirectory() + "/Projects/agentic-agent")
    }

    // Per-user state: token, sessions, memory, projects. ONE location for every variant (a dev run and
    // the shipped .app) under Application Support, so there is a single continuous memory and history
    // wherever you open Wotann - the product's continuity promise - with no dependence on a codebase on
    // disk. An AGENT_HOME override still wins (tests, power users, and a terminal `bun run daemon` that
    // wants to share this state). The token-discovery in isHealthy() still adopts a daemon a terminal
    // started at its own default (.agent), so a running daemon is reused wherever it put its token.
    static var dataDir: String {
        if let home = env["AGENT_HOME"] { return home }
        return NSHomeDirectory() + "/Library/Application Support/Wotann"
    }

    // The agent's default file root for loose chats (a code project overrides it with its folder). A
    // shipped app uses the user's home so it can help with their files (writes still ask, and path
    // confinement holds); a dev build uses the repo.
    static var workspaceRoot: String {
        if let workspace = env["AGENT_WORKSPACE"] { return workspace }
        return isShipped ? NSHomeDirectory() : repoPath
    }

    static var tokenPath: String {
        env["AGENT_TOKEN_PATH"] ?? (dataDir + "/token")
    }

    // Every place a daemon may have written its token, this variant's own first. A daemon can be
    // started three ways - a dev `swift run` app (repo .agent), a shipped .app (Application Support),
    // or a terminal `bun run daemon` (repo .agent) - and they all bind the same loopback port. So an
    // app of one variant should ADOPT whichever daemon is already running rather than spawn a second
    // that fights for the port and then stalls. DaemonHost probes these against the live daemon and
    // uses whichever token authenticates. Most users only ever run one variant, so the own path wins;
    // this just makes mixing them (and the phone) reliably share one engine.
    static var candidateTokenPaths: [String] {
        var paths = [tokenPath]
        let appSupport = NSHomeDirectory() + "/Library/Application Support/Wotann/token"
        let repoAgent = repoPath + "/.agent/token"
        for candidate in [appSupport, repoAgent] where !paths.contains(candidate) { paths.append(candidate) }
        return paths
    }

    // A running daemon that authenticates but lacks any of these is an older engine for this app build.
    // Refuse to adopt it so source/bundle changes cannot be mistaken for live behavior (#130).
    static let requiredDaemonMethods: Set<String> = [
        "health",
        "tools.list",
        "sessions.list",
        "approvals.pending",
        "questions.pending",
        "chat.answer",
        "auth.providers",
        "auth.removeProvider",
        "auth.setActive",
        "auth.useApiKey",
        "auth.usePlan",
        "cu.automationPermission",
        "cu.permission",
        "cu.screenPermission",
        "goals.create",
        "goals.delete",
        "goals.list",
        "goals.run",
        "goals.runs",
        "goals.reviewRun",
        "goals.triggerEvent",
        "goals.update",
        "artifacts.list",
        "artifacts.get",
        "artifacts.delete",
        "autonomy.briefing",
        "autonomy.settings",
        "autonomy.updateSettings",
        "bridge.restart",
        "bridge.status",
        "browser.allowlist",
        "browser.history",
        "browser.updateAllowlist",
        "memory.activity",
        "memory.approveSuggestion",
        "memory.create",
        "memory.dismissSuggestion",
        "memory.forgetSource",
        "memory.list",
        "memory.overview",
        "memory.privacy",
        "memory.recentRecall",
        "memory.recallSummary",
        "memory.scanRecent",
        "memory.search",
        "memory.scanSession",
        "memory.suggestions",
        "memory.update",
        "memory.updatePrivacy",
        "mcp.server",
        "mcp.server.install",
        "mcp.server.probe",
        "mcp.servers",
        "imports.preview",
        "imports.run",
        "imports.previewDirectory",
        "imports.runDirectory",
        "imports.runText",
        "recipes.list",
        "recipes.activate",
        "recipes.export",
        "recipes.import",
        "recipes.preapprove",
        "recipes.run",
        "recipes.schedule",
        "journal.latest",
        "improvements.latest",
        "persona.revertLatest",
    ]

    // Engine protocol covers source-level daemon/client contracts that are not visible as new RPC
    // methods, such as a tool keeping its name while gaining new behavior.
    static let requiredEngineProtocol = 105

    // Required core tool capabilities for this native app build. Browser and shell tools have user/env
    // kill-switches, so they are not adoption blockers here.
    static let requiredDaemonTools: Set<String> = [
        "desktop_list_windows",
        "desktop_focus_window",
        "desktop_list_controls",
        "desktop_read",
        "desktop_screenshot",
        "desktop_wait_for",
        "desktop_close_window",
        "desktop_click",
        "desktop_click_point",
        "desktop_double_click_point",
        "desktop_execute",
        "desktop_right_click_point",
        "desktop_drag_point",
        "desktop_type",
        "desktop_set_value",
        "desktop_key",
        "desktop_shortcut",
        "desktop_scroll",
        "finder_selection",
        "finder_open_selection",
        "spotlight_search",
        "make_admin_case",
    ]

    // Make sure the state dir exists before the daemon writes its token there on first run.
    static func ensureDataDir() {
        try? FileManager.default.createDirectory(atPath: dataDir, withIntermediateDirectories: true)
    }
}

// Starts and supervises the daemon so the user never opens a terminal. It reuses a daemon that is
// already running (one you started yourself), otherwise it spawns one through a login shell (so the
// PATH carries bun) and waits for it to answer before letting the app in. A daemon we spawned is
// terminated when the app quits; one we merely found is left alone.
@MainActor
@Observable
final class DaemonHost {
    static let shared = DaemonHost()

    enum Phase: Equatable {
        case starting
        case ready
        case failed(String)
    }

    var phase: Phase = .starting
    private var process: Process?
    private var spawned = false
    private var adoptionFailure: String?
    // The token file that actually authenticated against the running daemon (this variant's path, or
    // another variant's when we adopted its daemon). AppModel and BridgeHost read it so they talk to the
    // exact daemon the health check found. nil until the first successful health check.
    private(set) var activeTokenPath: String?

    func start() async {
        phase = .starting
        adoptionFailure = nil
        if await isHealthy() { phase = .ready; BridgeHost.shared.start(); return } // reuse a daemon that is already up
        if let adoptionFailure {
            phase = .failed(adoptionFailure)
            return
        }
        guard launch() else { return } // launch sets .failed on its own
        for _ in 0..<80 { // up to ~40s, enough for a cold start
            try? await Task.sleep(nanoseconds: 500_000_000)
            if await isHealthy() { phase = .ready; BridgeHost.shared.start(); return }
            if let adoptionFailure {
                phase = .failed(adoptionFailure)
                return
            }
        }
        phase = .failed("Wotann's engine did not come up in time. Try reopening the app.")
    }

    func stop() {
        BridgeHost.shared.stop()
        guard spawned else { return } // never stop a daemon we did not start
        process?.terminate()
        process = nil
        spawned = false
    }

    private func launch() -> Bool {
        Workspace.ensureDataDir()
        let task = Process()
        // The daemon writes its state to the per-user data dir and roots the agent's files at the chosen
        // workspace, both passed explicitly so they do not depend on where the app was launched from. The
        // augmented PATH matters for a Finder-launched app: it otherwise inherits a bare PATH and the
        // daemon could not find codex (sign-in) or Chrome, even when they are installed.
        var env = ProcessInfo.processInfo.environment
        env["AGENT_HOME"] = Workspace.dataDir
        env["AGENT_WORKSPACE"] = Workspace.workspaceRoot
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
        // Tell the daemon where the sidecars are, so shipped apps do not depend on a repo on disk.
        if let cu = Workspace.cuBinaryURL() { env["AGENT_CU_BIN"] = cu.path }
        if let bridge = Workspace.bridgeBinaryURL() {
            env["AGENT_BRIDGE_BIN"] = bridge.path
            env["AGENT_BRIDGE_KEY_PATH"] = Workspace.dataDir + "/bridge.key"
            env["AGENT_BRIDGE_DEVICES_PATH"] = Workspace.dataDir + "/bridge.devices.json"
            env["AGENT_BRIDGE_PAIRING_CODE_PATH"] = Workspace.dataDir + "/bridge.pairing-code"
            env["AGENT_BRIDGE_NODE_PATH"] = Workspace.dataDir + "/bridge.node"
        }
        if let daemon = Workspace.bundledDaemonURL() {
            // Shipped app: run the bundled, compiled daemon directly. No bun, no codebase needed.
            task.executableURL = daemon
            let logURL = URL(fileURLWithPath: Workspace.dataDir).appendingPathComponent("daemon.log")
            // Keep the previous run's log as daemon.log.1 - after a crash it is the only evidence.
            let previous = logURL.deletingLastPathComponent().appendingPathComponent("daemon.log.1")
            try? FileManager.default.removeItem(at: previous)
            try? FileManager.default.moveItem(at: logURL, to: previous)
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
            if let handle = try? FileHandle(forWritingTo: logURL) {
                task.standardOutput = handle
                task.standardError = handle
            }
        } else {
            // Dev: run the daemon from the repo through a login shell so the PATH carries bun.
            let command = "cd \(shellQuote(Workspace.repoPath)) && exec bun run daemon >> /tmp/wotann-daemon.log 2>&1"
            task.executableURL = URL(fileURLWithPath: "/bin/zsh")
            task.arguments = ["-lc", command]
        }
        task.environment = env
        do {
            try task.run()
            process = task
            spawned = true
            return true
        } catch {
            phase = .failed("Could not start Wotann's engine: \(error.localizedDescription)")
            return false
        }
    }

    // Is a daemon reachable? Tries each candidate token in turn; the daemon requires a valid bearer, so
    // a wrong or stale token returns non-2xx and we move on. The first token that authenticates is the
    // one belonging to the live daemon, so we remember its path and the app adopts that daemon - this is
    // what lets a dev run and a shipped .app (and a terminal `bun run daemon`) share one engine.
    private func isHealthy() async -> Bool {
        for path in Workspace.candidateTokenPaths {
            guard let token = DaemonConfig.loadToken(at: path) else { continue }
            switch await healthCheck(token: token) {
            case .healthy:
                activeTokenPath = path
                return true
            case .stale(let message):
                adoptionFailure = message
                return false
            case .unreachable:
                continue
            }
        }
        return false
    }

    private enum HealthProbe {
        case healthy
        case stale(String)
        case unreachable
    }

    private func healthCheck(token: String) async -> HealthProbe {
        var request = URLRequest(url: DaemonConfig.defaultBaseURL.appendingPathComponent("rpc"))
        request.httpMethod = "POST"
        request.timeoutInterval = 2
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["method": "health", "params": [:]])
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return .unreachable }
            guard let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (envelope["ok"] as? Bool) == true,
                  let result = envelope["result"] as? [String: Any]
            else { return .unreachable }
            guard let engineProtocol = result["engineProtocol"] as? Int,
                  engineProtocol >= Workspace.requiredEngineProtocol
            else {
                return .stale("An older Wotann engine is already running on port 7777. Restart Wotann so this app can use the current engine.")
            }
            guard let methods = result["rpcMethods"] as? [String] else {
                return .stale("An older Wotann engine is already running on port 7777. Quit the old app or restart the daemon so this build can use the current engine.")
            }
            let missing = Workspace.requiredDaemonMethods.subtracting(Set(methods)).sorted()
            guard missing.isEmpty else {
                return .stale("The Wotann engine already running on port 7777 is missing \(missing.joined(separator: ", ")). Restart Wotann or rebuild the app bundle before testing.")
            }
            guard let toolNames = result["toolNames"] as? [String] else {
                return .stale("An older Wotann engine is already running on port 7777. Restart Wotann so this app can use the current tools.")
            }
            let missingTools = Workspace.requiredDaemonTools.subtracting(Set(toolNames)).sorted()
            guard missingTools.isEmpty else {
                return .stale("The Wotann engine already running on port 7777 is missing \(missingTools.joined(separator: ", ")). Restart Wotann or rebuild the app bundle before testing.")
            }
            return .healthy
        } catch {
            return .unreachable
        }
    }
}

// Wrap a path in single quotes for a shell command, escaping any embedded single quote.
private func shellQuote(_ path: String) -> String {
    "'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'"
}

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

    // The repo, for the dev fallback that runs `bun run daemon`.
    static var repoPath: String {
        env["AGENT_REPO"] ?? (NSHomeDirectory() + "/Projects/agentic-agent")
    }

    // Per-user state: token, sessions, memory, projects. A shipped app uses Application Support so it
    // needs no codebase on disk; a dev build keeps using the repo's .agent so existing state stays.
    static var dataDir: String {
        if let home = env["AGENT_HOME"] { return home }
        return isShipped ? (NSHomeDirectory() + "/Library/Application Support/Wotann") : (repoPath + "/.agent")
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

    func start() async {
        phase = .starting
        if await isHealthy() { phase = .ready; BridgeHost.shared.start(); return } // reuse a daemon that is already up
        guard launch() else { return } // launch sets .failed on its own
        for _ in 0..<80 { // up to ~40s, enough for a cold start
            try? await Task.sleep(nanoseconds: 500_000_000)
            if await isHealthy() { phase = .ready; BridgeHost.shared.start(); return }
        }
        phase = .failed("Wotann's engine did not come up in time. Try reopening the app.")
    }

    func stop() {
        BridgeHost.shared.stop() // our bridge is always ours to stop, even when we reused the daemon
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
        if let daemon = Workspace.bundledDaemonURL() {
            // Shipped app: run the bundled, compiled daemon directly. No bun, no codebase needed.
            task.executableURL = daemon
            let logURL = URL(fileURLWithPath: Workspace.dataDir).appendingPathComponent("daemon.log")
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

    private func isHealthy() async -> Bool {
        guard let token = DaemonConfig.loadToken(at: Workspace.tokenPath) else { return false }
        var request = URLRequest(url: DaemonConfig.defaultBaseURL.appendingPathComponent("rpc"))
        request.httpMethod = "POST"
        request.timeoutInterval = 2
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["method": "health", "params": [:]])
        do {
            let (_, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse else { return false }
            return (200..<300).contains(http.statusCode)
        } catch {
            return false
        }
    }
}

// Wrap a path in single quotes for a shell command, escaping any embedded single quote.
private func shellQuote(_ path: String) -> String {
    "'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'"
}

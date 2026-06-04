import Foundation

// Where the daemon and its token live. In development this is the repo on disk; a shipped app
// will bundle the daemon and point here at its own resources. Override with AGENT_REPO.
enum Workspace {
    static var repoPath: String {
        ProcessInfo.processInfo.environment["AGENT_REPO"] ?? (NSHomeDirectory() + "/Projects/agentic-agent")
    }
    static var tokenPath: String {
        ProcessInfo.processInfo.environment["AGENT_TOKEN_PATH"] ?? (repoPath + "/.agent/token")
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
        if await isHealthy() { phase = .ready; return } // reuse a daemon that is already up
        guard launch() else { return } // launch sets .failed on its own
        for _ in 0..<80 { // up to ~40s, enough for a cold start
            try? await Task.sleep(nanoseconds: 500_000_000)
            if await isHealthy() { phase = .ready; return }
        }
        phase = .failed("Wotann's engine did not come up in time. Make sure bun is installed.")
    }

    func stop() {
        guard spawned else { return } // never stop a daemon we did not start
        process?.terminate()
        process = nil
        spawned = false
    }

    private func launch() -> Bool {
        let command = "cd \(shellQuote(Workspace.repoPath)) && exec bun run daemon >> /tmp/wotann-daemon.log 2>&1"
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/bin/zsh")
        task.arguments = ["-lc", command]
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

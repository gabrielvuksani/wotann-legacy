import Foundation

extension Workspace {
    // The wotann-bridge binary: bundled in a shipped .app, or the cargo-built one in a dev build. Nil
    // when it has not been built yet (the app then runs fine, just without the phone link).
    static func bridgeBinaryURL() -> URL? {
        if let url = Bundle.main.url(forResource: "wotann-bridge", withExtension: nil) { return url }
        let dev = URL(fileURLWithPath: repoPath).appendingPathComponent("crates/wotann-net/target/debug/wotann-bridge")
        return FileManager.default.isExecutableFile(atPath: dev.path) ? dev : nil
    }
}

// Runs the home-side P2P bridge so a paired phone can reach this Mac's daemon over an encrypted iroh
// link, and keeps it running so pairing JUST WORKS - no babysitting, no re-pairing:
//
//   - SINGLE bridge across app instances. The node id (the pairing address) is derived from a key file
//     shared by every variant, so two bridges running at once present the SAME id and their dials race
//     and fail. A non-blocking file lock makes exactly one instance the bridge owner; a second instance
//     (a dev build open next to the shipped app) does not spawn its own, it reads the owner's published
//     node id so its pair screen still works.
//   - A WATCHDOG. If the bridge process dies (a crash, an OS reap), it used to stay dead until the app
//     was relaunched, which read as "couldn't reach your Mac". It now respawns automatically, with a
//     backoff and a crash-loop guard so a genuinely broken bridge surfaces instead of spinning.
//
// The daemon token is passed as a FILE PATH (never inline), so the bridge reads it itself and it never
// appears in this process's arguments or the bridge's. The key persists the node id across restarts.
@MainActor
@Observable
final class BridgeHost {
    static let shared = BridgeHost()

    // The pairing address for this Mac, once the bridge has bound its endpoint (or read from the owner).
    var nodeID: String?
    // Short code new phones must present before the bridge proxies daemon RPCs for that device id.
    var pairingCode: String?
    // A human-readable reason the bridge could not start, if it did not (the app still works locally).
    var unavailable: String?

    private var process: Process?
    private var started = false           // start() has run and we have not stopped: idempotency guard
    private var intentionalStop = false   // a deliberate stop must not trigger the watchdog respawn
    private var daemonOwned = false       // true when the daemon owns and supervises the bridge process
    private var lockFD: Int32 = -1        // held for our lifetime when we are the bridge owner
    private var restarts = 0              // consecutive rapid respawns, for the crash-loop guard
    private var lastStart = Date.distantPast

    private var lockPath: String { Workspace.dataDir + "/bridge.lock" }
    private var nodePath: String { Workspace.dataDir + "/bridge.node" }
    private var keyPath: String { Workspace.dataDir + "/bridge.key" }
    private var pairingCodePath: String { Workspace.dataDir + "/bridge.pairing-code" }
    var devicesPath: String { Workspace.dataDir + "/bridge.devices.json" }

    var pairingPayload: String? {
        guard let nodeID else { return nil }
        guard let code = pairingCode, !code.isEmpty else { return nodeID }
        var components = URLComponents()
        components.scheme = "wotann"
        components.host = "pair"
        components.queryItems = [
            URLQueryItem(name: "node", value: nodeID),
            URLQueryItem(name: "code", value: code),
        ]
        return components.string ?? "\(nodeID)#\(code)"
    }

    // Start serving (idempotent). Acquire the single-bridge lock; the owner spawns and supervises the
    // bridge, a non-owner shows the owner's published node id.
    func start() {
        guard !started else { return }
        started = true
        intentionalStop = false
        pairingCode = ensurePairingCode()
        Task { @MainActor [weak self] in
            await self?.startFromDaemonOrFallback()
        }
    }

    func stop() {
        intentionalStop = true
        started = false
        if daemonOwned {
            daemonOwned = false
            nodeID = nil
            return
        }
        process?.terminationHandler = nil // do not let the watchdog fire on a deliberate stop
        process?.terminate()
        process = nil
        nodeID = nil
        if lockFD >= 0 {
            flock(lockFD, LOCK_UN)
            close(lockFD)
            lockFD = -1
        }
    }

    private func startFromDaemonOrFallback() async {
        if await adoptDaemonBridge() { return }
        guard started, !intentionalStop else { return }
        lockFD = acquireLock()
        if lockFD >= 0 {
            spawn()
        } else {
            adoptPublishedNode()
        }
    }

    // Launch the bridge once. Its first stdout line is the node id; capture and publish it. A
    // terminationHandler turns an exit into a watchdog respawn unless we stopped it on purpose.
    private func spawn() {
        daemonOwned = false
        guard let bin = Workspace.bridgeBinaryURL() else {
            unavailable = "The phone bridge has not been built yet, so this Mac is not reachable from your phone."
            return
        }
        let task = Process()
        task.executableURL = bin
        // The token file the daemon actually answered to (DaemonHost adopts whichever variant's daemon is
        // running), so the bridge injects the right bearer rather than this variant's own path.
        let tokenPath = DaemonHost.shared.activeTokenPath ?? Workspace.tokenPath
        task.arguments = [DaemonConfig.defaultBaseURL.absoluteString, tokenPath, keyPath, devicesPath, pairingCodePath]

        let out = Pipe()
        task.standardOutput = out
        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            let id = text.split(separator: "\n").first.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let id, !id.isEmpty else { return }
            handle.readabilityHandler = nil
            Task { @MainActor [weak self] in self?.publishNode(id) }
        }
        task.terminationHandler = { [weak self] _ in
            Task { @MainActor [weak self] in self?.handleExit() }
        }

        do {
            lastStart = Date()
            try task.run()
            process = task
            unavailable = nil
        } catch {
            unavailable = "Could not start the phone bridge: \(error.localizedDescription)"
        }
    }

    // The bridge exited. If we did not stop it on purpose, bring it back so the link self-heals. A run
    // that lasted a while is healthy, so reset the counter; otherwise back off, and after several rapid
    // deaths give up and say so rather than spin forever.
    private func handleExit() {
        process = nil
        guard started, !intentionalStop, lockFD >= 0 else { return }
        if Date().timeIntervalSince(lastStart) > 30 { restarts = 0 }
        restarts += 1
        guard restarts <= 5 else {
            unavailable = "The phone bridge keeps stopping. Reopen Wotann to try again."
            return
        }
        let delaySeconds = min(pow(2.0, Double(restarts - 1)), 30) // 1, 2, 4, 8, 16, capped at 30
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delaySeconds * 1_000_000_000))
            guard let self, self.started, !self.intentionalStop, self.process == nil else { return }
            self.spawn()
        }
    }

    // Remember the node id and publish it so a non-owner instance can show the same pairing address.
    private func publishNode(_ id: String) {
        nodeID = id
        Workspace.ensureDataDir()
        try? id.write(toFile: nodePath, atomically: true, encoding: .utf8)
    }

    // Another instance owns the bridge; surface its published node id (it may take a moment to appear).
    private func adoptPublishedNode() {
        daemonOwned = false
        unavailable = nil
        Task { @MainActor [weak self] in
            guard let self else { return }
            for _ in 0..<20 {
                if let id = try? String(contentsOfFile: self.nodePath, encoding: .utf8)
                    .trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty {
                    self.nodeID = id
                    self.pairingCode = self.readPairingCode()
                    return
                }
                try? await Task.sleep(nanoseconds: 500_000_000)
            }
        }
    }

    // Prefer the daemon-owned bridge when the current daemon knows about it. That makes pairing survive
    // app-window lifecycle and gives the app one inspectable source of truth through bridge.status. If
    // the daemon is old/unconfigured, return false so the existing UI-owned fallback still works.
    private func adoptDaemonBridge() async -> Bool {
        guard let tokenPath = DaemonHost.shared.activeTokenPath,
              let token = DaemonConfig.loadToken(at: tokenPath)
        else { return false }

        var sawConfiguredDaemonBridge = false
        for _ in 0..<60 {
            guard started, !intentionalStop else { return true }
            guard let status = await daemonBridgeStatus(token: token) else { return false }
            guard status["configured"] as? Bool == true else { return false }
            sawConfiguredDaemonBridge = true

            if let code = status["pairingCode"] as? String, !code.isEmpty {
                pairingCode = code
            } else if pairingCode == nil {
                pairingCode = readPairingCode()
            }

            if let id = status["nodeId"] as? String,
               !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                nodeID = id
                daemonOwned = true
                unavailable = nil
                return true
            }

            if let reason = status["unavailable"] as? String, !reason.isEmpty {
                unavailable = reason
            } else {
                unavailable = nil
            }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }

        if sawConfiguredDaemonBridge {
            daemonOwned = true
            if pairingCode == nil { pairingCode = readPairingCode() }
            if unavailable == nil {
                unavailable = "The phone bridge is still starting. Reopen Pair if it does not appear."
            }
            return true
        }
        return false
    }

    private func daemonBridgeStatus(token: String) async -> [String: Any]? {
        var request = URLRequest(url: DaemonConfig.defaultBaseURL.appendingPathComponent("rpc"))
        request.httpMethod = "POST"
        request.timeoutInterval = 2
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["method": "bridge.status", "params": [:]])
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
            guard let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (envelope["ok"] as? Bool) == true
            else { return nil }
            return envelope["result"] as? [String: Any]
        } catch {
            return nil
        }
    }

    // A non-blocking exclusive lock: the first instance gets it and owns the bridge; a later instance
    // fails and becomes a reader. The lock is an open fd held for our lifetime - the OS releases it if we
    // crash, so a stale lock never strands the bridge.
    private func acquireLock() -> Int32 {
        Workspace.ensureDataDir()
        let fd = open(lockPath, O_CREAT | O_RDWR, 0o600)
        guard fd >= 0 else { return -1 }
        if flock(fd, LOCK_EX | LOCK_NB) != 0 {
            close(fd)
            return -1
        }
        return fd
    }

    private func ensurePairingCode() -> String {
        Workspace.ensureDataDir()
        if let existing = readPairingCode() {
            return existing
        }
        let alphabet = Array("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
        var rng = SystemRandomNumberGenerator()
        let code = String((0..<8).compactMap { _ in alphabet.randomElement(using: &rng) })
        try? code.write(toFile: pairingCodePath, atomically: true, encoding: .utf8)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: pairingCodePath)
        return code
    }

    private func readPairingCode() -> String? {
        guard let raw = try? String(contentsOfFile: pairingCodePath, encoding: .utf8) else { return nil }
        let normalized = raw.filter { $0.isLetter || $0.isNumber }.uppercased()
        return normalized.count >= 6 ? normalized : nil
    }
}

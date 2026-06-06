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
// link. DaemonHost starts it once the daemon is healthy and stops it on quit. The bridge prints its
// node id (the pairing address) on its first stdout line; we capture that and expose it for the
// pair-your-phone screen. The daemon token is passed as a FILE PATH (never inline), so the bridge
// reads it itself and it never appears in this process's arguments or the bridge's.
@MainActor
@Observable
final class BridgeHost {
    static let shared = BridgeHost()

    // The pairing address for this Mac, once the bridge has bound its endpoint.
    var nodeID: String?
    // A human-readable reason the bridge could not start, if it did not (the app still works locally).
    var unavailable: String?

    private var process: Process?

    func start() {
        guard process == nil else { return } // already serving
        guard let bin = Workspace.bridgeBinaryURL() else {
            unavailable = "The phone bridge has not been built yet, so this Mac is not reachable from your phone."
            return
        }
        let task = Process()
        task.executableURL = bin
        // The token file the daemon actually answered to (DaemonHost adopts whichever variant's daemon
        // is running), so the bridge injects the right bearer rather than this variant's own path.
        let tokenPath = DaemonHost.shared.activeTokenPath ?? Workspace.tokenPath
        // The bridge persists its iroh key here so this Mac's pairing id is the SAME on every launch.
        // It lives in the one unified data dir (not a variant-specific path), so a dev build and the
        // shipped app present the same id and a paired phone keeps reaching this Mac across restarts.
        let keyPath = Workspace.dataDir + "/bridge.key"
        task.arguments = [DaemonConfig.defaultBaseURL.absoluteString, tokenPath, keyPath]

        // Read the bridge's first stdout line (its node id) and stop listening once we have it.
        let out = Pipe()
        task.standardOutput = out
        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            let id = text.split(separator: "\n").first.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let id, !id.isEmpty else { return }
            handle.readabilityHandler = nil
            Task { @MainActor [weak self] in self?.nodeID = id }
        }

        do {
            try task.run()
            process = task
        } catch {
            unavailable = "Could not start the phone bridge: \(error.localizedDescription)"
        }
    }

    func stop() {
        process?.terminate()
        process = nil
        nodeID = nil
    }
}

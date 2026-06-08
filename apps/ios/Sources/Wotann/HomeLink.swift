import Foundation
import UIKit

enum LinkError: Error, LocalizedError {
    case notConnected
    case transport(String)
    case rpc(String)
    case badResponse

    var errorDescription: String? {
        switch self {
        case .notConnected: return "Not connected to your Mac yet."
        case .transport(let m): return m
        case .rpc(let m): return m
        case .badResponse: return "Your Mac sent something unexpected."
        }
    }
}

// The transport to the home Mac, the iOS counterpart of the Mac app's DaemonClient. It speaks the
// SAME daemon envelope (`{method, params}` over /rpc, SSE frames over /events) but carries it over the
// wotann-net P2P link instead of HTTP: WotannClient.rpc for one-shot calls, WotannClient.subscribe for
// the live event stream. All the agent's intelligence stays on the Mac; this is transport only.
//
// The FFI's rpc and connect block the calling thread (they drive an iroh round trip on a shared Rust
// runtime), so they run on a background queue and surface as async. subscribe is non-blocking: it hands
// a sink to Rust, which calls back per frame from a runtime thread, and we bridge those into a stream.
final class HomeLink: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.wotann.homelink", attributes: .concurrent)
    private let lock = NSLock()
    private var client: WotannClient?
    private let deviceKeyFile: String = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent("Wotann", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base.appendingPathComponent("phone.device.key").path
    }()

    var isConnected: Bool { currentClient() != nil }

    // Synchronous lock access kept out of any async context (so it never holds across a suspension).
    private func currentClient() -> WotannClient? {
        lock.lock(); defer { lock.unlock() }
        return client
    }

    private func store(_ newClient: WotannClient?) {
        lock.lock(); client = newClient; lock.unlock()
    }

    // Dial the home Mac by its pairing id (its public key, from the pair-your-phone screen). iroh finds
    // it by key over any network. Blocks while binding this device's endpoint, so it runs off the main
    // thread; throws if the id is malformed or the endpoint cannot bind.
    func connect(nodeId: String) async throws {
        do {
            let connected = try await background {
                try WotannClient.connectPersisted(homeNodeId: nodeId, deviceKeyFile: self.deviceKeyFile)
            }
            store(connected)
        } catch {
            // The FFI throws a raw NetError ("connect to peer" etc.); never show that. A failed dial means
            // the Mac is asleep, Wotann is not open on it, or the pairing id is stale - say so plainly.
            throw LinkError.transport("Couldn't reach your Mac. Make sure it is awake and Wotann is open on it, then try again.")
        }
    }

    func disconnect() {
        store(nil)
    }

    // This device's own node id, once connected (shown on the pairing/account screen).
    func deviceID() async -> String? {
        guard let client = currentClient() else { return nil }
        return try? await background { client.deviceId() }
    }

    @discardableResult
    func checkIn(pairingCode: String?) async throws -> [String: Any] {
        let bundle = Bundle.main
        let device = await MainActor.run {
            (
                name: UIDevice.current.name,
                platform: "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
            )
        }
        var params: [String: Any] = [
            "name": device.name,
            "platform": device.platform,
        ]
        if let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String, !version.isEmpty {
            params["appVersion"] = version
        }
        if let code = pairingCode?.trimmingCharacters(in: .whitespacesAndNewlines), !code.isEmpty {
            params["pairingCode"] = code
        }
        return try await rpc("devices.checkIn", params)
    }

    // One RPC against the home daemon, carried over iroh. Builds the daemon's own envelope, sends it,
    // and unwraps `{ok, result, error}` exactly as the Mac client does, so a daemon-side failure throws
    // a readable message rather than returning an empty result.
    @discardableResult
    func rpc(_ method: String, _ params: [String: Any] = [:]) async throws -> [String: Any] {
        guard let client = currentClient() else { throw LinkError.notConnected }
        let envelope = try JSONSerialization.data(withJSONObject: ["method": method, "params": params])
        let body = String(decoding: envelope, as: UTF8.self)
        let responseText = try await background { try client.rpc(body: body) }
        guard let obj = try? JSONSerialization.jsonObject(with: Data(responseText.utf8)) as? [String: Any] else {
            throw LinkError.badResponse
        }
        if let ok = obj["ok"] as? Bool, ok == false {
            throw LinkError.rpc((obj["error"] as? [String: Any])?["message"] as? String ?? "\(method) failed")
        }
        return obj["result"] as? [String: Any] ?? [:]
    }

    // The live event stream for a session, as an async sequence of parsed frames. Subscribe is
    // non-blocking; Rust reads frames off the link and calls the sink, which yields them here. The
    // subscription is held by the termination handler for the stream's life and cancelled when the
    // consuming task ends (the Stage closes), so the reader and its iroh stream are torn down cleanly.
    func events(session: String, sinceSeq: Int? = nil) -> AsyncThrowingStream<SSEFrame, Error> {
        AsyncThrowingStream { continuation in
            guard let client = currentClient() else {
                continuation.finish(throwing: LinkError.notConnected)
                return
            }
            let sink = FrameSink(
                onFrame: { continuation.yield($0) },
                onEnd: { error in
                    if let error { continuation.finish(throwing: LinkError.transport(error)) }
                    else { continuation.finish() }
                }
            )
            let subscription = client.subscribe(
                session: session,
                lastSeq: sinceSeq.map { UInt64($0) },
                sink: sink
            )
            continuation.onTermination = { _ in subscription.cancel() }
        }
    }

    // Run a blocking FFI call on the background queue and surface it as async, so a round trip never
    // holds the main thread or a cooperative-pool thread.
    private func background<T>(_ work: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async { continuation.resume(with: Result { try work() }) }
        }
    }
}

// Bridges the Rust EventSink callbacks (called on a transport thread) into the async stream. Parses
// each raw SSE frame here; a heartbeat comment parses to nil and is skipped.
private final class FrameSink: EventSink, @unchecked Sendable {
    private let emitFrame: (SSEFrame) -> Void
    private let emitEnd: (String?) -> Void

    init(onFrame: @escaping (SSEFrame) -> Void, onEnd: @escaping (String?) -> Void) {
        self.emitFrame = onFrame
        self.emitEnd = onEnd
    }

    func onFrame(frame: String) {
        if let parsed = SSEFrame.parse(frame) { emitFrame(parsed) }
    }

    func onEnd(error: String?) {
        emitEnd(error)
    }
}

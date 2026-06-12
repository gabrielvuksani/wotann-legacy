import Foundation
import Network

// Wake touch (#172 rung 3): a sleeping Mac's wake beacon (`_wotann._tcp`, registered by the
// daemon) is parked with the network's sleep proxy - an Apple TV, HomePod, or capable router.
// Opening ONE TCP connection to it wakes the Mac in seconds. So when the real link cannot
// connect and this phone is on the local network, resolve the beacon, send a single SYN, and
// let the caller retry the link. No data crosses; waking is the entire protocol.
enum WakeTouch {
    static func touchSleepingMac(timeout: TimeInterval = 3) async -> Bool {
        await withCheckedContinuation { continuation in
            let state = TouchState(continuation: continuation)
            let browser = NWBrowser(for: .bonjour(type: "_wotann._tcp", domain: nil), using: .tcp)
            state.browser = browser
            browser.browseResultsChangedHandler = { results, _ in
                guard let first = results.first else { return }
                state.touch(endpoint: first.endpoint)
            }
            browser.start(queue: .global(qos: .userInitiated))
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) {
                state.finish(woke: false)
            }
        }
    }
}

// The browse/touch lifecycle behind one continuation; the lock keeps the racy callbacks
// (browse results, connection state, timeout) from double-resuming it.
private final class TouchState: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<Bool, Never>?
    private var connection: NWConnection?
    var browser: NWBrowser?

    init(continuation: CheckedContinuation<Bool, Never>) {
        self.continuation = continuation
    }

    func touch(endpoint: NWEndpoint) {
        lock.lock()
        guard continuation != nil, connection == nil else {
            lock.unlock()
            return
        }
        let connection = NWConnection(to: endpoint, using: .tcp)
        self.connection = connection
        lock.unlock()
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready, .failed, .cancelled:
                // The SYN went out either way - for a sleeping Mac that IS the wake.
                self?.finish(woke: true)
            default:
                break
            }
        }
        connection.start(queue: .global(qos: .userInitiated))
    }

    func finish(woke: Bool) {
        lock.lock()
        guard let continuation else {
            lock.unlock()
            return
        }
        self.continuation = nil
        let connection = self.connection
        let browser = self.browser
        self.connection = nil
        self.browser = nil
        lock.unlock()
        connection?.cancel()
        browser?.cancel()
        continuation.resume(returning: woke)
    }
}

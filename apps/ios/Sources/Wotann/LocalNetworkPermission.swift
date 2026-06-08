import Foundation
import Network

private final class LocalNetworkProbeCompletion: @unchecked Sendable {
    private let lock = NSLock()
    private var finished = false

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard !finished else { return false }
        finished = true
        return true
    }
}

enum LocalNetworkPermissionPrimer {
    private static let primedKey = "wotann.localNetworkPermissionPrimed"

    static var primed: Bool {
        UserDefaults.standard.bool(forKey: primedKey)
    }

    static func request() async -> Bool {
        if primed { return true }
        return await withCheckedContinuation { continuation in
            let queue = DispatchQueue(label: "dev.wotann.local-network-primer")
            let browser = NWBrowser(for: .bonjour(type: "_wotann._tcp", domain: nil), using: .udp)
            let completion = LocalNetworkProbeCompletion()

            @Sendable func finish() {
                guard completion.claim() else { return }
                browser.cancel()
                UserDefaults.standard.set(true, forKey: primedKey)
                continuation.resume(returning: true)
            }

            browser.stateUpdateHandler = { state in
                switch state {
                case .ready, .failed:
                    finish()
                default:
                    break
                }
            }
            browser.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 4.0) {
                finish()
            }
        }
    }
}

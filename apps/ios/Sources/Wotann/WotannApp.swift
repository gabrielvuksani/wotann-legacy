import SwiftUI

// The iOS app entry point. For now it shows a link probe that proves the Rust transport (WotannNet)
// links and its generated binding works on a phone; the real RootView (pairing then the workspace)
// replaces the probe's body in the next slice.
@main
struct WotannApp: App {
    var body: some Scene {
        WindowGroup {
            LinkProbeView()
        }
    }
}

// A throwaway probe: bind a local iroh node through the FFI and show its protocol and id. If this
// renders a real 64-character node id, the xcframework + UniFFI binding are wired correctly for iOS.
struct LinkProbeView: View {
    @State private var status = "binding the transport..."

    var body: some View {
        VStack(spacing: 12) {
            Text("Wotann").font(.largeTitle.weight(.bold))
            Text(status)
                .font(.footnote.monospaced())
                .multilineTextAlignment(.center)
                .padding()
        }
        .task {
            // Binding is synchronous in the FFI today, so do it off the main actor and report back.
            let result = await Task.detached { () -> String in
                do {
                    let node = try WotannNode()
                    return "alpn: \(node.alpn())\nnode: \(node.id())"
                } catch {
                    return "error: \(error)"
                }
            }.value
            status = result
        }
    }
}

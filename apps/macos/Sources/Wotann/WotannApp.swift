import SwiftUI
import AppKit

// The desktop app: Wotann. A thin client over the daemon, where all the agent's intelligence
// lives. Today is the home, a Thread is the conversation, and consent is gated inline.
@main
struct WotannApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}

// Launched from the command line during development, the process needs to claim a dock
// icon and pull its window to the front, which a bundled app would get for free.
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        print("Wotann is running. Close the window to quit.")
    }

    // Name the window Wotann and hide the title text for a clean title bar. Runs once the
    // window exists; idempotent across reactivations.
    func applicationDidBecomeActive(_ notification: Notification) {
        for window in NSApp.windows {
            window.title = "Wotann"
            window.titleVisibility = .hidden
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

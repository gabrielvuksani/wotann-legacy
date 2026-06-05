import SwiftUI
import AppKit

// The desktop app: Wotann. A thin client over the daemon, where all the agent's intelligence
// lives. Today is the home, a Thread is the conversation, and consent is gated inline.
@main
struct WotannApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            RootContainer()
        }
    }
}

// Holds the window on the launch page until the daemon answers, then hands off to the real app.
// So the user just opens Wotann; the engine starts itself underneath.
struct RootContainer: View {
    @State private var host = DaemonHost.shared

    var body: some View {
        Group {
            if host.phase == .ready {
                RootView()
            } else {
                LaunchView(phase: host.phase, retry: { Task { await host.start() } })
            }
        }
        .preferredColorScheme(.light) // match the pinned Aqua appearance (warm-paper design is light-only)
        .task { await host.start() }
    }
}

// Launched from the command line during development, the process needs to claim a dock
// icon and pull its window to the front, which a bundled app would get for free.
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        // Wotann's design is a single warm, paper-and-ink light aesthetic. Pin the whole app to the
        // light (Aqua) appearance so it renders as designed even when the system is in dark mode -
        // otherwise the AppKit sidebar material goes dark while the content stays light, and the
        // dark ink text on the now-dark sidebar becomes unreadable. A real dark palette is a separate
        // design pass, not yet specced. This covers the AppKit chrome; the views also ask for light.
        NSApp.appearance = NSAppearance(named: .aqua)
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

    // Stop the daemon we started so quitting Wotann leaves nothing running behind it.
    func applicationWillTerminate(_ notification: Notification) {
        DaemonHost.shared.stop()
    }
}

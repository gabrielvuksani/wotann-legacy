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
        ZStack {
            // Paper painted behind everything, into the safe areas (the notch / menu-bar strip and the
            // toolbar region), so no part of the window shows its black default background in
            // fullscreen. The chrome then matches the app's background instead of going black.
            Theme.paper.ignoresSafeArea()
            Group {
                if host.phase == .ready {
                    RootView()
                } else {
                    LaunchView(phase: host.phase, retry: { Task { await host.start() } })
                }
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
        // Re-apply the chrome whenever a window enters or leaves fullscreen: fullscreen otherwise
        // exposes a black strip where the (now empty) title bar sits, because the content view does
        // not extend into it. Reconfiguring there (paper background, full-size content) keeps it paper.
        let center = NotificationCenter.default
        for name in [NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
            center.addObserver(forName: name, object: nil, queue: .main) { note in
                if let window = note.object as? NSWindow { AppDelegate.configure(window) }
            }
        }
        print("Wotann is running. Close the window to quit.")
    }

    // The warm paper that the design's content sits on, so any exposed window chrome matches it.
    private static let paper = NSColor(srgbRed: 0xED / 255.0, green: 0xEA / 255.0, blue: 0xE3 / 255.0, alpha: 1.0)

    // Make the window chrome match the paper design: hidden title, transparent title bar over a paper
    // background, and a full-size content view so the content reaches the very top edge instead of
    // leaving a black title-bar strip (the worst of it in fullscreen). Idempotent.
    static func configure(_ window: NSWindow) {
        window.title = "Wotann"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isOpaque = true
        window.backgroundColor = paper
        window.styleMask.insert(.fullSizeContentView)
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        for window in NSApp.windows { AppDelegate.configure(window) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    // Stop the daemon we started so quitting Wotann leaves nothing running behind it.
    func applicationWillTerminate(_ notification: Notification) {
        DaemonHost.shared.stop()
    }
}

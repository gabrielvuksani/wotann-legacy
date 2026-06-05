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
            // Paper painted behind everything, into the safe areas, so the window never shows its
            // black default background where the content does not reach (e.g. the toolbar region).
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

// Launched from the command line during development, the process needs to claim a dock icon and
// pull its window to the front, which a bundled app would get for free. It also keeps the window
// chrome on-brand (paper background, no separator hairline) and shows the title in fullscreen, where
// a populated toolbar (the New conversation action lives there) reads as an intentional top bar
// instead of an empty strip.
@MainActor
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

    // The warm paper that the design's content sits on, so any exposed window chrome matches it.
    private static let paper = NSColor(srgbRed: 0xED / 255.0, green: 0xEA / 255.0, blue: 0xE3 / 255.0, alpha: 1.0)

    // Keep the window chrome on-brand: the brand title (always shown), a transparent title bar over a
    // paper background, a full-size content view, and no separator hairline.
    // Idempotent; re-run on activation because SwiftUI rebuilds window state.
    func configure(_ window: NSWindow) {
        window.title = "Wotann"
        // Pin the WINDOW (titlebar + toolbar + content) to the light Aqua appearance, not just the
        // app. The app-level pin alone lets the toolbar's material resolve against a dark system on
        // some redraws, so it flips black when you click into the content. Pinning the window closes
        // that escape hatch, so the toolbar stays paper.
        window.appearance = NSAppearance(named: .aqua)
        window.titleVisibility = .visible
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.isOpaque = true
        window.backgroundColor = AppDelegate.paper
        window.styleMask.insert(.fullSizeContentView)
        addNewConversationAccessory(to: window)
    }

    // Pin the New conversation button to the top-right as a title-bar accessory, not a SwiftUI toolbar
    // item: the toolbar re-resolved its placement on detail swaps and fullscreen transitions and threw
    // it to the left, while a trailing accessory is held top-right by the window server. Added once.
    private func addNewConversationAccessory(to window: NSWindow) {
        let id = NSUserInterfaceItemIdentifier("wotann.newConversation")
        guard !window.titlebarAccessoryViewControllers.contains(where: { $0.identifier == id }) else { return }
        let host = NSHostingView(rootView: NewConversationButton())
        host.frame = NSRect(x: 0, y: 0, width: 184, height: 38)
        let accessory = NSTitlebarAccessoryViewController()
        accessory.identifier = id
        accessory.layoutAttribute = .trailing
        accessory.view = host
        window.addTitlebarAccessoryViewController(accessory)
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        for window in NSApp.windows { configure(window) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    // Stop the daemon we started so quitting Wotann leaves nothing running behind it.
    func applicationWillTerminate(_ notification: Notification) {
        DaemonHost.shared.stop()
    }
}

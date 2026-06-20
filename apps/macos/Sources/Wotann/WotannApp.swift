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

        MenuBarExtra("Wotann", systemImage: "sparkles") {
            WotannMenuBarMenu()
        }
        .menuBarExtraStyle(.menu)
    }
}

// Holds the window on the launch page until the daemon answers, then hands off to the real app.
// So the user just opens Wotann; the engine starts itself underneath.
struct RootContainer: View {
    @State private var host = DaemonHost.shared
    @AppStorage(MacAppearance.storageKey) private var appearanceRaw = MacAppearance.defaultRaw
    @AppStorage(ThemePack.storageKey) private var themePackRaw = ThemePack.nightfall.rawValue

    private var appearance: MacAppearance {
        MacAppearance(rawValue: appearanceRaw) ?? .dark
    }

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
        .preferredColorScheme(appearance.scheme)
        // No root .id() on the pack: the Theme tokens and Theme.display observe CurrentTheme.shared
        // (Theme.swift), so a pack switch re-skins the tree in place and keeps the sidebar selection,
        // the detail navigation, and scroll position. Re-identifying here would rebuild that state away.
        .onChange(of: appearanceRaw) { _, raw in MacAppearance.apply(rawValue: raw) }
        .onChange(of: themePackRaw) { _, raw in
            // Mirror the @AppStorage source of truth into the observable so the reactive tokens re-skin
            // in place, then nudge the imperative NSWindow background (not a SwiftUI-reactive surface).
            CurrentTheme.shared.pack = ThemePack(rawValue: raw) ?? .nightfall
            MacAppearance.apply(rawValue: appearanceRaw)
        }
        .task {
            MacAppearance.apply(rawValue: appearanceRaw)
            await host.start()
        }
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
        MacAppearance.apply()
        NSApp.activate(ignoringOtherApps: true)
        print("Wotann is running. Close the window to quit.")
    }

    // Keep the window chrome on-brand: the brand title (always shown), a transparent title bar over a
    // paper background, a full-size content view, and no separator hairline.
    // Idempotent; re-run on activation because SwiftUI rebuilds window state.
    func configure(_ window: NSWindow) {
        window.title = "Wotann"
        window.appearance = MacAppearance.current.nsAppearance
        window.titleVisibility = .visible
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.isOpaque = true
        window.backgroundColor = Theme.paperNSColor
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

private struct WotannMenuBarMenu: View {
    private let chrome = AppChrome.shared

    var body: some View {
        Button {
            revealWotann()
        } label: {
            Label("Open Wotann", systemImage: "macwindow")
        }

        Button {
            revealWotann()
            NotificationCenter.default.post(name: .wotannNewConversation, object: nil)
        } label: {
            Label("New conversation", systemImage: "square.and.pencil")
        }
        .disabled(!chrome.signedIn)

        Divider()

        Label(chrome.signedIn ? "Ready" : "Setup needed", systemImage: chrome.signedIn ? "checkmark.circle" : "exclamationmark.circle")
            .foregroundStyle(chrome.signedIn ? Theme.ok : Theme.accent)

        Divider()

        Button {
            NSApp.terminate(nil)
        } label: {
            Label("Quit Wotann", systemImage: "power")
        }
        .keyboardShortcut("q")
    }

    private func revealWotann() {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        if let keyWindow = NSApp.windows.first(where: { $0.isKeyWindow }) {
            keyWindow.makeKeyAndOrderFront(nil)
            return
        }
        if let visibleWindow = NSApp.windows.first(where: { $0.isVisible }) {
            visibleWindow.makeKeyAndOrderFront(nil)
            return
        }
        NSApp.windows.first?.makeKeyAndOrderFront(nil)
    }
}

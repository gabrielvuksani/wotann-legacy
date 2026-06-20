import SwiftUI

// The iOS app: a thin remote control of your home Mac's agent, built to the locked design language
// (an AI workspace, not a chatbot - you watch the agent operate your computer and direct it). The Mac
// holds the brain; this connects over the wotann-net P2P link and renders the work.
@main
struct WotannApp: App {
    @State private var app = AppModel()
    @State private var appLock = AppLock()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ZStack {
                RootView()
                if appLock.isBlocking {
                    AppLockGate(lock: appLock)
                }
            }
                .environment(app)
                .environment(appLock)
                .tint(Ink.clay)
                // Dark by default; follows the You > Appearance setting. Set at the window root so it themes
                // the whole app, the secondary tabs, and the full-screen thread cover alike.
                .preferredColorScheme(app.colorScheme)
                // No root .id() on the pack: the Ink tokens and display font observe CurrentTheme.shared
                // (Theme.swift), so a pack switch re-skins the tree in place and keeps the NavigationStack,
                // its path, and scroll position. Re-identifying here would rebuild that state away (bug #3).
                .task {
                    appLock.refreshAvailability()
                    app.loadShortcutHandoff()
                    await appLock.unlockIfNeeded()
                }
                // Returning to the foreground (from sleep, an app switch, or a network change) reconnects
                // if the link dropped, so a returning user lands back in their work instead of a stale
                // "couldn't reach your Mac". The first connect on cold launch is handled by RootView.
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        app.loadShortcutHandoff()
                        Task { await appLock.unlockIfNeeded() }
                        Task { await app.reconnectIfNeeded() }
                    } else if phase == .inactive || phase == .background {
                        appLock.lockForBackground()
                    }
                }
        }
    }
}

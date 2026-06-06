import SwiftUI

// The iOS app: a thin remote control of your home Mac's agent, built to the locked design language
// (an AI workspace, not a chatbot - you watch the agent operate your computer and direct it). The Mac
// holds the brain; this connects over the wotann-net P2P link and renders the work.
@main
struct WotannApp: App {
    @State private var app = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .tint(Ink.clay)
        }
    }
}

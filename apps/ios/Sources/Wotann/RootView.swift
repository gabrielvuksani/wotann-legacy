import SwiftUI

typealias ThreadOpenAction = (ThreadModel) -> Void

enum AccountRoute: Hashable {
    case settings
    case activity
}

// Routes between pairing and the workspace. Until a Mac is paired and reachable you see the pairing
// screen; once connected you land in Mission Control. On launch with a Mac already paired it connects
// straight away, so a returning user lands in their work.
struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Group {
            if app.isPaired, app.connection == .connected, app.auth?.ready == true {
                IPhoneAccessGateView {
                    WorkspaceShell()
                }
            } else if app.isPaired, app.connection == .connected {
                RemoteSetupView()
            } else {
                PairingView()
            }
        }
        .task {
            if app.isPaired, app.connection == .idle { await app.connect() }
        }
    }
}

// The signed-in shell: the four roots in the system tab bar. On iOS 26 this is the native Liquid Glass
// tab bar (the system chrome adopts it automatically, the one place glass belongs per the design); the
// same code renders the standard tab bar on any earlier OS, so it degrades on its own with no fallback to
// maintain. Conversations are hosted by this shell so thread UI replaces the tab tree instead of sitting
// above hidden-but-accessible underlying screens.
struct WorkspaceShell: View {
    enum Root: Hashable { case workspace, artifacts, memory, you }
    @Environment(AppModel.self) private var app
    @State private var root: Root = .workspace
    @State private var activeThread: ThreadModel?
    @State private var accountPath: [AccountRoute] = []

    var body: some View {
        ZStack {
            if let model = activeThread {
                ThreadView(model: model, openSession: { sessionId, title in
                    openThread(ThreadModel(sessionId: sessionId, title: title, link: app.link, isNew: false))
                }, close: {
                    activeThread = nil
                })
            } else {
                tabShell
            }
        }
        .tint(Ink.clay)
        .toolbar(app.threadCoverVisible ? .hidden : .visible, for: .tabBar)
        .task {
            app.loadShortcutHandoff()
            applyPendingShortcutDestination()
        }
        .onChange(of: app.pendingShortcutDestination) { _, _ in
            applyPendingShortcutDestination()
        }
        .onChange(of: app.nextSharedIntake?.id) { _, id in
            if id != nil { root = .workspace }
        }
    }

    private var tabShell: some View {
        TabView(selection: $root) {
            Tab("Workspace", systemImage: "square.grid.2x2", value: Root.workspace) {
                MissionControlView(activeThread: $activeThread)
            }
            Tab("Artifacts", systemImage: "doc.text", value: Root.artifacts) {
                ArtifactsView(openThread: openThread)
            }
            Tab("Memory", systemImage: "bookmark", value: Root.memory) {
                MemoryView(openThread: openThread)
            }
            Tab("You", systemImage: "person.crop.circle", value: Root.you) {
                NavigationStack(path: $accountPath) {
                    AccountView()
                        .navigationDestination(for: AccountRoute.self) { route in
                            switch route {
                            case .settings:
                                SettingsView(openThread: openThread)
                            case .activity:
                                ActivityView()
                            }
                        }
                }
            }
        }
    }

    private func openThread(_ model: ThreadModel) {
        activeThread = model
    }

    private func applyPendingShortcutDestination() {
        guard let destination = app.consumeShortcutDestination() else { return }
        switch destination {
        case .workspace: root = .workspace
        case .artifacts: root = .artifacts
        case .memory: root = .memory
        case .you: root = .you
        }
    }
}

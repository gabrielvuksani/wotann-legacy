import SwiftUI

// The shell. The sidebar is projects-first (see Sidebar.swift): conversations live under their
// projects and a loose Chats section, not in a separate tab. The sidebar keeps a FIXED width (one
// value, not a min/ideal/max range): a range let AppKit settle the divider at a different point on
// each toggle, the snap that read as cheap. With a fixed width and the balanced style, toggling
// just slides the divider and the detail expands smoothly. The detail shows the open conversation,
// or the selected destination (Today / Memory / Activity).
struct RootView: View {
    @State private var section: SidebarSection = .today
    @State private var app = AppModel()
    @State private var bridge = BridgeHost.shared
    @State private var columns: NavigationSplitViewVisibility = .all

    var body: some View {
        // The daemon is up by now (RootContainer held the launch page until then). Before showing the
        // app, find out whether it is signed in: a not-signed-in daemon shows the onboarding wizard, so
        // a first turn never fails with a cryptic auth error. auth is nil only for the moment it takes
        // to ask, covered by a calm connecting state so the app never flashes before the wizard.
        Group {
            if app.auth == nil {
                connecting
            } else if !(app.auth?.ready ?? true) {
                OnboardingView(app: app)
            } else if app.needsPermissionsOnboarding || needsPhoneLinkOnboarding {
                OnboardingView(app: app)
            } else {
                mainShell
            }
        }
        .task { app.connectIfNeeded() }
        // When the Canvas opens, step the projects sidebar aside so the conversation rail and the
        // Canvas take the whole window (the locked design's Canvas spans both columns); restore it
        // when the Canvas collapses.
        .onChange(of: canvasOpen) { _, open in
            withAnimation(.easeInOut(duration: 0.24)) { columns = open ? .detailOnly : .all }
        }
    }

    private var canvasOpen: Bool { app.openThread?.openArtifact != nil }

    private var needsPhoneLinkOnboarding: Bool {
        app.auth?.ready == true &&
            !app.permissionsOnboardingDone &&
            bridge.nodeID == nil &&
            bridge.unavailable == nil
    }

    private var mainShell: some View {
        NavigationSplitView(columnVisibility: $columns) {
            Sidebar(app: app, section: section) { picked in
                section = picked
                app.closeThread() // a destination tap always navigates, leaving any open conversation
            }
            .navigationSplitViewColumnWidth(248)
        } detail: {
            // New conversation lives top-right in a title-bar accessory (see AppDelegate), not here -
            // the SwiftUI toolbar kept re-resolving its placement to the left on detail swaps and
            // fullscreen transitions. The accessory asks for a new chat over a notification.
            detail
        }
        .navigationSplitViewStyle(.balanced)
        .frame(minWidth: 940, idealWidth: 1060, minHeight: 640, idealHeight: 740)
        .toolbarBackground(Theme.paper, for: .windowToolbar)
        .toolbarBackground(.visible, for: .windowToolbar)
        .onReceive(NotificationCenter.default.publisher(for: .wotannNewConversation)) { _ in
            app.newChat(projectId: nil)
        }
    }

    private var connecting: some View {
        ZStack {
            Theme.paper.ignoresSafeArea()
            ProgressView().controlSize(.small)
        }
    }

    // The detail surface: the open conversation, or the selected destination.
    @ViewBuilder private var detail: some View {
        if let thread = app.openThread {
            ThreadView(
                model: thread,
                onClose: { app.closeThread() },
                onNewProject: { app.projectSheet = .new },
                onOpenBranch: { id in
                    app.openSession(id: id)
                    app.refreshSessions()
                }
            )
        } else {
            switch section {
            case .today:
                TodayView(app: app)
            case .memory:
                MemoryView(app: app)
            case .artifacts:
                ArtifactsView(app: app)
            case .recipes:
                RecipesView(app: app)
            case .activity:
                ActivityView(
                    entries: app.activity,
                    browserHistory: app.browserHistory,
                    onOpen: { app.openSession(id: $0) },
                    onRefreshActivity: { app.refreshActivity() },
                    onRefreshBrowser: { kind, query, ok, verified, rollback in
                        app.refreshBrowserHistory(kind: kind, query: query, ok: ok, verified: verified, rollback: rollback)
                    }
                )
            case .devices:
                DevicesView()
            case .settings:
                SettingsView(app: app)
            }
        }
    }
}

// A full-page wrapper around the ComingSoon card, for destinations not built out yet.
private struct ComingSoonPage: View {
    let title: String
    let note: String

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(title)
                    .font(.largeTitle.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                ComingSoon(title: "Coming soon", note: note)
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .frame(maxWidth: 800, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
    }
}

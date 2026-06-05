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
    @State private var columns: NavigationSplitViewVisibility = .all

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            Sidebar(app: app, section: section) { picked in
                section = picked
                app.closeThread() // a destination tap always navigates, leaving any open conversation
            }
            .navigationSplitViewColumnWidth(248)
        } detail: {
            if let thread = app.openThread {
                ThreadView(model: thread, onClose: { app.closeThread() })
            } else {
                switch section {
                case .today:
                    TodayView(
                        sessions: app.sessions,
                        approvals: app.pendingApprovals,
                        activity: app.activity,
                        auth: app.auth,
                        onAsk: { app.startConversation($0) },
                        onOpen: { app.openSession($0) },
                        onOpenSessionId: { app.openSession(id: $0) },
                        onApprove: { app.respondToApproval($0, approved: $1) },
                        onRefresh: { app.refreshToday() }
                    )
                case .memory:
                    ComingSoonPage(title: "Memory", note: "What Wotann remembers about you will live here.")
                case .activity:
                    ActivityView(
                        entries: app.activity,
                        onOpen: { app.openSession(id: $0) },
                        onRefresh: { app.refreshActivity() }
                    )
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
        .frame(minWidth: 940, idealWidth: 1060, minHeight: 640, idealHeight: 740)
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

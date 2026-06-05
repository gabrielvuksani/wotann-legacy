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
            // The toolbar is anchored to the DETAIL, not the split view: that pins the New conversation
            // action to the detail's trailing edge (top-right). Putting it on the split view left the
            // placement ambiguous, so it first resolved into the sidebar region (left) and only jumped
            // right after the first interaction - the reflow glitch on click.
            detail
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        // A native prominent button tinted ink: the style IS the fill, so there is no
                        // second background plate behind a custom pill (the halo). An explicit centered
                        // HStack (not Label, which baseline-aligns the icon a hair high) keeps the icon
                        // and text on one optical center. Labeled, matching DESIGN-LOCKED's newbtn.
                        Button { app.newChat(projectId: nil) } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "square.and.pencil")
                                Text("New conversation").fontWeight(.medium)
                            }
                            .font(.system(size: 13))
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Theme.ink)
                        .help("New conversation")
                    }
                }
        }
        .navigationSplitViewStyle(.balanced)
        .frame(minWidth: 940, idealWidth: 1060, minHeight: 640, idealHeight: 740)
        .toolbarBackground(Theme.paper, for: .windowToolbar)
        .toolbarBackground(.visible, for: .windowToolbar)
    }

    // The detail surface: the open conversation, or the selected destination. The New conversation
    // action in DESIGN-LOCKED sits top-right - that is where screens #2 and #3 will keep their
    // controls too, so it is the detail's primary action.
    @ViewBuilder private var detail: some View {
        if let thread = app.openThread {
            ThreadView(model: thread, onClose: { app.closeThread() })
        } else {
            switch section {
            case .today:
                TodayView(app: app)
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

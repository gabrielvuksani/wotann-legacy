import SwiftUI

enum Section: String, CaseIterable, Identifiable, Hashable {
    case today = "Today"
    case conversations = "Conversations"
    case memory = "Memory"
    case activity = "Activity"

    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .today: return "house"
        case .conversations: return "bubble.left.and.bubble.right"
        case .memory: return "brain"
        case .activity: return "list.bullet"
        }
    }
}

// The shell. The sidebar has a FIXED width (one value, not a min/ideal/max range): a range let
// AppKit settle the divider at a different point on each toggle, which is the snap that read as
// cheap. With a fixed width and the balanced style, toggling just slides the divider and the
// detail expands smoothly into the freed space. We own columnVisibility so the toggle is a single
// clean state change. The sidebar selection is drawn by hand in clay rather than left to List,
// whose focused selection AppKit repaints with the system accent (blue).
struct RootView: View {
    @State private var section: Section = .today
    @State private var app = AppModel()
    @State private var columns: NavigationSplitViewVisibility = .all

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            Sidebar(selected: section) { picked in
                section = picked
                app.closeThread() // a sidebar tap always navigates, leaving any open conversation
            }
            .navigationSplitViewColumnWidth(224)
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
                        onAsk: { app.startConversation($0) },
                        onOpen: { app.openSession($0) },
                        onOpenSessionId: { app.openSession(id: $0) },
                        onApprove: { app.respondToApproval($0, approved: $1) },
                        onRefresh: { app.refreshToday() }
                    )
                case .conversations:
                    ConversationsView(
                        sessions: app.sessions,
                        onOpen: { app.openSession($0) },
                        onRefresh: { app.refreshSessions() }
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

private struct Sidebar: View {
    let selected: Section
    let onPick: (Section) -> Void

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(Section.allCases) { item in
                    SidebarRow(item: item, isSelected: selected == item) {
                        onPick(item)
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.top, 8)

            Spacer(minLength: 0)

            SidebarFooter()
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }
}

// A full-page wrapper around the ComingSoon card, for sidebar sections not built out yet.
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

private struct SidebarRow: View {
    let item: Section
    let isSelected: Bool
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: item.symbol)
                    .font(.system(size: 13))
                    .frame(width: 18)
                Text(item.rawValue)
                    .font(.system(size: 13, weight: isSelected ? .semibold : .regular))
                Spacer(minLength: 0)
            }
            .foregroundStyle(isSelected ? Theme.accent : Theme.ink)
            .padding(.horizontal, 9)
            .padding(.vertical, 7)
            .background(
                RoundedRectangle(cornerRadius: 7)
                    .fill(isSelected ? Theme.accentSoft : (hover ? Theme.ink.opacity(0.05) : Color.clear))
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}

private struct SidebarFooter: View {
    var body: some View {
        HStack(spacing: 9) {
            ZStack {
                RoundedRectangle(cornerRadius: 7).fill(Theme.ink)
                Text("W")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.white)
            }
            .frame(width: 24, height: 24)

            VStack(alignment: .leading, spacing: 1) {
                Text("Wotann")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                HStack(spacing: 5) {
                    Circle().fill(Theme.ok).frame(width: 5, height: 5)
                    Text("all caught up")
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.ink2)
                }
            }
            Spacer()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.hair).frame(height: 0.5)
        }
    }
}

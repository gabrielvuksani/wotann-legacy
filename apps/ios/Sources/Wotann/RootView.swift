import SwiftUI

// Routes between pairing and the workspace. Until a Mac is paired and reachable you see the pairing
// screen; once connected you land in Mission Control. On launch with a Mac already paired it connects
// straight away, so a returning user lands in their work.
struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Group {
            if app.isPaired, app.connection == .connected {
                WorkspaceShell()
            } else {
                PairingView()
            }
        }
        .task {
            if app.isPaired, app.connection == .idle { await app.connect() }
        }
    }
}

// The signed-in shell: Mission Control plus the calm bottom nav from the locked design (Workspace,
// Activity, Memory, You). The Stage and the Ledger are full-screen pushes from Mission Control, so the
// nav belongs to the four roots, not to the watch surfaces.
struct WorkspaceShell: View {
    enum Tab: Hashable { case workspace, activity, memory, you }
    @State private var tab: Tab = .workspace

    var body: some View {
        ZStack(alignment: .bottom) {
            Ink.paper.ignoresSafeArea()
            content
                .safeAreaInset(edge: .bottom) { BottomNav(tab: $tab) }
        }
    }

    @ViewBuilder private var content: some View {
        switch tab {
        case .workspace: MissionControlView()
        case .activity: ActivityView()
        case .memory: MemoryView()
        case .you: AccountView()
        }
    }
}

// The bottom nav: paper with a hairline top, the active item in clay. SF Symbols stand in for the
// design's crafted line icons (native, and the "crafted icons, never emoji" rule).
struct BottomNav: View {
    @Binding var tab: WorkspaceShell.Tab

    var body: some View {
        HStack(spacing: 0) {
            item(.workspace, "square.grid.2x2", "Workspace")
            item(.activity, "waveform.path.ecg", "Activity")
            item(.memory, "bookmark", "Memory")
            item(.you, "person.crop.circle", "You")
        }
        .padding(.top, 10)
        .padding(.horizontal, 6)
        .background(Ink.card.opacity(0.94))
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
    }

    private func item(_ which: WorkspaceShell.Tab, _ symbol: String, _ label: String) -> some View {
        let on = tab == which
        return Button {
            tab = which
        } label: {
            VStack(spacing: 4) {
                Image(systemName: symbol).font(.system(size: 19, weight: .regular))
                Text(label).font(.system(size: 9.5, weight: .semibold))
            }
            .foregroundStyle(on ? Ink.clay : Ink.ink3)
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.plain)
    }
}

import SwiftUI

// The sidebar's three fixed destinations. Conversations are no longer a destination here: they
// live in the sidebar itself, grouped under their projects (and a loose Chats section). The
// sidebar IS the navigation.
enum SidebarSection: String, CaseIterable, Identifiable, Hashable {
    case today = "Today"
    case memory = "Memory"
    case activity = "Activity"

    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .today: return "house"
        case .memory: return "brain"
        case .activity: return "list.bullet"
        }
    }
}

// The projects-first sidebar: a prominent "New conversation", the three nav destinations, then the
// user's projects (each a colored letter-tile with its chats hanging off a guide line, reorderable,
// with a per-project new-chat) and a loose Chats section, over a Settings + identity footer.
struct Sidebar: View {
    @Bindable var app: AppModel
    let section: SidebarSection
    let onPick: (SidebarSection) -> Void

    @State private var creatingProject = false
    @State private var newProjectName = ""

    private var openSessionId: String? { app.openThread?.sessionId }

    var body: some View {
        VStack(spacing: 0) {
            NewConversationButton { app.newChat(projectId: nil) }
                .padding(.horizontal, 8)
                .padding(.top, 8)

            VStack(alignment: .leading, spacing: 2) {
                ForEach(SidebarSection.allCases) { item in
                    NavRow(item: item, isSelected: app.openThread == nil && section == item) {
                        onPick(item)
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.top, 4)

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    projectsHeader
                    ForEach(app.projects) { project in
                        ProjectBlock(
                            app: app,
                            project: project,
                            openSessionId: openSessionId,
                            collapsed: app.collapsedProjects.contains(project.id)
                        )
                    }

                    if !app.looseChats.isEmpty || app.projects.isEmpty {
                        chatsHeader
                        VStack(spacing: 1) {
                            ForEach(app.looseChats) { chat in
                                SidebarChatRow(
                                    app: app,
                                    chat: chat,
                                    isSelected: chat.id == openSessionId,
                                    indented: false
                                )
                            }
                        }
                        .padding(.horizontal, 8)
                    }
                }
                .padding(.bottom, 8)
            }

            SidebarFooter()
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .onAppear { app.refreshShell() }
        .alert("New project", isPresented: $creatingProject) {
            TextField("Project name", text: $newProjectName)
            Button("Cancel", role: .cancel) { newProjectName = "" }
            Button("Create") {
                app.createProject(name: newProjectName)
                newProjectName = ""
            }
        } message: {
            Text("A project keeps related chats together and can carry standing instructions.")
        }
    }

    private var projectsHeader: some View {
        HStack(spacing: 0) {
            Text("PROJECTS").font(.system(size: 10.5, weight: .bold)).tracking(0.7).foregroundStyle(Theme.ink3)
            Spacer(minLength: 0)
            Button { creatingProject = true } label: {
                Image(systemName: "plus").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .help("New project")
        }
        .padding(.horizontal, 17)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }

    private var chatsHeader: some View {
        HStack(spacing: 0) {
            Text("CHATS").font(.system(size: 10.5, weight: .bold)).tracking(0.7).foregroundStyle(Theme.ink3)
            Spacer(minLength: 0)
            Button { app.newChat(projectId: nil) } label: {
                Image(systemName: "plus").font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .help("New chat")
        }
        .padding(.horizontal, 17)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }
}

// The primary action. A clean elevated tile (warm surface, hairline, soft shadow) with the brand's
// one clay accent on the compose mark, rather than a heavy solid-black block that fought the paper
// sidebar. It lifts a touch and warms its border on hover.
private struct NewConversationButton: View {
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                Text("New conversation")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 8.5)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
            .overlay(
                RoundedRectangle(cornerRadius: 9)
                    .strokeBorder(hover ? Theme.accent.opacity(0.45) : Theme.hair2, lineWidth: 0.5)
            )
            .shadow(color: .black.opacity(hover ? 0.08 : 0.045), radius: hover ? 6 : 3, y: hover ? 2 : 1)
            .offset(y: hover ? -0.5 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in withAnimation(.easeOut(duration: 0.16)) { hover = isOn } }
    }
}

private struct NavRow: View {
    let item: SidebarSection
    let isSelected: Bool
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: item.symbol).font(.system(size: 13)).frame(width: 18)
                Text(item.rawValue).font(.system(size: 13, weight: isSelected ? .semibold : .regular))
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
            Image(systemName: "gearshape").font(.system(size: 13)).foregroundStyle(Theme.ink2)
            Text("Settings").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Theme.ink2)
            Spacer()
            ZStack {
                RoundedRectangle(cornerRadius: 6).fill(Theme.ink)
                Text("G").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
            }
            .frame(width: 22, height: 22)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hair).frame(height: 0.5) }
    }
}

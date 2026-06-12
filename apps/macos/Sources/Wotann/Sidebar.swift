import SwiftUI

// The sidebar's three fixed destinations. Conversations are no longer a destination here: they
// live in the sidebar itself, grouped under their projects (and a loose Chats section). The
// sidebar IS the navigation.
enum SidebarSection: String, CaseIterable, Identifiable, Hashable {
    case today = "Today"
    case memory = "Memory"
    case artifacts = "Artifacts"
    case recipes = "Recipes"
    case activity = "Activity"
    case devices = "Devices"
    case settings = "Settings"

    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .today: return "house"
        case .memory: return "bookmark"
        case .artifacts: return "doc.on.doc"
        case .recipes: return "arrow.triangle.2.circlepath"
        case .activity: return "list.bullet"
        case .devices: return "iphone"
        case .settings: return "gearshape"
        }
    }
}

// The projects-first sidebar: a prominent "New conversation", the three nav destinations, then the
// user's projects (each a colored letter-tile with its chats hanging off a guide line, reorderable,
// with a per-project new-chat) and a loose Chats section, over an identity-style Pair button plus
// the bottom-right Settings gear.
struct Sidebar: View {
    @Bindable var app: AppModel
    let section: SidebarSection
    let onPick: (SidebarSection) -> Void

    private var openSessionId: String? { app.openThread?.sessionId }

    var body: some View {
        VStack(spacing: 0) {
            // New conversation now lives in the window's top-right toolbar (see RootView), not here.
            VStack(alignment: .leading, spacing: 2) {
                ForEach(SidebarSection.allCases.filter { $0 != .settings && $0 != .devices }) { item in
                    NavRow(item: item, isSelected: app.openThread == nil && section == item) {
                        onPick(item)
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.top, 10)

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

            SidebarFooter(
                pairSelected: app.openThread == nil && section == .devices,
                settingsSelected: app.openThread == nil && section == .settings,
                onSettings: {
                    onPick(.settings)
                    app.closeThread()
                },
                onPair: {
                    onPick(.devices)
                    app.closeThread()
                }
            )
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .onAppear { app.refreshShell() }
        .sheet(item: $app.projectSheet) { sheet in
            // One editor for both: a new project (create on save) or an existing one (update on save).
            ProjectEditor(
                existing: { if case .edit(let p) = sheet { return p } else { return nil } }(),
                onSave: { name, color, instructions, folder, branch in
                    if case .edit(let p) = sheet {
                        app.updateProject(id: p.id, name: name, color: color, instructions: instructions, folder: folder, branch: branch)
                    } else {
                        app.createProject(name: name, color: color, instructions: instructions, folder: folder, branch: branch)
                    }
                    app.projectSheet = nil
                },
                onCancel: { app.projectSheet = nil }
            )
        }
    }

    private var projectsHeader: some View {
        HStack(spacing: 0) {
            Text("PROJECTS").font(.system(size: 10.5, weight: .bold)).tracking(0.7).foregroundStyle(Theme.ink3)
            Spacer(minLength: 0)
            Button { app.projectSheet = .new } label: {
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
    let pairSelected: Bool
    let settingsSelected: Bool
    let onSettings: () -> Void
    let onPair: () -> Void
    @State private var settingsHover = false
    @State private var pairHover = false

    var body: some View {
        HStack(spacing: 10) {
            Button(action: onPair) {
                ZStack(alignment: .bottomTrailing) {
                    Circle()
                        .fill(pairSelected || pairHover ? Theme.accent : Theme.ink)
                    Text("W")
                        .font(.system(size: 12.5, weight: .semibold, design: .serif))
                        .foregroundStyle(pairSelected || pairHover ? Theme.onAccent : Theme.onInk)
                    Circle()
                        .fill(Theme.paper)
                        .frame(width: 12, height: 12)
                        .overlay {
                            Image(systemName: "iphone")
                                .font(.system(size: 7, weight: .bold))
                                .foregroundStyle(pairSelected || pairHover ? Theme.accent : Theme.ink2)
                        }
                }
                .frame(width: 30, height: 30)
                .background(
                    Circle()
                        .fill(pairSelected ? Theme.accentSoft : (pairHover ? Theme.ink.opacity(0.05) : .clear))
                        .padding(-4)
                )
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .onHover { pairHover = $0 }
            .help("Pair your phone")
            Spacer()
            Button(action: onSettings) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7)
                        .fill(settingsSelected ? Theme.accentSoft : (settingsHover ? Theme.ink.opacity(0.05) : .clear))
                    Image(systemName: "gearshape")
                        .font(.system(size: 13, weight: settingsSelected ? .semibold : .regular))
                        .foregroundStyle(settingsSelected ? Theme.accent : Theme.ink2)
                }
                .frame(width: 28, height: 28)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { settingsHover = $0 }
            .help("Open Settings")
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hair).frame(height: 0.5) }
    }
}

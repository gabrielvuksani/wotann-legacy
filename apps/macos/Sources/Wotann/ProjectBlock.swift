import SwiftUI

// One project in the sidebar: a colored letter-tile with the project name, a chevron to collapse
// it, and (when open) its chats hanging off a guide line plus a per-project "new chat". The header
// is draggable and a drop target, so projects reorder by dragging one onto another.
struct ProjectBlock: View {
    @Bindable var app: AppModel
    let project: Project
    let openSessionId: String?
    let collapsed: Bool

    @State private var hover = false
    @State private var dropTargeted = false

    private var chats: [SessionSummary] { app.chats(in: project.id) }

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            header
            if !collapsed {
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(chats) { chat in
                        SidebarChatRow(app: app, chat: chat, isSelected: chat.id == openSessionId, indented: true)
                    }
                    newChatRow
                }
                .padding(.leading, 19)
                .overlay(alignment: .leading) {
                    Rectangle().fill(Theme.hair2).frame(width: 1.5).padding(.leading, 8)
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 1)
    }

    private var header: some View {
        HStack(spacing: 9) {
            ZStack {
                RoundedRectangle(cornerRadius: 6).fill(project.color)
                Text(project.initial).font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
            }
            .frame(width: 21, height: 21)

            Text(project.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
            if project.isCode {
                Text("code").font(.system(size: 10, weight: .medium)).foregroundStyle(Theme.ink3)
            }
            Spacer(minLength: 0)
            Image(systemName: collapsed ? "chevron.right" : "chevron.down")
                .font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.ink3)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: 8)
                .fill(dropTargeted ? Theme.accentSoft : (hover ? Theme.ink.opacity(0.035) : Color.clear))
        )
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .onTapGesture { app.toggleProject(project.id) }
        .contextMenu {
            Button("Edit project\u{2026}") { app.projectSheet = .edit(project) }
            Button("New chat") { app.newChat(projectId: project.id) }
        }
        .draggable(project.id)
        .dropDestination(for: String.self) { items, _ in
            guard let draggedId = items.first, draggedId != project.id else { return false }
            app.moveProject(draggedId, before: project.id)
            return true
        } isTargeted: { dropTargeted = $0 }
    }

    private var newChatRow: some View {
        Button { app.newChat(projectId: project.id) } label: {
            HStack(spacing: 8) {
                Image(systemName: "plus").font(.system(size: 10, weight: .semibold))
                Text("New chat").font(.system(size: 12))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Theme.ink3)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// A conversation row in the sidebar, used both indented under a project and flat in the loose Chats
// section. Shows the title and, on the right, a real "Needs you" when a consent request is parked
// for this chat, otherwise the relative time. Selecting it opens the conversation.
struct SidebarChatRow: View {
    @Bindable var app: AppModel
    let chat: SessionSummary
    let isSelected: Bool
    let indented: Bool

    @State private var hover = false

    private var needsYou: Bool { app.pendingApprovals.contains { $0.sessionId == chat.id } }

    var body: some View {
        Button { app.openSession(chat) } label: {
            HStack(spacing: 8) {
                if needsYou {
                    Circle().stroke(Theme.accent, lineWidth: 2).frame(width: 8, height: 8)
                }
                Text(chat.title)
                    .font(.system(size: 12.5, weight: isSelected ? .semibold : .regular))
                    .foregroundStyle(isSelected ? Theme.ink : Theme.ink2)
                    .lineLimit(1)
                Spacer(minLength: 6)
                if needsYou {
                    Text("Needs you").font(.system(size: 10.5, weight: .semibold)).foregroundStyle(Theme.accent)
                } else {
                    Text(shortRelative(chat.lastActivity)).font(.system(size: 10.5)).foregroundStyle(Theme.ink3)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 7)
                    .fill(isSelected ? Theme.surface : (hover ? Theme.ink.opacity(0.04) : Color.clear))
            )
            .overlay(isSelected ? RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.hair, lineWidth: 0.5) : nil)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .contextMenu {
            Button("Open") { app.openSession(chat) }
            Button("Save as recipe") { app.saveRecipe(sessionId: chat.id, name: chat.title) }
            moveMenu
        }
    }

    @ViewBuilder private var moveMenu: some View {
        Menu("Move to") {
            Button {
                app.moveChat(chat.id, projectId: nil)
            } label: {
                if chat.projectId == nil { Label("No project", systemImage: "checkmark") }
                else { Text("No project") }
            }
            if !app.projects.isEmpty { Divider() }
            ForEach(app.projects) { project in
                Button {
                    app.moveChat(chat.id, projectId: project.id)
                } label: {
                    if chat.projectId == project.id { Label(project.name, systemImage: "checkmark") }
                    else { Text(project.name) }
                }
            }
        }
    }
}

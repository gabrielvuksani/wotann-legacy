import SwiftUI

// The masthead context bar. Idle leads with the serif wordmark; working leads with a calm "on your Mac"
// presence (the work itself is the hero below, so the bar stays quiet). On the right: the project chip
// (switch context) and a clay "+" to start. No greeting, no chat composer.
struct ContextBar: View {
    @Environment(AppModel.self) private var app
    let isWorking: Bool
    @Binding var menuOpen: Bool
    let onNew: () -> Void
    let onNewProject: () -> Void

    var body: some View {
        HStack(spacing: 9) {
            if isWorking {
                HStack(spacing: 6) {
                    PulseDot()
                    Text("on \(app.macName ?? "your Mac")")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                        .minimumScaleFactor(0.82)
                        .fixedSize(horizontal: false, vertical: true)
                }
            } else {
                Text("Wotann").font(.display(21)).foregroundStyle(Ink.ink)
            }
            Spacer(minLength: 8)
            ProjectChip(menuOpen: $menuOpen)
            // The + is the create hub: a new chat, or a new project (the first way to make a context from
            // the phone, which was not exposed before).
            Menu {
                Button { onNew() } label: { Label("New chat", systemImage: "plus.bubble") }
                Button { onNewProject() } label: { Label("New project", systemImage: "folder.badge.plus") }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 16, weight: .bold)).foregroundStyle(Ink.onInk)
                    .frame(width: 32, height: 32).background(Ink.clay, in: Circle()).liftSmall()
            }
        }
        .padding(.horizontal, 17).padding(.top, 6).padding(.bottom, 10)
    }
}

// The project chip: the active context as a sunk pill (its color dot + name + a chevron). Tapping it opens
// the switcher. "All" when nothing is selected. This is the home's one piece of navigation.
struct ProjectChip: View {
    @Environment(AppModel.self) private var app
    @Binding var menuOpen: Bool

    var body: some View {
        Button { menuOpen.toggle() } label: {
            HStack(spacing: 7) {
                Circle().fill(app.selectedProject.map { Color(hexString: $0.colorHex) } ?? Ink.ink3)
                    .frame(width: 9, height: 9)
                Text(app.selectedProject?.name ?? "All")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 150, alignment: .leading)
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Ink.ink3)
            }
            .padding(.leading, 11).padding(.trailing, 10).padding(.vertical, 6)
            .background(Ink.sunk, in: Capsule())
            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

// The context switcher dropdown: All work, then each project with its color dot. Picking one scopes the
// whole home to that context. The full list of projects (and their editing) lives on the Mac.
struct ProjectMenu: View {
    @Environment(AppModel.self) private var app
    let onPick: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            row(color: Ink.ink3, name: "All work", selected: app.selectedProjectId == nil) {
                app.selectedProjectId = nil
            }
            ForEach(app.projects) { project in
                row(color: Color(hexString: project.colorHex), name: project.name, selected: app.selectedProjectId == project.id) {
                    app.selectedProjectId = project.id
                }
            }
        }
        .padding(6)
        // A FIXED width so the menu is a compact dropdown: the Spacer-filled rows with no max width
        // expand to the full width the ZStack offers, which made it a full-bleed bar across the top.
        .frame(width: 224, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
    }

    private func row(color: Color, name: String, selected: Bool, set: @escaping () -> Void) -> some View {
        Button { set(); onPick() } label: {
            HStack(spacing: 9) {
                Circle().fill(color).frame(width: 9, height: 9)
                Text(name)
                    .font(.system(size: 13, weight: selected ? .semibold : .regular))
                    .foregroundStyle(Ink.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.82)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 12)
                if selected { Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Ink.clay) }
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(selected ? Ink.sunk : Color.clear, in: RoundedRectangle(cornerRadius: 9))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// Create a new project (context) from the + menu: a name and a color. This is the first way to make a
// context from the phone (project creation was Mac-only). On create the home switches to the new project.
struct NewProjectSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var colorHex = "#CD6B3D"
    @FocusState private var focused: Bool

    private let palette = ["#CD6B3D", "#4F86C6", "#6FAE80", "#C2823A", "#9B7BD4", "#C95C7A"]
    private var canCreate: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 9) {
                    Kicker("Name")
                    TextField("Lisbon trip", text: $name)
                        .font(.system(size: 16)).foregroundStyle(Ink.ink).focused($focused)
                        .padding(.horizontal, 14).padding(.vertical, 12)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
                        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair2, lineWidth: 0.5))
                }
                VStack(alignment: .leading, spacing: 11) {
                    Kicker("Color")
                    HStack(spacing: 13) {
                        ForEach(palette, id: \.self) { hex in
                            Circle().fill(Color(hexString: hex)).frame(width: 30, height: 30)
                                .overlay(Circle().stroke(Ink.ink, lineWidth: colorHex == hex ? 2.5 : 0).padding(-3))
                                .onTapGesture { colorHex = hex }
                        }
                        Spacer(minLength: 0)
                    }
                }
                Text("A project is a context: a color and a name now, with standing instructions and a folder editable on your Mac.")
                    .font(.system(size: 12.5)).foregroundStyle(Ink.ink3).lineSpacing(2)
                Spacer(minLength: 0)
            }
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Ink.paper)
            .navigationTitle("New project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                        Task { await app.createProject(name: trimmed, colorHex: colorHex) }
                        dismiss()
                    }
                    .disabled(!canCreate).fontWeight(.semibold)
                }
            }
            .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { focused = true } }
        }
    }
}

// A section kicker (the design's .sec): an uppercase label, with an optional live count on the right (a clay
// pulse + number, for "Also running").
struct SectionLabel: View {
    let title: String
    var count: Int?
    init(_ title: String, count: Int? = nil) { self.title = title; self.count = count }

    var body: some View {
        HStack(spacing: 7) {
            Kicker(title)
            Spacer()
            if let count {
                HStack(spacing: 4) {
                    PulseDot()
                    Text("\(count)").font(.system(size: 8.5, weight: .heavy)).foregroundStyle(Ink.clay)
                }
            }
        }
        .padding(.top, 16).padding(.bottom, 9).padding(.horizontal, 4)
    }
}

// The pinned ask / steer bar (the design's .ask): always at the foot of the home. Idle invites a new task;
// while working it steers the running one. Tapping opens the thread where you actually type or talk.
struct AskBar: View {
    let isWorking: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 10) {
                Text(isWorking ? "Add a note, or steer it\u{2026}" : "Hand me anything\u{2026}")
                    .font(.system(size: 13.5)).foregroundStyle(Ink.ink3)
                Spacer(minLength: 6)
                Image(systemName: "mic").font(.system(size: 17)).foregroundStyle(Ink.ink3)
                Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(Ink.onInk)
                    .frame(width: 32, height: 32).background(Ink.clay, in: Circle())
            }
            .padding(.horizontal, 13).padding(.vertical, 11)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
            .lift()
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 13).padding(.top, 8).padding(.bottom, 32)
    }
}

// The "connected to your Mac" pill: a calm dot the Mac surface does not have, because the phone is a remote
// and the trust point is that the work runs on your own machine. Shows the Mac's real name once the link
// reports it. (Used by the thread's header.)
struct ConnPill: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(app.connection == .connected ? Ink.ok : Ink.ink3).frame(width: 6, height: 6)
            Text(app.macName ?? "your Mac")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .lineLimit(2)
                .minimumScaleFactor(0.72)
                .allowsTightening(true)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.leading, 9).padding(.trailing, 11).padding(.vertical, 5)
        .background(Ink.card, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
    }
}

import SwiftUI
import AppKit

// Edit a project as a real CONTEXT: its name, its color, the standing instructions composed into every
// chat in it, and - for a code project, the way Codex / T3 Code / Claude Code work - the FOLDER the
// agent's file tools are rooted at (plus an optional branch). Presented as a sheet from the sidebar.
struct ProjectEditor: View {
    let existing: Project?   // nil means we are creating a new project
    let onSave: (_ name: String, _ color: String, _ instructions: String, _ folder: String?, _ branch: String?) -> Void
    let onCancel: () -> Void

    @State private var name: String
    @State private var colorHex: String
    @State private var instructions: String
    @State private var folder: String?
    @State private var branch: String

    private let palette = ["#B0552F", "#3F6F8F", "#5E7E48", "#A6772E", "#3F7E72"]

    init(
        existing: Project?,
        onSave: @escaping (String, String, String, String?, String?) -> Void,
        onCancel: @escaping () -> Void
    ) {
        self.existing = existing
        self.onSave = onSave
        self.onCancel = onCancel
        _name = State(initialValue: existing?.name ?? "")
        _colorHex = State(initialValue: existing?.colorHex ?? "#B0552F")
        _instructions = State(initialValue: existing?.instructions ?? "")
        _folder = State(initialValue: existing?.folder)
        _branch = State(initialValue: existing?.branch ?? "")
    }

    private var isNew: Bool { existing == nil }
    private var canSave: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var letter: String { String(name.first ?? (isNew ? "?" : "P")).uppercased() }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().overlay(Theme.hair)
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    field("Name") {
                        TextField("Project name", text: $name)
                            .textFieldStyle(.plain)
                            .font(.system(size: 14))
                            .padding(.horizontal, 11).padding(.vertical, 9)
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
                    }
                    field("Color") { colorRow }
                    field("Instructions", note: "Standing guidance, prepended to every chat in this project.") {
                        instructionsEditor
                    }
                    field("Folder", note: "Point at a folder to make this a code project: Wotann reads and edits files there, nowhere else.") {
                        folderRow
                    }
                    if folder != nil {
                        field("Branch", note: "Optional. The git branch this project works on.") {
                            TextField("e.g. main", text: $branch)
                                .textFieldStyle(.plain)
                                .font(.system(size: 13, design: .monospaced))
                                .padding(.horizontal, 11).padding(.vertical, 8)
                                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
                        }
                    }
                }
                .padding(24)
            }
            Divider().overlay(Theme.hair)
            footer
        }
        .frame(width: 540, height: 580)
        .background(Theme.paper)
    }

    private var header: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(Color(hexString: colorHex))
                Text(letter).font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
            }
            .frame(width: 32, height: 32)
            Text(isNew ? "New project" : "Edit project").font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.ink)
            Spacer()
        }
        .padding(.horizontal, 24).padding(.vertical, 16)
    }

    private var colorRow: some View {
        HStack(spacing: 10) {
            ForEach(palette, id: \.self) { hex in
                Button { colorHex = hex } label: {
                    Circle()
                        .fill(Color(hexString: hex))
                        .frame(width: 24, height: 24)
                        .overlay(
                            Circle().strokeBorder(Theme.ink, lineWidth: colorHex.caseInsensitiveCompare(hex) == .orderedSame ? 2 : 0)
                                .padding(-3)
                        )
                }
                .buttonStyle(.plain)
            }
            Spacer()
        }
    }

    private var instructionsEditor: some View {
        TextEditor(text: $instructions)
            .font(.system(size: 13))
            .scrollContentBackground(.hidden)
            .frame(height: 92)
            .padding(.horizontal, 8).padding(.vertical, 6)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
    }

    private var folderRow: some View {
        HStack(spacing: 10) {
            HStack(spacing: 7) {
                Image(systemName: folder == nil ? "square.dashed" : "folder.fill")
                    .font(.system(size: 13)).foregroundStyle(folder == nil ? Theme.ink3 : Theme.accent)
                Text(folder ?? "No folder \u{2014} a plain context project")
                    .font(.system(size: 12.5, design: folder == nil ? .default : .monospaced))
                    .foregroundStyle(folder == nil ? Theme.ink3 : Theme.ink2)
                    .lineLimit(1).truncationMode(.head)
                Spacer(minLength: 6)
            }
            .padding(.horizontal, 11).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))

            Button(folder == nil ? "Choose\u{2026}" : "Change\u{2026}") { chooseFolder() }
                .buttonStyle(OutlineButtonStyle())
            if folder != nil {
                Button("Remove") { folder = nil; branch = "" }.buttonStyle(GhostButtonStyle())
            }
        }
    }

    private var footer: some View {
        HStack(spacing: 10) {
            Spacer()
            Button("Cancel") { onCancel() }.buttonStyle(OutlineButtonStyle())
            Button("Save") {
                let f = folder?.trimmingCharacters(in: .whitespacesAndNewlines)
                let b = branch.trimmingCharacters(in: .whitespacesAndNewlines)
                onSave(name, colorHex, instructions, (f?.isEmpty ?? true) ? nil : f, b.isEmpty ? nil : b)
            }
            .buttonStyle(InkButtonStyle())
            .disabled(!canSave)
            .opacity(canSave ? 1 : 0.5)
        }
        .padding(.horizontal, 24).padding(.vertical, 14)
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Pick the folder Wotann should work in for this project"
        if panel.runModal() == .OK, let url = panel.url { folder = url.path }
    }

    private func field<Content: View>(_ label: String, note: String? = nil, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(label.uppercased())
                .font(.system(size: 10.5, weight: .semibold)).tracking(0.6).foregroundStyle(Theme.ink3)
            content()
            if let note {
                Text(note).font(.caption).foregroundStyle(Theme.ink3)
            }
        }
    }
}

import SwiftUI

// The Canvas: the work-as-hero pane on the right when an artifact is open. It is a real editor - you
// revise the draft here and edits autosave as new versions (the daemon keeps the history). Collapse to
// return the conversation to full width. v1 edits plain text in a document-styled card; rendered inline
// editing and the comparison/diff renderers come next. Matches the locked design's .cv2 + .doc.
struct CanvasDocument: View {
    let artifact: Artifact
    let saving: Bool
    /// Bumped by the view model only when the AGENT revised this artifact, so the editor reseeds to the
    /// new content. We key the reseed on this token, not on the content itself, so a user's in-progress
    /// typing (whose debounced save echoes a slightly older snapshot) is never clobbered.
    let reloadToken: Int
    /// The user's projects, for the "Save to project" verb (filing the artifact under one of them).
    let projects: [Project]
    /// The artifact's current filing, so the Save-to menu can check the project it already belongs to.
    let currentProjectId: String?
    let onSave: (String) -> Void
    let onSaveToProject: (String) -> Void
    /// Restore a prior version's content (Magic 4). The view model writes it back and reseeds the editor.
    let onRestore: (String) -> Void
    let onClose: () -> Void

    @State private var text: String = ""
    @State private var debounce: Task<Void, Never>?
    @State private var showVersions = false

    var body: some View {
        VStack(spacing: 0) {
            head
            HStack(spacing: 0) {
                Spacer(minLength: 24)
                editor
                Spacer(minLength: 24)
            }
            .padding(.vertical, 26)
        }
        .background(Theme.paper)
        .onAppear { text = artifact.content }
        // Switching to a different artifact reseeds the editor.
        .onChange(of: artifact.id) { _, _ in text = artifact.content }
        // The agent revised this same artifact: reseed to the new content (token-keyed, so the user's
        // own typing is never overwritten by an echoed save).
        .onChange(of: reloadToken) { _, _ in text = artifact.content }
    }

    private var head: some View {
        HStack(spacing: 10) {
            Button(action: onClose) {
                Image(systemName: "sidebar.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                    .frame(width: 26, height: 26)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 7))
                    .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .help("Collapse the Canvas")

            Text(artifact.title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.ink)
                .lineLimit(1)

            if saving {
                Text("Saving\u{2026}").font(.system(size: 11.5)).foregroundStyle(Theme.ink3)
            } else if artifact.versionCount > 0 {
                Text("Saved").font(.system(size: 11.5)).foregroundStyle(Theme.ink3)
            }

            Spacer()

            Button { copyToClipboard(text) } label: {
                HStack(spacing: 6) {
                    Image(systemName: "doc.on.doc").font(.system(size: 12))
                    Text("Copy")
                }
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.ink)
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
            }
            .buttonStyle(.plain)

            if !artifact.versions.isEmpty {
                Button { showVersions.toggle() } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "clock.arrow.circlepath").font(.system(size: 12))
                        Text("\(artifact.versions.count)").font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(Theme.ink)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 7)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
                .help("Version history")
                .popover(isPresented: $showVersions, arrowEdge: .bottom) { versionsPanel }
            }

            verbsMenu
        }
        .padding(.horizontal, 22)
        .padding(.top, 14)
        .padding(.bottom, 12)
        .overlay(Rectangle().fill(Theme.hair).frame(height: 0.5), alignment: .bottom)
    }

    // Verbs on the document: export it, send it, file it. They act on the live editor text (what you
    // see), so an unsaved edit is included. All native and free - no service, nothing auto-sent.
    private var verbsMenu: some View {
        Menu {
            Button { exportArtifactToPDF(title: artifact.title, content: text) } label: {
                Label("Export as PDF", systemImage: "arrow.down.doc")
            }
            Button { emailArtifact(title: artifact.title, content: text) } label: {
                Label("Send as email", systemImage: "envelope")
            }
            if !projects.isEmpty {
                Menu {
                    ForEach(projects) { project in
                        Button { onSaveToProject(project.id) } label: {
                            if project.id == currentProjectId {
                                Label(project.name, systemImage: "checkmark")
                            } else {
                                Text(project.name)
                            }
                        }
                    }
                } label: { Label("Save to project", systemImage: "folder") }
            }
        } label: {
            Image(systemName: "square.and.arrow.up")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.ink)
                .padding(.horizontal, 11)
                .padding(.vertical, 7)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Export, send, or file this document")
    }

    // Version history: prior contents you can restore from (newest first). Restoring records the current
    // content as a new version too, so it is reversible. The current draft sits above the list for context.
    private var versionsPanel: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Version history")
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink)
                .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 10)
            Divider()
            ScrollView {
                VStack(spacing: 0) {
                    currentVersionRow
                    ForEach(Array(artifact.versions.enumerated().reversed()), id: \.offset) { index, version in
                        versionRow(number: index + 1, at: version.at, preview: version.content) {
                            onRestore(version.content)
                            showVersions = false
                        }
                    }
                }
            }
        }
        .frame(width: 330, height: 380)
        .background(Theme.paper)
    }

    private var currentVersionRow: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Current").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.accent)
                Spacer()
            }
            Text(text.isEmpty ? "(empty)" : text)
                .font(.system(size: 12)).foregroundStyle(Theme.ink2)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(Rectangle().fill(Theme.hair).frame(height: 0.5), alignment: .bottom)
    }

    private func versionRow(number: Int, at: String, preview: String, restore: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Version \(number)").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.ink)
                if !at.isEmpty {
                    Text(shortRelative(at)).font(.caption).foregroundStyle(Theme.ink3)
                }
                Spacer()
                Button("Restore", action: restore)
                    .font(.system(size: 11.5, weight: .semibold))
                    .buttonStyle(.plain).foregroundStyle(Theme.accent)
            }
            Text(preview.isEmpty ? "(empty)" : preview)
                .font(.system(size: 12)).foregroundStyle(Theme.ink2)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(Rectangle().fill(Theme.hair).frame(height: 0.5), alignment: .bottom)
    }

    // The editable document: a warm white card you type into; edits autosave after a short pause.
    private var editor: some View {
        TextEditor(text: $text)
            .font(.system(size: 15))
            .lineSpacing(4)
            .foregroundStyle(Theme.ink)
            .scrollContentBackground(.hidden)
            .padding(.horizontal, 34)
            .padding(.vertical, 30)
            .frame(maxWidth: 640, maxHeight: .infinity)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(Theme.hair, lineWidth: 0.5))
            .onChange(of: text) { _, edited in scheduleSave(edited) }
    }

    // Debounce edits so a save fires once you pause typing, not on every keystroke.
    private func scheduleSave(_ edited: String) {
        debounce?.cancel()
        debounce = Task {
            try? await Task.sleep(nanoseconds: 800_000_000)
            if !Task.isCancelled { onSave(edited) }
        }
    }
}

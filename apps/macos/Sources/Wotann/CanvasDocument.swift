import SwiftUI

// The Canvas: the work-as-hero pane on the right when an artifact is open. It is a real editor - you
// revise the draft here and edits autosave as new versions (the daemon keeps the history). Collapse to
// return the conversation to full width. v1 edits plain text in a document-styled card; rendered inline
// editing and the comparison/diff renderers come next. Matches the locked design's .cv2 + .doc.
struct CanvasDocument: View {
    let artifact: Artifact
    let saving: Bool
    /// True while the agent is rewriting this document (from its update_artifact step until the new
    /// version loads). Drives the Canvas's working state so it is clear the agent is at work.
    let revising: Bool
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
    /// True while the new content types itself in (the reveal). Editing + autosave are suspended so a
    /// programmatic mid-reveal text is never saved as a user edit.
    @State private var revealing = false
    @State private var revealTask: Task<Void, Never>?

    // The editor is read-only and dimmed while the agent is revising or the new text is revealing in.
    private var busy: Bool { revising || revealing }
    // A comparison artifact renders as a read-only table, not the text editor.
    private var isComparison: Bool { artifact.type == "comparison" }
    // What the Copy verb copies: the table as plain text for a comparison, else the document text.
    private var copyText: String {
        if isComparison, let cmp = Comparison(content: artifact.content) { return cmp.asPlainText() }
        return text
    }

    var body: some View {
        VStack(spacing: 0) {
            head
            if isComparison {
                // A table sits near the top of the pane (not floating centered), filling the width.
                comparisonContent
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .padding(.horizontal, 30)
                    .padding(.top, 22)
                    .padding(.bottom, 26)
            } else {
                HStack(spacing: 0) {
                    Spacer(minLength: 24)
                    editor
                    Spacer(minLength: 24)
                }
                .padding(.vertical, 26)
            }
        }
        .background(Theme.paper)
        .onAppear { text = artifact.content }
        // Switching to a different artifact reseeds the editor instantly (no reveal).
        .onChange(of: artifact.id) { _, _ in revealTask?.cancel(); revealing = false; text = artifact.content }
        // The agent revised this same artifact: reveal the new content with a typewriter animation so it
        // reads as being written, not plopped. Token-keyed, so the user's own typing is never overwritten.
        .onChange(of: reloadToken) { _, _ in revealNewContent(artifact.content) }
    }

    // A comparison renders as a table; an unparseable one fails quietly rather than blanking the pane.
    @ViewBuilder private var comparisonContent: some View {
        if let comparison = Comparison(content: artifact.content) {
            ComparisonView(comparison: comparison)
        } else {
            Text("This comparison could not be read.")
                .font(.system(size: 13)).foregroundStyle(Theme.ink3)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // Type the new content in over a fixed short window (regardless of length), so a revision reads as
    // the agent writing it. Suspends autosave/editing until it settles on the final content.
    private func revealNewContent(_ newContent: String) {
        revealTask?.cancel()
        guard !newContent.isEmpty else { revealing = false; text = ""; return }
        revealing = true
        revealTask = Task { @MainActor in
            let chars = Array(newContent)
            let steps = 26
            for i in 1...steps {
                if Task.isCancelled { return }
                let upTo = min(chars.count, max(1, chars.count * i / steps))
                text = String(chars[0..<upTo])
                try? await Task.sleep(nanoseconds: 34_000_000) // ~0.9s total reveal
            }
            if !Task.isCancelled { text = newContent }
            revealing = false
        }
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

            if !isComparison {
                if revising {
                    RevisingIndicator()
                } else if revealing {
                    Text("Writing\u{2026}").font(.system(size: 11.5, weight: .medium)).foregroundStyle(Theme.accent)
                } else if saving {
                    Text("Saving\u{2026}").font(.system(size: 11.5)).foregroundStyle(Theme.ink3)
                } else if artifact.versionCount > 0 {
                    Text("Saved").font(.system(size: 11.5)).foregroundStyle(Theme.ink3)
                }
            }

            Spacer()

            Button { copyToClipboard(copyText) } label: {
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

            if !isComparison && !artifact.versions.isEmpty {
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

            if !isComparison { verbsMenu }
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

    // The editable document: a warm white card you type into; edits autosave after a short pause. While
    // the agent is revising it goes read-only and dims, with an accent sweep across the top so it is
    // clearly at work; the new version then types itself in.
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
            .overlay(RoundedRectangle(cornerRadius: 13)
                .strokeBorder(busy ? Theme.accent.opacity(0.45) : Theme.hair, lineWidth: busy ? 1 : 0.5))
            .overlay(alignment: .top) {
                if revising {
                    RevisingSweep()
                        .frame(height: 2.5)
                        .padding(.horizontal, 1)
                        .padding(.top, 1)
                }
            }
            .opacity(busy ? 0.62 : 1)
            .allowsHitTesting(!busy)
            .animation(.easeInOut(duration: 0.22), value: busy)
            // Only a user's own edit schedules a save - never the agent's reveal (a programmatic change).
            .onChange(of: text) { _, edited in if !busy { scheduleSave(edited) } }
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

// "Revising..." with a gently pulsing accent dot, shown in the Canvas head while the agent rewrites the
// open document, so it is clear it is at work (not only the composer's stop button).
private struct RevisingIndicator: View {
    @State private var on = false

    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(Theme.accent).frame(width: 5, height: 5).opacity(on ? 1 : 0.3)
            Text("Revising\u{2026}").font(.system(size: 11.5, weight: .medium)).foregroundStyle(Theme.accent)
        }
        .onAppear { withAnimation(.easeInOut(duration: 0.7).repeatForever(autoreverses: true)) { on = true } }
    }
}

// An indeterminate accent segment that sweeps across the top of the document while the agent revises it,
// the way a progress shimmer reads as "working" without claiming a percentage.
private struct RevisingSweep: View {
    @State private var phase: CGFloat = -0.5

    var body: some View {
        GeometryReader { geo in
            Capsule()
                .fill(Theme.accent.opacity(0.85))
                .frame(width: geo.size.width * 0.34, height: 2.5)
                .offset(x: phase * geo.size.width)
                .onAppear {
                    withAnimation(.easeInOut(duration: 1.05).repeatForever(autoreverses: false)) {
                        phase = 1.05
                    }
                }
        }
        .clipShape(Capsule())
    }
}

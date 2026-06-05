import SwiftUI

// The Canvas: the work-as-hero pane on the right when an artifact is open. It is a real editor - you
// revise the draft here and edits autosave as new versions (the daemon keeps the history). Collapse to
// return the conversation to full width. v1 edits plain text in a document-styled card; rendered inline
// editing and the comparison/diff renderers come next. Matches the locked design's .cv2 + .doc.
struct CanvasDocument: View {
    let artifact: Artifact
    let saving: Bool
    let onSave: (String) -> Void
    let onClose: () -> Void

    @State private var text: String = ""
    @State private var debounce: Task<Void, Never>?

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
        // Switching to a different artifact (or reloading it) reseeds the editor.
        .onChange(of: artifact.id) { _, _ in text = artifact.content }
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
        }
        .padding(.horizontal, 22)
        .padding(.top, 14)
        .padding(.bottom, 12)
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

import SwiftUI

// The Canvas: a document the agent made or you promoted from an answer, open full-screen on the phone (the
// Mac shows it in a side rail; the phone gives it the whole screen, per the locked iOS design). Read it,
// and revise it in place from the composer at the foot ("make it warmer") - a normal turn tagged with the
// artifact, so the agent rewrites the document and the Canvas reseeds to the new version when it settles.
// v1 renders read-only: a comparison as a table, anything else as markdown. Editing by hand and the
// export/save verbs stay the Mac's for now.
struct CanvasView: View {
    let model: ThreadModel
    @State private var revise = ""
    @FocusState private var focused: Bool

    private var artifact: Artifact? { model.openArtifact }

    var body: some View {
        ZStack(alignment: .bottom) {
            Ink.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if let artifact {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            if artifact.isComparison, let comparison = Comparison(content: artifact.content) {
                                ComparisonTable(comparison: comparison)
                            } else {
                                Text(CanvasView.render(artifact.content))
                                    .font(.system(size: 15))
                                    .foregroundStyle(Ink.ink)
                                    .lineSpacing(6)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            Color.clear.frame(height: 24)
                        }
                        .padding(.horizontal, 18).padding(.top, 16)
                    }
                } else {
                    Spacer()
                }
                reviseBar
            }
            .safeAreaPadding(.bottom, 16)
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private var header: some View {
        HStack(spacing: 11) {
            Button { model.closeCanvas() } label: {
                Image(systemName: "chevron.down").font(.system(size: 16, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            .buttonStyle(.plain)
            VStack(alignment: .leading, spacing: 1) {
                Text(artifact?.title ?? "Document").font(.display(17)).foregroundStyle(Ink.ink).lineLimit(1)
                if model.artifactRevising {
                    HStack(spacing: 5) {
                        PulseDot()
                        Text("Revising\u{2026}").font(.system(size: 11)).foregroundStyle(Ink.clay)
                    }
                } else {
                    Text(artifact?.kindLabel ?? "Document")
                        .font(.system(size: 11)).foregroundStyle(Ink.ink3)
                }
            }
            Spacer(minLength: 8)
            ConnPill()
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 9)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    private var reviseBar: some View {
        HStack(alignment: .bottom, spacing: 10) {
            TextField("Ask Wotann to change this\u{2026}", text: $revise, axis: .vertical)
                .font(.system(size: 15)).foregroundStyle(Ink.ink).lineLimit(1...4)
                .focused($focused)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Ink.card, in: RoundedRectangle(cornerRadius: 20))
                .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.hair2, lineWidth: 0.5))
            Button { sendRevise() } label: {
                Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold)).foregroundStyle(Ink.onInk)
                    .frame(width: 38, height: 38).background(canSend ? Ink.ink : Ink.ink3, in: Circle())
            }
            .buttonStyle(.plain).disabled(!canSend)
        }
        .padding(.horizontal, 14).padding(.top, 6).padding(.bottom, 12)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
        .toolbar {
            if focused {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { focused = false }.font(.system(size: 14, weight: .semibold))
                }
            }
        }
    }

    private var canSend: Bool { !revise.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func sendRevise() {
        let text = revise.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        revise = ""
        focused = false
        model.reviseOpenArtifact(text)
    }

    // The document body as markdown. A heavy document never parses on a hot path here (the Canvas is opened
    // deliberately, not streamed), so full markdown is fine; it falls back to plain text on a parse miss.
    static func render(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .full)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

// The artifact card on a finished turn that produced a document: a tap opens the Canvas. Clay-edged because
// it is the turn's tangible output, the thing you act on.
struct ArtifactCard: View {
    let type: String
    let onOpen: () -> Void
    private var isComparison: Bool { type == "comparison" }
    private var isAdminCase: Bool { type == "admin_case" }
    private var symbol: String {
        isComparison ? "tablecells" : (isAdminCase ? "doc.text.magnifyingglass" : "doc.richtext")
    }
    private var label: String {
        isComparison ? "Comparison" : (isAdminCase ? "Admin case" : "Document")
    }

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 11) {
                Image(systemName: symbol)
                    .font(.system(size: 16)).foregroundStyle(Ink.clay)
                    .frame(width: 34, height: 34).background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 9))
                VStack(alignment: .leading, spacing: 1) {
                    Text(label).font(.display(14)).foregroundStyle(Ink.ink)
                    Text("Open in Canvas").font(.system(size: 11)).foregroundStyle(Ink.ink3)
                }
                Spacer(minLength: 6)
                Image(systemName: "arrow.up.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink3)
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.clayLine, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

// A quiet "Open in Canvas" affordance under a text answer, to promote it into an editable document.
struct OpenInCanvasButton: View {
    let onPromote: () -> Void
    var body: some View {
        Button(action: onPromote) {
            HStack(spacing: 6) {
                Image(systemName: "square.and.pencil").font(.system(size: 11, weight: .semibold))
                Text("Open in Canvas").font(.system(size: 12, weight: .semibold))
            }
            .foregroundStyle(Ink.ink3)
            .padding(.horizontal, 12).padding(.vertical, 8)
            // The capsule is stroke-only, so without a content shape the tappable area is just the thin
            // text glyphs - give the whole pill a hit area so a real finger (and a test tap) lands.
            .contentShape(Capsule())
            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

// The comparison table (Magic 3): a header row then a row per option, columns sharing the width evenly so
// it never needs a horizontal scroll. The first cell of each row is the option name, emphasized.
struct ComparisonTable: View {
    let comparison: Comparison

    var body: some View {
        VStack(spacing: 0) {
            row(comparison.columns, header: true, shaded: false)
            ForEach(Array(comparison.rows.enumerated()), id: \.offset) { index, cells in
                row(cells, header: false, shaded: index % 2 == 1)
            }
        }
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
        .clipShape(RoundedRectangle(cornerRadius: 13))
    }

    private func row(_ cells: [String], header: Bool, shaded: Bool) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(cells.enumerated()), id: \.offset) { index, value in
                Text(value)
                    .font(.system(size: 13, weight: header ? .semibold : (index == 0 ? .medium : .regular)))
                    .foregroundStyle(header || index == 0 ? Ink.ink : Ink.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .overlay(Rectangle().fill(Ink.hair).frame(width: index == cells.count - 1 ? 0 : 0.5), alignment: .trailing)
            }
        }
        .background(header ? Ink.sunk : (shaded ? Ink.raised : Color.clear))
        .overlay(Rectangle().fill(header ? Ink.hair2 : Ink.hair).frame(height: 0.5), alignment: .bottom)
    }
}

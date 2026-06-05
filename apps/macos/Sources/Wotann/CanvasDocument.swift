import SwiftUI

// The Canvas: the work-as-hero pane that opens on the right when there is something to review or edit.
// v1 renders a document (a draft, a long-form answer) you can read and copy; the conversation stays
// live in the left rail and a new turn rewrites it. Collapse to return the conversation to full width.
// Matches the locked design's .cv2 + .doc. The comparison-table and diff renderers slot in here next.
struct CanvasDocument: View {
    let artifact: CanvasArtifact
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            head
            ScrollView {
                // Centre the document in a comfortable reading column. Spacers (not a nested maxWidth
                // frame, which drifted right) keep it centred at any pane width.
                HStack(spacing: 0) {
                    Spacer(minLength: 24)
                    documentCard.frame(maxWidth: 620)
                    Spacer(minLength: 24)
                }
                .padding(.top, 28)
                .padding(.bottom, 44)
            }
        }
        .background(Theme.paper)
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

            Spacer()

            Button { copyToClipboard(artifact.document) } label: {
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

    // The artifact as a warm document card (prose and any fenced code), generous and readable - not a
    // black IDE. AnswerView already renders Markdown prose plus code blocks, reused here for the page.
    private var documentCard: some View {
        AnswerView(text: artifact.document)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 40)
            .padding(.vertical, 36)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

import SwiftUI

// The third layer of a turn: when the agent makes something substantial to review or edit, the answer
// promotes it to a card that opens the Canvas. A short answer never shows one. Matches the design's .art.
struct ArtifactCard: View {
    let kind: String
    let title: String
    let detail: String
    let onOpen: () -> Void
    @State private var hover = false
    private var symbol: String {
        kind == "Admin case" ? "doc.text.magnifyingglass" : "doc.text"
    }

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 0) {
                ZStack {
                    Color(hex: 0xEFE7DC)
                    Image(systemName: symbol)
                        .font(.system(size: 22, weight: .light))
                        .foregroundStyle(Theme.accent)
                }
                .frame(width: 86)
                .overlay(Rectangle().fill(Theme.hair).frame(width: 0.5), alignment: .trailing)

                VStack(alignment: .leading, spacing: 2) {
                    Text(kind.uppercased())
                        .font(.system(size: 10, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(Theme.ink3)
                    Text(title)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                        .lineLimit(1)
                    Text(detail)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.ink2)
                        .lineLimit(1)
                }
                .padding(.horizontal, 15)
                .padding(.vertical, 13)

                Spacer(minLength: 8)

                HStack(spacing: 6) {
                    Text("Open")
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold))
                }
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.ink)
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair2, lineWidth: 0.5))
                .padding(.trailing, 14)
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.hair2, lineWidth: 0.5))
            .opacity(hover ? 0.96 : 1)
        }
        .buttonStyle(.plain)
        .onHover { on in withAnimation(.easeOut(duration: 0.12)) { hover = on } }
        .padding(.bottom, 14)
    }
}

// Shown in the conversation in place of the card while that artifact is already open in the Canvas:
// a quiet clay chip that re-focuses the Canvas. Matches the design's .openchip.
struct CanvasOpenChip: View {
    let label: String
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 7) {
                Image(systemName: "doc.text").font(.system(size: 11.5))
                Text(label).font(.system(size: 11.5, weight: .semibold))
            }
            .foregroundStyle(Theme.accent)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.accent.opacity(0.25), lineWidth: 0.5))
        }
        .buttonStyle(.plain)
        .padding(.bottom, 14)
    }
}

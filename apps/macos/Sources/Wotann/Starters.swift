import SwiftUI

// The for-everyone starter prompts, shown on the Today home and on a new conversation's first screen.
// Picking one drops it into the composer so you can tweak it before sending. Shared so both surfaces
// stay in step. Warm, flat: a clay mark on each, a soft accent wash on hover, no shadows.
struct StarterSuggestions: View {
    let onPick: (String) -> Void

    private let starters: [(icon: String, text: String)] = [
        ("airplane", "Plan a weekend away for two"),
        ("envelope", "Draft a reply to an awkward email"),
        ("bag", "Compare three options before I buy"),
    ]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(starters.enumerated()), id: \.offset) { index, item in
                StarterRow(icon: item.icon, text: item.text) { onPick(item.text) }
                if index < starters.count - 1 {
                    Divider().overlay(Theme.hair).padding(.leading, 45)
                }
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct StarterRow: View {
    let icon: String
    let text: String
    let onPick: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: onPick) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 21)
                Text(text)
                    .font(.subheadline)
                    .foregroundStyle(Theme.ink)
                Spacer(minLength: 8)
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .opacity(hover ? 0.8 : 0)
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 15)
            .background(hover ? Theme.accentSoft.opacity(0.55) : Color.clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in withAnimation(.easeOut(duration: 0.14)) { hover = isOn } }
    }
}

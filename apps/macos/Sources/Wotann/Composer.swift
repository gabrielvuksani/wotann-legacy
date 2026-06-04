import SwiftUI

// The message box used on Today and in a Thread. It grows with the text up to a few lines
// (Enter sends, Shift+Enter starts a new line), and while the agent is working the send button
// becomes a stop button. The parent owns the text and decides what send and stop do.
struct Composer: View {
    @Binding var text: String
    var placeholder: String = "Message Wotann"
    var isRunning: Bool = false
    let onSend: () -> Void
    var onStop: (() -> Void)? = nil
    // When provided, a control row appears inside the composer with the conversation's access level.
    var accessLevel: AccessLevel? = nil
    var onAccessChange: ((AccessLevel) -> Void)? = nil

    @State private var hover = false
    @State private var focused = false
    @State private var fieldHeight: CGFloat = 21

    private var canSend: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .bottom, spacing: 8) {
                GrowingComposerField(
                    text: $text,
                    isFocused: $focused,
                    height: $fieldHeight,
                    placeholder: placeholder,
                    onSubmit: { if !isRunning { submit() } } // while it works you stop it, not send again
                )
                .frame(height: fieldHeight) // an exact height; the field never stretches to fill
                .padding(.vertical, 4)
                actionButton
            }
            .padding(.leading, 14)
            .padding(.trailing, 6)
            .padding(.vertical, 5)

            if let accessLevel, let onAccessChange {
                controlRow(level: accessLevel, onChange: onAccessChange)
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(
                    focused ? Theme.accent.opacity(0.5) : (hover ? Theme.ink.opacity(0.24) : Theme.hair2),
                    lineWidth: focused ? 1 : 0.5
                )
        )
        .shadow(color: .black.opacity(hover ? 0.06 : 0.03), radius: hover ? 9 : 5, y: hover ? 4 : 2)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }

    // The controls under the message field. Today just the access level (how much this conversation
    // may do on its own); model, project, and attach pills join it as their backends land.
    private func controlRow(level: AccessLevel, onChange: @escaping (AccessLevel) -> Void) -> some View {
        HStack(spacing: 8) {
            Menu {
                ForEach(AccessLevel.allCases) { option in
                    Button { onChange(option) } label: { Label(option.label, systemImage: option.symbol) }
                }
            } label: {
                AccessPill(level: level)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            Spacer(minLength: 0)
        }
        .padding(.leading, 10)
        .padding(.trailing, 8)
        .padding(.bottom, 7)
        .padding(.top, 1)
    }

    @ViewBuilder private var actionButton: some View {
        if isRunning, let onStop {
            Button(action: onStop) {
                buttonShape(filled: true) {
                    Image(systemName: "stop.fill").font(.system(size: 11, weight: .semibold))
                }
            }
            .buttonStyle(.plain)
            .help("Stop")
        } else {
            Button(action: submit) {
                buttonShape(filled: canSend) {
                    Image(systemName: "arrow.up").font(.system(size: 12, weight: .semibold))
                }
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .help("Send")
        }
    }

    private func buttonShape<Glyph: View>(filled: Bool, @ViewBuilder _ glyph: () -> Glyph) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8).fill(filled ? Theme.ink : Theme.ink.opacity(0.25))
            glyph().foregroundStyle(.white)
        }
        .frame(width: 27, height: 27)
    }

    private func submit() {
        guard canSend else { return }
        onSend()
    }
}

// The access-level pill in the composer. Full access wears the clay accent, a quiet signal that the
// conversation can act on its own; ask and read stay neutral ink.
private struct AccessPill: View {
    let level: AccessLevel
    private var isFull: Bool { level == .full }

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: level.symbol).font(.system(size: 10, weight: .semibold))
            Text(level.label).font(.system(size: 11.5, weight: .medium))
            Image(systemName: "chevron.down").font(.system(size: 7.5, weight: .bold)).opacity(0.55)
        }
        .foregroundStyle(isFull ? Theme.accent : Theme.ink2)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(isFull ? Theme.accentSoft : Theme.ink.opacity(0.05)))
    }
}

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

    @State private var hover = false
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(placeholder, text: $text, axis: .vertical)
                .textFieldStyle(.plain)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .lineLimit(1...8)
                .focused($focused)
                .onKeyPress(phases: .down) { press in
                    guard press.key == .return else { return .ignored }
                    if press.modifiers.contains(.shift) { return .ignored } // Shift+Enter: new line
                    if isRunning { return .handled } // while it works you stop it, not send again
                    submit()
                    return .handled
                }
                // Match the field's single-line height to the button so an empty box hugs one
                // line and the content sits centered, rather than floating with dead space below.
                .frame(minHeight: 24)
            actionButton
        }
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .padding(.vertical, 6)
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

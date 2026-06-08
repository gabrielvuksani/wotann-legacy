import SwiftUI

// Compact controls for the "watch from pocket" surface. The card itself remains a semantic live view of
// the Mac; these controls expose the two actions the current backend can honestly honor from the phone:
// steer the running turn from the composer, or stop it between steps.
struct WatchControlStrip: View {
    let onSteer: () -> Void
    let onStop: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                PulseDot()
                Text("Watching live")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(1)
            }
            Spacer(minLength: 6)
            Button(action: onSteer) {
                HStack(spacing: 5) {
                    Image(systemName: "keyboard")
                        .font(.system(size: 10.5, weight: .semibold))
                    Text("Steer")
                        .font(.system(size: 11.5, weight: .bold))
                }
                .foregroundStyle(Ink.clay)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(Ink.clayTint, in: Capsule())
                .overlay(Capsule().stroke(Ink.clayLine, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Grab the wheel")
            Button(action: onStop) {
                Image(systemName: "stop.fill")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(Ink.onInk)
                    .frame(width: 28, height: 28)
                    .background(Ink.ink, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Stop Wotann")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}
struct ComposerRunButton: View {
    let running: Bool
    let canSend: Bool
    let send: () -> Void
    let stop: () -> Void

    private var stopping: Bool { running && !canSend }
    private var enabled: Bool { running || canSend }

    var body: some View {
        Button {
            stopping ? stop() : send()
        } label: {
            Image(systemName: stopping ? "stop.fill" : "arrow.up")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Ink.onInk)
                .frame(width: 36, height: 36)
                .background(fill, in: Circle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(stopping ? "Stop Wotann" : "Send")
    }

    private var fill: Color {
        if stopping { return Ink.ink }
        return canSend ? Ink.clay : Ink.clay.opacity(0.35)
    }
}

import SwiftUI

// Shown while the daemon starts, so the window is never empty or broken on first open. Calm and
// on-brand: the mark, a line about what is happening, and an honest error with a retry if it fails.
struct LaunchView: View {
    let phase: DaemonHost.Phase
    let retry: () -> Void

    var body: some View {
        ZStack {
            Theme.paper.ignoresSafeArea()
            VStack(spacing: 16) {
                ZStack {
                    RoundedRectangle(cornerRadius: 15).fill(Theme.ink)
                    Text("W").font(.system(size: 27, weight: .bold)).foregroundStyle(.white)
                }
                .frame(width: 58, height: 58)
                .shadow(color: .black.opacity(0.16), radius: 14, y: 6)
                .padding(.bottom, 4)

                switch phase {
                case .starting:
                    Text("Starting Wotann")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("Waking the engine on your Mac")
                            .font(.subheadline)
                            .foregroundStyle(Theme.ink2)
                    }
                case .ready:
                    EmptyView()
                case .failed(let reason):
                    Text("Wotann could not start")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                    Text(reason)
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink2)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 380)
                    Button("Try again", action: retry)
                        .buttonStyle(InkButtonStyle())
                        .padding(.top, 4)
                }
            }
            .padding(40)
        }
    }
}

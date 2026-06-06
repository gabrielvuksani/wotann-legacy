import SwiftUI
import UIKit

// First run: pair the phone with the home Mac by its node id (its permanent pairing address, shown on
// the Mac's pair-your-phone screen). Once paired it is remembered, so this appears again only while the
// Mac is unreachable. Warm and plain: no keys, no account, no terminal - the out-of-the-box promise.
struct PairingView: View {
    @Environment(AppModel.self) private var app
    @State private var entered = ""

    var body: some View {
        ZStack {
            Ink.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                Spacer(minLength: 0)

                BrandMark(size: 64)
                    .liftSmall()
                    .padding(.bottom, 20)
                Text("Wotann").font(.serif(34)).foregroundStyle(Ink.ink)
                Text("Pair with your Mac")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Ink.ink2)
                    .padding(.top, 6)

                Text("Wotann runs on your own Mac and does things for you. Connect your phone once and you can watch it work and direct it from anywhere.")
                    .font(.system(size: 14))
                    .foregroundStyle(Ink.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(2)
                    .padding(.horizontal, 34)
                    .padding(.top, 16)

                statusOrForm
                    .padding(.top, 26)

                Spacer(minLength: 0)

                HStack(spacing: 6) {
                    Image(systemName: "house").font(.system(size: 11))
                    Text("on your Mac").foregroundStyle(Ink.ink)
                    Circle().fill(Ink.ink3).frame(width: 3, height: 3)
                    Text("$0").foregroundStyle(Ink.ok).fontWeight(.bold)
                }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .padding(.bottom, 28)
            }
        }
    }

    @ViewBuilder private var statusOrForm: some View {
        switch app.connection {
        case .connecting:
            VStack(spacing: 12) {
                ProgressView().tint(Ink.clay)
                Text("Reaching your Mac\u{2026}").font(.system(size: 13)).foregroundStyle(Ink.ink2)
            }
            .frame(maxWidth: .infinity)

        case .failed(let message):
            VStack(spacing: 14) {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Ink.ink2)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 30)
                Button("Try again") { Task { await app.connect() } }
                    .buttonStyle(InkButton())
                Button("Use a different Mac") { app.unpair() }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
            }

        default:
            form
        }
    }

    private var form: some View {
        VStack(spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "link").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                TextField("Your Mac's pairing id", text: $entered, axis: .vertical)
                    .font(.monoUI(12))
                    .foregroundStyle(Ink.ink)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .lineLimit(1...3)
                Button {
                    if let pasted = UIPasteboard.general.string { entered = pasted }
                } label: {
                    Image(systemName: "doc.on.clipboard").font(.system(size: 13))
                }
                .foregroundStyle(Ink.ink2)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
            .padding(.horizontal, 24)

            Button("Connect") { app.pair(nodeID: entered) }
                .buttonStyle(InkButton())
                .disabled(entered.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(entered.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
        }
    }
}

// The one solid-ink primary button, used sparingly (the design's .pri). Warm shadow, ink fill.
struct InkButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Ink.onInk)
            .padding(.horizontal, 26)
            .padding(.vertical, 13)
            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 13))
            .liftSmall()
            .opacity(configuration.isPressed ? 0.85 : 1)
    }
}

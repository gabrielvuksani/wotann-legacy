import SwiftUI
import UIKit

// The live peek: your Mac's screen, on your phone, right now. This is the phone being a
// companion rather than a remote - a glance at the desk you are away from. The image is
// transient on both ends: the daemon never logs it, and the phone holds it only in this sheet.

struct MacPeekState {
    var image: UIImage?
    var appName: String?
    var capturedAt: Date?
    var message: String?
    var loading = false
}

struct MacPeekSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var state = MacPeekState()

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(spacing: 12) {
                    content
                    Text("A live look at \(app.macName ?? "your Mac"). Nothing is recorded or kept.")
                        .font(.system(size: 11))
                        .foregroundStyle(Ink.ink3)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 28)
            }
        }
        .background(Ink.paper)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .task { await load() }
    }

    private var header: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Your Mac, live").font(.display(18)).foregroundStyle(Ink.ink)
                if let captured = state.capturedAt {
                    Text(captureLine(captured))
                        .font(.system(size: 11)).foregroundStyle(Ink.ink3)
                }
            }
            Spacer()
            Button {
                Task { await load() }
            } label: {
                Image(systemName: "arrow.clockwise")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 30, height: 30)
                    .background(Ink.clayTint, in: Circle())
                    .overlay(Circle().stroke(Ink.clayLine, lineWidth: 0.5))
            }
            .buttonStyle(TouchButton())
            .disabled(state.loading)
            .accessibilityLabel("Refresh the screen peek")
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .frame(width: 30, height: 30)
                    .background(Ink.sunk, in: Circle())
            }
            .buttonStyle(TouchButton())
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 12)
    }

    @ViewBuilder private var content: some View {
        if let image = state.image {
            VStack(spacing: 8) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
                    .opacity(state.loading ? 0.6 : 1)
                if let appName = state.appName, !appName.isEmpty {
                    Text(appName)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                }
            }
        } else if state.loading {
            VStack(spacing: 12) {
                ProgressView().tint(Ink.clay)
                Text("Looking at \(app.macName ?? "your Mac")\u{2026}")
                    .font(.system(size: 13)).foregroundStyle(Ink.ink3)
            }
            .frame(maxWidth: .infinity, minHeight: 220)
        } else if let message = state.message {
            VStack(spacing: 10) {
                Image(systemName: "eye.slash")
                    .font(.system(size: 22)).foregroundStyle(Ink.ink3)
                Text(message)
                    .font(.system(size: 13)).foregroundStyle(Ink.ink2)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 20)
            }
            .frame(maxWidth: .infinity, minHeight: 220)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        }
    }

    private func captureLine(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.timeStyle = .medium
        formatter.dateStyle = .none
        return "Captured \(formatter.string(from: date))"
    }

    private func load() async {
        state.loading = true
        state.message = nil
        defer { state.loading = false }
        do {
            let result = try await app.link.rpc("desktop.peek")
            if (result["available"] as? Bool) == true,
               let imageInfo = result["image"] as? [String: Any],
               let imageUrl = imageInfo["imageUrl"] as? String,
               let image = decodeDataUrl(imageUrl) {
                state.image = image
                state.appName = imageInfo["app"] as? String
                state.capturedAt = Date()
                Tactile.tap(.light)
            } else {
                state.image = nil
                state.message = (result["message"] as? String)
                    ?? "The Mac could not capture its screen right now."
            }
        } catch {
            state.image = nil
            state.message = "Couldn't reach your Mac: \(error.localizedDescription)"
        }
    }

    private func decodeDataUrl(_ dataUrl: String) -> UIImage? {
        guard let comma = dataUrl.firstIndex(of: ","),
              let data = Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...])) else { return nil }
        return UIImage(data: data)
    }
}

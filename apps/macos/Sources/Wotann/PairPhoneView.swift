import SwiftUI
import AppKit
import CoreImage.CIFilterBuiltins

// Connect-your-phone: shows this Mac's pairing id (its iroh node id, from the running home bridge) as a
// QR code and as copyable text, so the iPhone app can dial this Mac over the encrypted P2P link. The id
// is the Mac's permanent address; pairing is once. The bridge prints the id on startup and BridgeHost
// captures it; until it is up this shows a calm starting state (and an honest note if it could not run).
struct PairPhoneView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var copied = false

    var body: some View {
        let nodeID = BridgeHost.shared.nodeID
        let unavailable = BridgeHost.shared.unavailable

        return VStack(spacing: 20) {
            VStack(spacing: 7) {
                Text("Connect your phone")
                    .font(.title2.weight(.semibold)).foregroundStyle(Theme.ink)
                Text("Open Wotann on your iPhone, then scan this code or enter the id and code below. Your phone reaches this Mac directly, encrypted end to end.")
                    .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }

            if let nodeID {
                let payload = BridgeHost.shared.pairingPayload ?? nodeID
                qrCode(payload)
                pairRows(nodeID, code: BridgeHost.shared.pairingCode, payload: payload)
                HStack(spacing: 6) {
                    Image(systemName: "lock.shield").font(.system(size: 11)).foregroundStyle(Theme.ink3)
                    Text("The pairing code is required for new phones. Devices still lets you revoke anything you do not recognize.")
                        .font(.system(size: 11)).foregroundStyle(Theme.ink3)
                }
            } else {
                starting(unavailable)
            }

            Button { dismiss() } label: {
                Text("Done").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.onInk)
                    .frame(maxWidth: .infinity).padding(.vertical, 10)
                    .background(Theme.ink, in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
        }
        .frame(width: 360)
        .padding(28)
        .background(Theme.paper)
    }

    private func qrCode(_ payload: String) -> some View {
        Group {
            if let image = Self.qrImage(payload) {
                Image(nsImage: image)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 188, height: 188)
                    .padding(12)
                    .background(.white, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.hair, lineWidth: 0.5))
            }
        }
    }

    private func pairRows(_ id: String, code: String?, payload: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            pairValueRow(title: "Pairing id", value: id, mono: true, copyValue: payload)
            if let code {
                pairValueRow(title: "Code", value: code, mono: false, copyValue: payload)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(Theme.hair2, lineWidth: 0.5))
    }

    private func pairValueRow(title: String, value: String, mono: Bool, copyValue: String) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Theme.ink3)
                .frame(width: 64, alignment: .leading)
            Text(value)
                .font(mono ? .system(size: 11, design: .monospaced) : .system(size: 14, weight: .semibold))
                .foregroundStyle(mono ? Theme.ink2 : Theme.ink)
                .lineLimit(mono ? 1 : 2)
                .truncationMode(.middle)
                .textSelection(.enabled)
            Spacer(minLength: 0)
            Button {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(copyValue, forType: .string)
                copied = true
            } label: {
                Image(systemName: copied ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 12)).foregroundStyle(copied ? Theme.ok : Theme.ink2)
            }
            .buttonStyle(.plain)
            .help("Copy the pairing link")
        }
    }

    private func starting(_ unavailable: String?) -> some View {
        VStack(spacing: 10) {
            if let unavailable {
                Image(systemName: "wifi.exclamationmark").font(.system(size: 22)).foregroundStyle(Theme.ink3)
                Text(unavailable).font(.system(size: 12)).foregroundStyle(Theme.ink2).multilineTextAlignment(.center)
            } else {
                ProgressView().controlSize(.small)
                Text("Starting the secure link\u{2026}").font(.system(size: 12)).foregroundStyle(Theme.ink2)
            }
        }
        .frame(height: 188)
        .frame(maxWidth: .infinity)
    }

    // Render the pairing id as a QR code. CoreImage builds the matrix; we scale it up with no
    // interpolation so the modules stay crisp.
    static func qrImage(_ string: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        let rep = NSCIImageRep(ciImage: scaled)
        let image = NSImage(size: rep.size)
        image.addRepresentation(rep)
        return image
    }
}

import SwiftUI
import AppKit

// The desktop device surface. Today the Mac bridge exposes this Mac's stable node id and health, but it
// does not yet persist remote phone identities, so the recent-device row is deliberately honest.
struct DevicesView: View {
    @State private var copied = false

    private var bridge: BridgeHost { BridgeHost.shared }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                thisMacSection
                pairSection
                recentDevicesSection
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Devices")
                .font(.system(size: 29, weight: .bold)).tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("Pair a phone with this Mac and check the home link before you walk away.")
                .font(.system(size: 15)).foregroundStyle(Theme.ink2)
        }
    }

    private var thisMacSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("This Mac")
            VStack(alignment: .leading, spacing: 12) {
                DeviceStatusRow(
                    symbol: bridge.nodeID == nil ? "wifi.exclamationmark" : "lock.shield",
                    title: bridge.nodeID == nil ? "Phone bridge" : "Secure phone bridge",
                    value: bridgeStatus,
                    valueColor: bridge.nodeID == nil ? Theme.working : Theme.ok
                )
                if let id = bridge.nodeID {
                    nodeRow(id)
                }
            }
            .devicesCard()
        }
    }

    private var pairSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Pair phone")
            VStack(alignment: .leading, spacing: 14) {
                if let id = bridge.nodeID {
                    HStack(alignment: .center, spacing: 18) {
                        if let image = PairPhoneView.qrImage(id) {
                            Image(nsImage: image)
                                .interpolation(.none)
                                .resizable()
                                .frame(width: 164, height: 164)
                                .padding(10)
                                .background(.white, in: RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.hair, lineWidth: 0.5))
                        }
                        VStack(alignment: .leading, spacing: 9) {
                            Text("Scan this code in Wotann on iPhone.")
                                .font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.ink)
                            Text("The phone reaches this Mac directly over the encrypted home link.")
                                .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                                .fixedSize(horizontal: false, vertical: true)
                            Button {
                                copy(id)
                            } label: {
                                Label(copied ? "Copied" : "Copy pairing id", systemImage: copied ? "checkmark" : "doc.on.doc")
                            }
                            .buttonStyle(OutlineButtonStyle())
                            .help("Copy the pairing id")
                        }
                    }
                } else {
                    startingCard
                }
            }
            .devicesCard()
        }
    }

    private var recentDevicesSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Recent devices")
            VStack(alignment: .leading, spacing: 12) {
                DeviceStatusRow(symbol: "iphone", title: "Phones", value: "Not tracked yet", valueColor: Theme.ink3)
                Text("The bridge accepts paired phones, but this Mac does not yet save a named device ledger.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .devicesCard()
        }
    }

    private var bridgeStatus: String {
        if let unavailable = bridge.unavailable, bridge.nodeID == nil { return unavailable }
        if bridge.nodeID != nil { return "Reachable" }
        return "Starting"
    }

    private var startingCard: some View {
        HStack(spacing: 10) {
            if bridge.unavailable == nil {
                ProgressView().controlSize(.small)
            } else {
                Image(systemName: "wifi.exclamationmark").font(.system(size: 15)).foregroundStyle(Theme.working)
            }
            Text(bridgeStatus)
                .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
        }
        .frame(maxWidth: .infinity, minHeight: 112, alignment: .center)
    }

    private func nodeRow(_ id: String) -> some View {
        HStack(spacing: 9) {
            Image(systemName: "key.horizontal")
                .font(.system(size: 12))
                .foregroundStyle(Theme.ink3)
                .frame(width: 18)
            Text(id)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(Theme.ink2)
                .lineLimit(2)
                .textSelection(.enabled)
            Spacer(minLength: 0)
            Button {
                copy(id)
            } label: {
                Image(systemName: copied ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 12))
                    .foregroundStyle(copied ? Theme.ok : Theme.ink2)
            }
            .buttonStyle(.plain)
            .help("Copy the pairing id")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func copy(_ id: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(id, forType: .string)
        copied = true
    }
}

private struct DeviceStatusRow: View {
    let symbol: String
    let title: String
    let value: String
    let valueColor: Color

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.ink3)
                .frame(width: 18)
            Text(title)
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(Theme.ink)
            Spacer(minLength: 10)
            Text(value)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(valueColor)
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
        }
    }
}

private extension View {
    func devicesCard() -> some View {
        self
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

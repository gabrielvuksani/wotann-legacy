import SwiftUI
import AppKit

// The desktop device surface: the Mac's stable bridge id, pairing QR, and the remote iroh phone ids
// that have actually connected to this Mac. Revoking a row marks that remote key blocked in the bridge
// ledger, so future streams from that phone are refused before they can reach the daemon.
struct DevicesView: View {
    @State private var copied: String? = nil // which value was just copied; clears after a beat
    @State private var devices: [BridgeDevice] = []
    @State private var ledgerError: String?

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
        .task { loadDevices() }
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
                    let payload = bridge.pairingPayload ?? id
                    HStack(alignment: .center, spacing: 18) {
                        if let image = PairPhoneView.qrImage(payload) {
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
                            if let code = bridge.pairingCode {
                                DeviceStatusRow(symbol: "number", title: "Pairing code", value: code, valueColor: Theme.ink)
                            }
                            Button {
                                copy(payload)
                            } label: {
                                Label(copied == payload ? "Copied" : "Copy pairing link", systemImage: copied == payload ? "checkmark" : "doc.on.doc")
                            }
                            .buttonStyle(OutlineButtonStyle())
                            .help("Copy the pairing link")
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
                if devices.isEmpty {
                    DeviceStatusRow(symbol: "iphone", title: "Phones", value: "No check-ins yet", valueColor: Theme.ink3)
                    Text("A phone appears here after it connects to this Mac with the pairing code. Revoke any device you do not recognize.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    ForEach(devices) { device in
                        deviceRow(device)
                    }
                }
                if let ledgerError {
                    Text(ledgerError)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button { loadDevices() } label: {
                    Label("Refresh", systemImage: "arrow.clockwise")
                }
                .buttonStyle(OutlineButtonStyle())
                .help("Reload recent devices")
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
                Image(systemName: copied == id ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 12))
                    .foregroundStyle(copied == id ? Theme.ok : Theme.ink2)
            }
            .buttonStyle(.plain)
            .help("Copy the pairing id")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func deviceRow(_ device: BridgeDevice) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: device.blocked ? "iphone.slash" : "iphone")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(device.blocked ? Theme.danger : Theme.ink3)
                .frame(width: 18, height: 22)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(device.blocked ? "Revoked \(device.displayName)" : device.displayName)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(device.lastSeenLabel)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.ink3)
                }
                if let subtitle = device.subtitle {
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(2)
                }
                Text(device.id)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(2)
                    .textSelection(.enabled)
            }
            Spacer(minLength: 8)
            Button {
                setBlocked(!device.blocked, for: device)
            } label: {
                Label(device.blocked ? "Allow" : "Revoke", systemImage: device.blocked ? "checkmark.shield" : "xmark.shield")
            }
            .buttonStyle(OutlineButtonStyle())
            .help(device.blocked ? "Allow this device again" : "Revoke this device")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func copy(_ value: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(value, forType: .string)
        copied = value
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if copied == value { copied = nil }
        }
    }

    private func loadDevices() {
        let url = URL(fileURLWithPath: bridge.devicesPath)
        do {
            guard FileManager.default.fileExists(atPath: url.path) else {
                devices = []
                ledgerError = nil
                return
            }
            let data = try Data(contentsOf: url)
            let ledger = try JSONDecoder().decode(BridgeDeviceLedger.self, from: data)
            devices = ledger.devices.sorted {
                if $0.lastSeenUnix != $1.lastSeenUnix { return $0.lastSeenUnix > $1.lastSeenUnix }
                return $0.id < $1.id
            }
            ledgerError = nil
        } catch {
            ledgerError = "Could not read the device ledger: \(error.localizedDescription)"
        }
    }

    private func setBlocked(_ blocked: Bool, for device: BridgeDevice) {
        var next = devices
        guard let index = next.firstIndex(where: { $0.id == device.id }) else { return }
        next[index].blocked = blocked
        writeDevices(next)
    }

    private func writeDevices(_ next: [BridgeDevice]) {
        let url = URL(fileURLWithPath: bridge.devicesPath)
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let ledger = BridgeDeviceLedger(devices: next)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let data = try encoder.encode(ledger)
            try data.write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
            devices = next.sorted {
                if $0.lastSeenUnix != $1.lastSeenUnix { return $0.lastSeenUnix > $1.lastSeenUnix }
                return $0.id < $1.id
            }
            ledgerError = nil
        } catch {
            ledgerError = "Could not update the device ledger: \(error.localizedDescription)"
        }
    }
}

private struct BridgeDeviceLedger: Codable {
    var devices: [BridgeDevice]
}

private struct BridgeDevice: Codable, Identifiable {
    var id: String
    var firstSeenUnix: UInt64
    var lastSeenUnix: UInt64
    var blocked: Bool
    var name: String?
    var platform: String?
    var appVersion: String?

    enum CodingKeys: String, CodingKey {
        case id
        case firstSeenUnix = "first_seen_unix"
        case lastSeenUnix = "last_seen_unix"
        case blocked
        case name
        case platform
        case appVersion = "app_version"
    }

    var displayName: String {
        let trimmed = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "iPhone" : trimmed
    }

    var subtitle: String? {
        let parts = [platform, appVersion.map { "Wotann \($0)" }]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var lastSeenLabel: String {
        let date = Date(timeIntervalSince1970: TimeInterval(lastSeenUnix))
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .short
        return formatter.localizedString(for: date, relativeTo: Date())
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

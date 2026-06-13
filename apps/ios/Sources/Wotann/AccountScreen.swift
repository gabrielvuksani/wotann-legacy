import SwiftUI
import UIKit

// You: account and devices. Connection status, this phone's id, the paired Mac, and unpair.
struct AccountView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(spacing: 0) {
            ScreenHeader(title: "You")
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    row("Connection", value: connectionValue, valueColor: connectionColor, symbol: connectionSymbol)
                    if let mac = app.homeNodeID {
                        row("Your Mac", value: app.macName ?? shortID(mac), symbol: "desktopcomputer", mono: app.macName == nil)
                    }
                    if let device = app.deviceID {
                        row(UIDevice.current.name, value: shortID(device), symbol: "iphone", mono: true)
                    }

                    IPhoneAccessRepairCard()

                    settingsLink

                    activityLink

                    companionSurface

                    capabilities

                    Button(role: .destructive) { app.unpair() } label: {
                        Text("Unpair this Mac")
                            .font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.clayInk)
                            .frame(maxWidth: .infinity).padding(.vertical, 13)
                            .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
                            .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.clayLine, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 8)

                    HStack(spacing: 6) {
                        Image(systemName: "house").font(.system(size: 11))
                        Text("Everything runs on your Mac. Nothing is stored on our servers.")
                    }
                    .font(.system(size: 11.5)).foregroundStyle(Ink.ink3)
                    .padding(.top, 6)
                }
                .padding(.horizontal, 18).padding(.top, 4).padding(.bottom, TabScrollMetrics.bottomTail)
            }
        }
        .background(Ink.paper)
    }

    private var settingsLink: some View {
        NavigationLink(value: AccountRoute.settings) {
            row("Settings", value: "Review", symbol: "gearshape")
        }
        .buttonStyle(.plain)
    }

    private var activityLink: some View {
        NavigationLink(value: AccountRoute.activity) {
            row("Activity", value: "Open", symbol: "waveform.path.ecg")
        }
        .buttonStyle(.plain)
    }

    private var companionSurface: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack { Kicker("iPhone companion"); Spacer() }
            companionRow("Siri memory capture", value: "Remember", symbol: "bookmark.badge.plus")
            companionRow("Share sheet", value: "Handle this", symbol: "square.and.arrow.up")
            companionRow("Live Activity", value: "Watch", symbol: "livephoto")
            companionRow("Location triggers", value: "Arrive / Leave", symbol: "location.circle")
        }
        .padding(.top, 8)
    }

    // The light / dark / auto switch. Dark is the app default; this is where the user changes it (it moves
    // into Settings when #69 lands). Custom pills in the locked language, not a system control.
    private var appearanceControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Image(systemName: "circle.lefthalf.filled").font(.system(size: 15)).foregroundStyle(Ink.ink2).frame(width: 24)
                Text("Appearance").font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink2)
                Spacer()
            }
            HStack(spacing: 6) {
                ForEach(AppModel.Appearance.allCases) { option in
                    Button { app.appearance = option } label: {
                        Text(option.label)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(app.appearance == option ? Ink.onInk : Ink.ink2)
                            .frame(maxWidth: .infinity).padding(.vertical, 9)
                            .background(app.appearance == option ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }

    // What Wotann can do, from tools.list: the agent's real abilities in plain language, grouped by where
    // they act, so a new user sees what they can ask for. An ability is greyed when it needs setup (the
    // screen verbs need the computer-use helper on the Mac).
    @ViewBuilder private var capabilities: some View {
        if !app.tools.isEmpty {
            HStack { Kicker("What Wotann can do"); Spacer() }.padding(.top, 8)
            ForEach(capabilityGroups, id: \.title) { group in
                VStack(alignment: .leading, spacing: 9) {
                    Text(group.title).font(.system(size: 11, weight: .heavy)).tracking(0.4).foregroundStyle(Ink.clay)
                    ForEach(group.tools) { tool in
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: tool.available ? "checkmark.circle" : "circle.dashed")
                                .font(.system(size: 13)).foregroundStyle(tool.available ? Ink.ok : Ink.ink3).frame(width: 18)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(tool.label).font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(tool.available ? Ink.ink : Ink.ink3)
                                Text(tool.description).font(.system(size: 11.5)).foregroundStyle(Ink.ink3)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer(minLength: 0)
                        }
                    }
                }
                .padding(13)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
                .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
            }
        }
    }

    // The ability categories in a sensible order with friendly headers; empty groups drop out.
    private var capabilityGroups: [(title: String, tools: [ToolInfo])] {
        let order: [(key: String, title: String)] = [
            ("files", "Your files"), ("browser", "The web"), ("desktop", "Your Mac"),
            ("memory", "Memory"), ("system", "System"), ("other", "In a chat"),
        ]
        return order.compactMap { entry in
            let group = app.tools.filter { $0.category == entry.key }
            return group.isEmpty ? nil : (title: entry.title, tools: group)
        }
    }

    private func row(_ label: String, value: String, valueColor: Color = Ink.ink, symbol: String, mono: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Ink.ink2).frame(width: 24)
            Text(label).font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink2)
            Spacer()
            Text(value).font(mono ? .monoUI(12) : .system(size: 13, weight: .semibold)).foregroundStyle(valueColor)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }

    private func companionRow(_ label: String, value: String, symbol: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Ink.clay)
                .frame(width: 24, height: 24)
                .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Ink.clayLine, lineWidth: 0.5))
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Ink.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Text(value)
                .font(.system(size: 11.5, weight: .heavy))
                .foregroundStyle(Ink.clay)
                .lineLimit(1)
                .minimumScaleFactor(0.78)
        }
        .padding(12)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }

    private func shortID(_ id: String) -> String {
        id.count > 14 ? "\(id.prefix(8))\u{2026}\(id.suffix(4))" : id
    }

    // The connection row reflects the real link state, not a hardcoded "connected".
    private var connectionValue: String {
        switch app.connection {
        case .connected: return "Connected to \(app.macName ?? "your Mac")"
        case .connecting: return "Connecting\u{2026}"
        case .failed: return "Not connected"
        case .idle: return "Not connected"
        }
    }
    private var connectionColor: Color {
        switch app.connection {
        case .connected: return Ink.ok
        case .connecting: return Ink.warm
        default: return Ink.ink3
        }
    }
    private var connectionSymbol: String {
        switch app.connection {
        case .connected: return "checkmark.circle"
        case .connecting: return "arrow.triangle.2.circlepath"
        default: return "exclamationmark.circle"
        }
    }
}

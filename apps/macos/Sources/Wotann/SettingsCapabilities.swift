import SwiftUI

extension SettingsView {
    // What Wotann can actually do on this Mac, from the daemon's tool registry. The same RPC powers the
    // iPhone's "What Wotann can do" surface, so desktop users see abilities and setup gaps in one place.
    @ViewBuilder var capabilitiesSection: some View {
        if !app.tools.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                SectionLabel("What Wotann can do")
                VStack(alignment: .leading, spacing: 12) {
                    SettingTitle(
                        symbol: "wand.and.stars",
                        title: "Abilities",
                        value: "\(availableToolCount) of \(app.tools.count) ready"
                    )
                    Text("This list comes from the live tool registry, so it reflects what this Mac can really ask Wotann to do.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                    LazyVGrid(columns: capabilityColumns, alignment: .leading, spacing: 10) {
                        ForEach(capabilityGroups, id: \.title) { group in
                            CapabilityGroupCard(title: group.title, tools: group.tools)
                        }
                    }
                }
                .settingsCard()
            }
        }
    }

    private var capabilityColumns: [GridItem] {
        [GridItem(.adaptive(minimum: 240), spacing: 10, alignment: .top)]
    }

    private var availableToolCount: Int {
        app.tools.filter(\.available).count
    }

    private var capabilityGroups: [(title: String, tools: [ToolInfo])] {
        let order: [(key: String, title: String)] = [
            ("files", "Your files"),
            ("browser", "The web"),
            ("desktop", "Your Mac"),
            ("memory", "Memory"),
            ("system", "System"),
            ("other", "In a chat"),
        ]
        return order.compactMap { entry in
            let group = app.tools.filter { $0.category == entry.key }
            return group.isEmpty ? nil : (title: entry.title, tools: group)
        }
    }
}

struct CapabilityGroupCard: View {
    let title: String
    let tools: [ToolInfo]

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                Text(title)
                    .font(.system(size: 11, weight: .heavy))
                    .tracking(0.4)
                    .foregroundStyle(Theme.accent)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Text("\(tools.filter(\.available).count)/\(tools.count)")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Theme.ink3)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            ForEach(tools) { tool in
                CapabilityRow(tool: tool)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct CapabilityRow: View {
    let tool: ToolInfo

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: tool.available ? "checkmark.circle" : "circle.dashed")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(tool.available ? Theme.ok : Theme.ink3)
                .frame(width: 17)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(tool.label)
                        .font(.system(size: 12.8, weight: .semibold))
                        .foregroundStyle(tool.available ? Theme.ink : Theme.ink3)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    if tool.risk != "safe" {
                        Text("ASKS")
                            .font(.system(size: 8.5, weight: .bold))
                            .foregroundStyle(Theme.ink3)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Theme.surface, in: Capsule())
                    }
                }
                Text(tool.description)
                    .font(.system(size: 11.3))
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}


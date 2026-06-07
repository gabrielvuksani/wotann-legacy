import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(spacing: 0) {
            ScreenHeader(title: "Settings")
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    appearanceControl
                    autonomyMode
                    StepperRow(
                        symbol: "clock",
                        title: "Journal hour",
                        value: hourLabel,
                        range: 0...23,
                        binding: Binding(
                            get: { app.autonomySettings.hourLocal },
                            set: { value in Task { await app.updateAutonomySettings(hourLocal: value) } }
                        )
                    )
                    StepperRow(
                        symbol: "moon",
                        title: "Overnight effort",
                        value: "\(app.autonomySettings.nightBudget) steps",
                        range: 1...200,
                        binding: Binding(
                            get: { app.autonomySettings.nightBudget },
                            set: { value in Task { await app.updateAutonomySettings(nightBudget: value) } }
                        )
                    )
                    latestJournal
                    latestImprovement
                }
                .padding(.horizontal, 18).padding(.top, 4).padding(.bottom, 36)
            }
        }
        .background(Ink.paper)
        .task { await app.loadAutonomyReview() }
        .refreshable { await app.loadAutonomyReview() }
    }

    private var hourLabel: String {
        let hour = app.autonomySettings.hourLocal
        let suffix = hour < 12 ? "AM" : "PM"
        let face = hour % 12 == 0 ? 12 : hour % 12
        return "\(face):00 \(suffix)"
    }

    private var appearanceControl: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "circle.lefthalf.filled", title: "Appearance", value: app.appearance.label)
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
        .settingCard()
    }

    private var autonomyMode: some View {
        VStack(alignment: .leading, spacing: 10) {
            SettingTitle(symbol: "sparkles", title: "Autonomy", value: app.autonomySettings.modeTitle)
            HStack(spacing: 6) {
                ModeButton(title: "Off", active: app.autonomySettings.mode == "off") {
                    Task { await app.updateAutonomySettings(mode: "off") }
                }
                ModeButton(title: "Journal", active: app.autonomySettings.mode == "journal") {
                    Task { await app.updateAutonomySettings(mode: "journal") }
                }
                ModeButton(title: "On", active: app.autonomySettings.mode == "on") {
                    Task { await app.updateAutonomySettings(mode: "on") }
                }
            }
        }
        .settingCard()
    }

    @ViewBuilder private var latestJournal: some View {
        Kicker("Journal")
            .padding(.top, 4)
        if let journal = app.latestJournal {
            ReviewCard(
                symbol: "book.closed",
                title: journal.title,
                text: journal.summary.isEmpty ? "No summary." : journal.summary,
                foot: shortRelative(journal.ranAt)
            )
        } else {
            ReviewCard(symbol: "book.closed", title: "No journal yet", text: "Autonomy has not written one.", foot: "")
        }
    }

    @ViewBuilder private var latestImprovement: some View {
        Kicker("Self-improvement")
            .padding(.top, 4)
        if let improvement = app.latestSelfImprovement {
            ReviewCard(
                symbol: "wand.and.stars",
                title: improvement.title,
                text: improvement.summary.isEmpty ? improvementDetail(improvement) : improvement.summary,
                foot: improvementDetail(improvement),
                actionTitle: improvement.canRevertPersonaPatch ? "Undo persona update" : nil,
                action: improvement.canRevertPersonaPatch ? { Task { await app.revertLatestPersonaPatch() } } : nil
            )
        } else {
            ReviewCard(symbol: "wand.and.stars", title: "No self-improvement yet", text: "Autonomy has not run it.", foot: "")
        }
    }

    private func improvementDetail(_ improvement: SelfImprovementRecord) -> String {
        var parts: [String] = []
        if improvement.appliedMemoryCount > 0 {
            parts.append("\(improvement.appliedMemoryCount) memor\(improvement.appliedMemoryCount == 1 ? "y" : "ies")")
        }
        if improvement.hasPersonaPatch {
            parts.append(improvement.personaPatchRevertedAt == nil ? "persona updated" : "persona undone")
        }
        if !improvement.draftRecipeIds.isEmpty {
            parts.append("\(improvement.draftRecipeIds.count) draft recipe\(improvement.draftRecipeIds.count == 1 ? "" : "s")")
        }
        let when = shortRelative(improvement.ranAt)
        if !when.isEmpty { parts.append(when) }
        return parts.joined(separator: " \u{00B7} ")
    }
}

private struct StepperRow: View {
    let symbol: String
    let title: String
    let value: String
    let range: ClosedRange<Int>
    let binding: Binding<Int>

    var body: some View {
        Stepper(value: binding, in: range) {
            SettingTitle(symbol: symbol, title: title, value: value)
        }
        .settingCard()
    }
}

private struct SettingTitle: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Ink.ink2).frame(width: 24)
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink2)
            Spacer()
            Text(value).font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
        }
    }
}

private struct ModeButton: View {
    let title: String
    let active: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(active ? Ink.onInk : Ink.ink2)
                .frame(maxWidth: .infinity).padding(.vertical, 9)
                .background(active ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }
}

private struct ReviewCard: View {
    let symbol: String
    let title: String
    let text: String
    let foot: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: symbol)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Ink.ink)
                    Text(text).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(4)
                    if !foot.isEmpty {
                        Text(foot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            if let actionTitle, let action {
                Button(action: action) {
                    HStack(spacing: 7) {
                        Image(systemName: "arrow.uturn.backward").font(.system(size: 11, weight: .semibold))
                        Text(actionTitle).font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clayInk)
                    .frame(maxWidth: .infinity).padding(.vertical, 10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
        }
        .settingCard()
    }
}

private extension View {
    func settingCard() -> some View {
        self
            .padding(13)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }
}

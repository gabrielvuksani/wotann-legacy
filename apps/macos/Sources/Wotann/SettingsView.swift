import SwiftUI

struct SettingsView: View {
    @Bindable var app: AppModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                autonomyControls
                journalSection
                improvementSection
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .onAppear { app.refreshAutonomyReview() }
        .refreshable { app.refreshAutonomyReview() }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Settings")
                .font(.system(size: 29, weight: .bold)).tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("Autonomy is local to this Mac. Review what changed, then undo or activate anything before trusting it.")
                .font(.system(size: 15)).foregroundStyle(Theme.ink2)
        }
    }

    private var autonomyControls: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Autonomy")
            VStack(alignment: .leading, spacing: 12) {
                SettingTitle(symbol: "sparkles", title: "Mode", value: app.autonomySettings.modeTitle)
                HStack(spacing: 8) {
                    ModeButton(title: "Off", active: app.autonomySettings.mode == "off") {
                        app.updateAutonomySettings(mode: "off")
                    }
                    ModeButton(title: "Journal", active: app.autonomySettings.mode == "journal") {
                        app.updateAutonomySettings(mode: "journal")
                    }
                    ModeButton(title: "On", active: app.autonomySettings.mode == "on") {
                        app.updateAutonomySettings(mode: "on")
                    }
                }
                Divider().overlay(Theme.hair)
                Stepper(value: Binding(
                    get: { app.autonomySettings.hourLocal },
                    set: { app.updateAutonomySettings(hourLocal: $0) }
                ), in: 0...23) {
                    SettingTitle(symbol: "clock", title: "Journal hour", value: hourLabel)
                }
                Stepper(value: Binding(
                    get: { app.autonomySettings.nightBudget },
                    set: { app.updateAutonomySettings(nightBudget: $0) }
                ), in: 1...200) {
                    SettingTitle(symbol: "moon", title: "Overnight effort", value: "\(app.autonomySettings.nightBudget) steps")
                }
            }
            .settingsCard()
        }
    }

    private var journalSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Journal")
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
    }

    private var improvementSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel("Self-improvement")
            if let improvement = app.latestSelfImprovement {
                ReviewCard(
                    symbol: "wand.and.stars",
                    title: improvement.title,
                    text: improvement.summary.isEmpty ? improvementDetail(improvement) : improvement.summary,
                    foot: improvementDetail(improvement),
                    actionTitle: improvement.canRevertPersonaPatch ? "Undo persona update" : nil,
                    action: improvement.canRevertPersonaPatch ? { app.revertLatestPersonaPatch() } : nil
                )
            } else {
                ReviewCard(symbol: "wand.and.stars", title: "No self-improvement yet", text: "Autonomy has not run it.", foot: "")
            }
        }
    }

    private var hourLabel: String {
        let hour = app.autonomySettings.hourLocal
        let suffix = hour < 12 ? "AM" : "PM"
        let face = hour % 12 == 0 ? 12 : hour % 12
        return "\(face):00 \(suffix)"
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

private struct SettingTitle: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Theme.ink2).frame(width: 18)
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.ink2)
            Spacer()
            Text(value).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink)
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
                .foregroundStyle(active ? Color.white : Theme.ink2)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
                .background(active ? Theme.ink : Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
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
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.accentSoft)
                    Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Theme.accent)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 5) {
                    Text(title)
                        .font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.ink)
                    Text(text)
                        .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                        .lineLimit(4).fixedSize(horizontal: false, vertical: true)
                    if !foot.isEmpty {
                        Text(foot).font(.caption).foregroundStyle(Theme.ink3)
                    }
                }
                Spacer(minLength: 0)
            }
            if let actionTitle, let action {
                Button(action: action) {
                    Label(actionTitle, systemImage: "arrow.uturn.backward")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
            }
        }
        .settingsCard()
    }
}

private extension View {
    func settingsCard() -> some View {
        self
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

import SwiftUI

// The searchable model browser. A native Menu is right for a dozen models and hopeless for a
// 121-row provider catalog, so large catalogs open this sheet instead: search-first, recents,
// the current pick with its effort ladder as chips, then every provider section. Picking a
// model outside the active provider pins the conversation to that provider, exactly like the
// menu path; effort taps apply immediately so the ladder is explorable without re-opening.

private let RECENT_PICKS_KEY = "model.recentPicks"
private let MAX_RECENT_PICKS = 5

struct RecentModelPick: Codable, Identifiable, Equatable {
    let modelId: String
    let label: String
    let provider: String?
    let providerLabel: String?
    var id: String { "\(provider ?? "active"):\(modelId)" }
}

func loadRecentModelPicks() -> [RecentModelPick] {
    guard let raw = UserDefaults.standard.data(forKey: RECENT_PICKS_KEY),
          let picks = try? JSONDecoder().decode([RecentModelPick].self, from: raw) else { return [] }
    return picks
}

func rememberRecentModelPick(_ pick: RecentModelPick) {
    var picks = loadRecentModelPicks().filter { $0.id != pick.id }
    picks.insert(pick, at: 0)
    if picks.count > MAX_RECENT_PICKS { picks = Array(picks.prefix(MAX_RECENT_PICKS)) }
    if let raw = try? JSONEncoder().encode(picks) {
        UserDefaults.standard.set(raw, forKey: RECENT_PICKS_KEY)
    }
}

fileprivate struct ModelBrowserSheetRow: Identifiable {
    let model: ModelChoice
    let providerPin: String?
    let groupLabel: String?
    var id: String { "\(providerPin ?? "active"):\(model.id)" }
}

struct ModelBrowserSheet: View {
    let groups: [ModelGroupChoice]
    let fallbackModels: [ModelChoice]
    let currentModelId: String?
    let currentEffort: String?
    let currentProviderKind: String?
    let pick: (String, String?, String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var recents = loadRecentModelPicks()

    private typealias BrowserRow = ModelBrowserSheetRow

    private var allRows: [BrowserRow] {
        if groups.isEmpty {
            return fallbackModels.map { BrowserRow(model: $0, providerPin: nil, groupLabel: nil) }
        }
        return groups.flatMap { group in
            group.models.map { BrowserRow(model: $0, providerPin: group.active ? nil : group.kind, groupLabel: group.label) }
        }
    }

    private var matches: [BrowserRow] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return [] }
        return allRows.filter {
            $0.model.label.lowercased().contains(needle)
                || $0.model.id.lowercased().contains(needle)
                || ($0.groupLabel?.lowercased().contains(needle) ?? false)
        }
    }

    private var currentRow: BrowserRow? {
        allRows.first { $0.model.id == currentModelId && $0.providerPin == normalizedCurrentPin }
            ?? allRows.first { $0.model.id == currentModelId }
    }

    // The active group's pin is nil on the wire; treat a providerKind that IS the active group as nil.
    private var normalizedCurrentPin: String? {
        guard let kind = currentProviderKind else { return nil }
        return groups.first(where: { $0.kind == kind })?.active == true ? nil : kind
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            searchField
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4, pinnedViews: []) {
                    if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        browseContent
                    } else {
                        searchResults
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 28)
            }
        }
        .background(Ink.paper)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private var header: some View {
        HStack {
            Text("Model").font(.display(18)).foregroundStyle(Ink.ink)
            Spacer()
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .frame(width: 28, height: 28)
                    .background(Ink.sunk, in: Circle())
            }
            .buttonStyle(TouchButton())
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 8)
    }

    private var searchField: some View {
        HStack(spacing: 7) {
            Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink3)
            TextField("Search models", text: $query)
                .font(.system(size: 14))
                .foregroundStyle(Ink.ink)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 14)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
        .padding(.horizontal, 16).padding(.bottom, 10)
    }

    @ViewBuilder private var browseContent: some View {
        if let current = currentRow {
            sectionTitle("Current")
            ModelBrowserRowView(row: current, selected: true, subtitle: current.groupLabel) { choose(current) }
            if current.model.efforts.count > 1 {
                effortChips(for: current)
            }
        }
        let recentRows = recentBrowserRows
        if !recentRows.isEmpty {
            sectionTitle("Recent")
            ForEach(recentRows) { row in
                ModelBrowserRowView(row: row, selected: false, subtitle: row.groupLabel) { choose(row) }
            }
        }
        if groups.isEmpty {
            sectionTitle("Models")
            ForEach(allRows) { row in
                ModelBrowserRowView(row: row, selected: isSelected(row), subtitle: nil) { choose(row) }
            }
        } else {
            ForEach(groups) { group in
                sectionTitle(group.label)
                ForEach(group.models) { model in
                    let row = BrowserRow(model: model, providerPin: group.active ? nil : group.kind, groupLabel: group.label)
                    ModelBrowserRowView(row: row, selected: isSelected(row), subtitle: nil) { choose(row) }
                }
            }
        }
    }

    @ViewBuilder private var searchResults: some View {
        if matches.isEmpty {
            Text("No models match \u{201C}\(query)\u{201D}")
                .font(.system(size: 13)).foregroundStyle(Ink.ink3)
                .padding(.top, 18)
                .frame(maxWidth: .infinity, alignment: .center)
        } else {
            sectionTitle("\(matches.count) \(matches.count == 1 ? "match" : "matches")")
            ForEach(matches) { row in
                ModelBrowserRowView(row: row, selected: isSelected(row), subtitle: row.groupLabel) { choose(row) }
            }
        }
    }

    private var recentBrowserRows: [BrowserRow] {
        recents.compactMap { recent in
            guard recent.modelId != currentModelId || recent.provider != normalizedCurrentPin else { return nil }
            guard let row = allRows.first(where: { $0.model.id == recent.modelId && $0.providerPin == recent.provider }) else { return nil }
            return row
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text.uppercased())
            .font(.system(size: 10, weight: .heavy)).tracking(0.8)
            .foregroundStyle(Ink.ink3)
            .padding(.top, 14).padding(.bottom, 3).padding(.leading, 2)
    }

    private func effortChips(for row: BrowserRow) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(row.model.efforts) { effort in
                    let on = currentEffort == effort.value
                    Button {
                        Tactile.selection()
                        pick(row.model.id, effort.value, row.providerPin)
                    } label: {
                        Text(effort.label)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(on ? Ink.onInk : Ink.ink2)
                            .padding(.horizontal, 11).padding(.vertical, 6)
                            .background(on ? AnyShapeStyle(Ink.ink) : AnyShapeStyle(Ink.sunk), in: Capsule())
                            .overlay(Capsule().stroke(on ? Color.clear : Ink.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(TouchButton())
                }
            }
            .padding(.vertical, 2).padding(.horizontal, 2)
        }
    }

    private func isSelected(_ row: BrowserRow) -> Bool {
        row.model.id == currentModelId && row.providerPin == normalizedCurrentPin
    }

    // Keep the user's effort when the new model speaks it; otherwise the model's own first rung.
    private func choose(_ row: BrowserRow) {
        let effort = row.model.efforts.contains(where: { $0.value == currentEffort })
            ? currentEffort
            : row.model.efforts.first?.value
        Tactile.tap(.light)
        rememberRecentModelPick(RecentModelPick(
            modelId: row.model.id,
            label: row.model.label,
            provider: row.providerPin,
            providerLabel: row.groupLabel
        ))
        pick(row.model.id, effort, row.providerPin)
        dismiss()
    }
}

private struct ModelBrowserRowView: View {
    let row: ModelBrowserSheetRow
    let selected: Bool
    let subtitle: String?
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 9) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(row.model.label)
                        .font(.system(size: 13.5, weight: selected ? .bold : .medium))
                        .foregroundStyle(Ink.ink)
                        .lineLimit(1)
                    if let detail = detailLine {
                        Text(detail).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                if row.model.supportsImages == false {
                    Text("Text only")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .padding(.horizontal, 6).padding(.vertical, 2.5)
                        .background(Ink.sunk, in: Capsule())
                }
                if selected {
                    Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Ink.clay)
                }
            }
            .padding(.horizontal, 11).padding(.vertical, 8)
            .background(selected ? Ink.clayTint : Ink.card, in: RoundedRectangle(cornerRadius: 11))
            .overlay(RoundedRectangle(cornerRadius: 11).stroke(selected ? Ink.clayLine : Ink.hair, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(TouchButton())
    }

    private var detailLine: String? {
        var parts: [String] = []
        if let subtitle, !subtitle.isEmpty { parts.append(subtitle) }
        if row.model.id != row.model.label { parts.append(row.model.id) }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }
}

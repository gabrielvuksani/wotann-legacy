import SwiftUI
import UIKit

struct MemoryView: View {
    @Environment(AppModel.self) private var app
    let openThread: ThreadOpenAction
    @State private var items: [MemoryItem] = []
    @State private var unreachable = false
    @State private var suggestions: [MemoryItem] = []
    @State private var recalls: [MemoryRecallItem] = []
    @State private var recallSummary = MemoryRecallSummaryItemSet()
    @State private var activities: [MemoryActivityItem] = []
    @State private var overview = MemoryOverview()
    @State private var mode: MemoryMode = .memory
    @State private var query = ""
    @State private var kindFilter: MemoryKindFilter = .all
    @State private var sourceFilter: MemorySourceFilter = .all
    @State private var forgetCandidate: MemoryItem?
    @State private var forgetSourceCandidate: MemoryItem?
    @State private var editorMode: MemoryEditorMode?
    @State private var editText = ""
    @State private var editKind = "fact"
    @State private var scanningSourceId: String?
    @State private var scanningRecent = false
    @State private var reviewingSuggestions = false
    @State private var scanStatus: String?
    @State private var loadFailure: String?

    enum MemoryMode: String, CaseIterable, Identifiable {
        case memory = "Memory"
        case used = "Used"
        case log = "Log"
        case review = "Review"
        case recipes = "Recipes"
        var id: String { rawValue }
    }

    private var searchQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var filtersActive: Bool {
        kindFilter != .all || sourceFilter != .all
    }

    private var loadToken: String {
        "\(mode.rawValue)|\(searchQuery)|\(kindFilter.rawValue)|\(sourceFilter.rawValue)"
    }

    var body: some View {
        VStack(spacing: 0) {
            memoryHeader
            Picker("Memory", selection: $mode) {
                ForEach(MemoryMode.allCases) { mode in Text(mode.rawValue).tag(mode) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 18).padding(.bottom, 12)

            if mode != .recipes {
                memoryOverviewStrip
                if let scanStatus {
                    memoryScanStatusCard(scanStatus)
                }
                if let loadFailure {
                    memoryReachabilityCard(loadFailure)
                }
            }

            if mode == .memory && (!items.isEmpty || !searchQuery.isEmpty || filtersActive) {
                memorySearchField
                memoryFilterControls
            }

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    switch mode {
                    case .memory:
                        if items.isEmpty && searchQuery.isEmpty && !filtersActive {
                            EmptyNote(text: loadFailure ?? (unreachable
                                ? macReachabilityText
                                : "As your agent learns about you, it remembers here. You can forget anything."))
                        } else if items.isEmpty {
                            EmptyNote(text: loadFailure ?? "No memory matches this view.")
                        }
                        ForEach(items) { item in
                            StoredMemoryCard(
                                item: item,
                                sourceScanning: item.sourceSessionId == scanningSourceId,
                                openSource: item.sourceSessionId.map { id in { openSession(id, title: item.sourceLabel) } },
                                scanSource: item.sourceSessionId.map { id in { scanSource(id) } },
                                edit: { beginEdit(item) },
                                forget: { forgetCandidate = item },
                                forgetSource: item.source.isEmpty ? nil : { forgetSourceCandidate = item }
                            )
                            .padding(.horizontal, 18).padding(.bottom, 10)
                        }
                    case .used:
                        if recalls.isEmpty {
                            EmptyNote(text: loadFailure ?? "No recent memory use yet.")
                        } else {
                            if recallSummary.hasData {
                                MemoryRecallSummaryCard(summary: recallSummary)
                                    .padding(.horizontal, 18).padding(.bottom, 10)
                            }
                            ForEach(recalls) { item in
                                MemoryRecallCard(
                                    item: item,
                                    sourceScanning: scanningSourceId == item.sessionId,
                                    openSession: { openSession(item.sessionId, title: item.title) },
                                    scanSource: { scanSource(item.sessionId) }
                                )
                                .padding(.horizontal, 18).padding(.bottom, 10)
                            }
                        }
                    case .log:
                        if activities.isEmpty {
                            EmptyNote(text: loadFailure ?? "No learning activity yet.")
                        } else {
                            ForEach(activities) { item in
                                MemoryActivityCard(
                                    item: item,
                                    sourceScanning: scanningSourceId == item.sessionId,
                                    openSession: { openSession(item.sessionId, title: item.title) },
                                    scanSource: { scanSource(item.sessionId) }
                                )
                                .padding(.horizontal, 18).padding(.bottom, 10)
                            }
                        }
                    case .review:
                        if suggestions.isEmpty {
                            EmptyNote(text: loadFailure ?? "Suggested memories will wait here when learning is set to Review.")
                        } else {
                            HStack(spacing: 10) {
                                Text("\(suggestions.count) waiting")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(Ink.ink3)
                                Spacer()
                                reviewBatchButton("Approve all", tint: Ink.clay) {
                                    await approveVisibleSuggestions()
                                }
                                reviewBatchButton("Dismiss all", tint: Ink.ink3) {
                                    await dismissVisibleSuggestions()
                                }
                            }
                            .padding(.horizontal, 18)
                            .padding(.bottom, 8)
                            ForEach(suggestions) { item in
                                SuggestedMemoryCard(
                                    item: item,
                                    openSource: item.sourceSessionId.map { id in { openSession(id, title: item.sourceLabel) } },
                                    scanSource: item.sourceSessionId.map { id in { scanSource(id) } },
                                    sourceScanning: item.sourceSessionId == scanningSourceId,
                                    approve: { Task { await approveSuggestion(item) } },
                                    dismiss: { Task { await dismissSuggestion(item) } }
                                )
                                .padding(.horizontal, 18).padding(.bottom, 10)
                            }
                        }
                    case .recipes:
                        if app.recipes.isEmpty {
                            EmptyNote(text: app.recipesLoadFailed ? macReachabilityText : "Saved repeatable work will land here.")
                        } else {
                            ForEach(app.recipes) { recipe in
                                let lastRunSessionId = recipe.lastRunSessionId ?? ""
                                RecipeLibraryRow(
                                    recipe: recipe,
                                    recentAppEvents: app.autonomyBriefing.recentAppEvents,
                                    run: { runRecipe(recipe) },
                                    activate: { Task { await app.activateRecipe(recipe.id) } },
                                    schedule: { Task { await app.scheduleRecipe(recipe) } },
                                    scheduleAction: { Task { await app.scheduleActionRecipe(recipe) } },
                                    scheduleFile: { path, actionMode in Task { await app.scheduleRecipeOnFile(recipe, path: path, actionMode: actionMode) } },
                                    scheduleEvent: { event, actionMode in Task { await app.scheduleRecipeOnAppEvent(recipe, event: event, actionMode: actionMode) } },
                                    makeLocationEvent: { phase in await app.currentLocationTriggerEvent(phase: phase) },
                                    preapprove: { Task { await app.preapproveRecipe(recipe) } },
                                    share: { shareRecipe(recipe) },
                                    openLastRun: lastRunSessionId.isEmpty ? nil : { openSession(lastRunSessionId, title: recipe.name) },
                                    openSource: recipe.sourceSessionId.isEmpty ? nil : { openSession(recipe.sourceSessionId, title: recipe.name) },
                                    delete: { Task { await app.deleteRecipe(recipe.id) } }
                                )
                            }
                        }
                    }
                }
                .padding(.horizontal, mode == .recipes ? 18 : 0)
                .padding(.bottom, TabScrollMetrics.bottomTail)
            }
        }
        .background(Ink.paper)
        .task(id: loadToken) { await loadDebounced() }
        .refreshable { await load() }
        .sheet(item: $editorMode) { mode in
            MemoryEditSheet(title: mode.title, text: $editText, kind: $editKind) {
                switch mode {
                case .create:
                    return await createMemory()
                case .edit(let item):
                    return await updateMemory(item)
                }
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .confirmationDialog("Forget this memory?", isPresented: forgetDialogOpen, titleVisibility: .visible) {
            if let item = forgetCandidate {
                Button("Forget memory", role: .destructive) {
                    Task { await forget(item) }
                }
            }
            Button("Cancel", role: .cancel) { forgetCandidate = nil }
        } message: {
            if let item = forgetCandidate {
                Text(item.text)
            }
        }
        .confirmationDialog("Forget this source?", isPresented: forgetSourceDialogOpen, titleVisibility: .visible) {
            if let item = forgetSourceCandidate {
                Button("Forget source", role: .destructive) {
                    Task { await forgetSource(item) }
                }
            }
            Button("Cancel", role: .cancel) { forgetSourceCandidate = nil }
        } message: {
            if let item = forgetSourceCandidate {
                Text("Remove every memory learned from \(item.sourceLabel).")
            }
        }
    }

    private var forgetDialogOpen: Binding<Bool> {
        Binding(get: { forgetCandidate != nil }, set: { if !$0 { forgetCandidate = nil } })
    }

    private var forgetSourceDialogOpen: Binding<Bool> {
        Binding(get: { forgetSourceCandidate != nil }, set: { if !$0 { forgetSourceCandidate = nil } })
    }

    private var memoryHeader: some View {
        HStack {
            Text("Memory").font(.display(28)).foregroundStyle(Ink.ink)
            Spacer()
            Button { scanRecentMemories() } label: {
                Image(systemName: scanningRecent ? "hourglass" : "arrow.clockwise")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .frame(width: 34, height: 34)
                    .background(Ink.card, in: Circle())
                    .overlay(Circle().stroke(Ink.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .disabled(scanningRecent || scanningSourceId != nil)
            Button { beginCreate() } label: {
                Image(systemName: "plus")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .frame(width: 34, height: 34)
                    .background(Ink.card, in: Circle())
                    .overlay(Circle().stroke(Ink.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 10)
    }

    private var macReachabilityText: String {
        "Couldn't reach your Mac. Make sure it is awake, then pull to retry."
    }

    private var memorySearchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Ink.ink3)
            TextField("Search memory", text: $query)
                .textInputAutocapitalization(.never)
                .disableAutocorrection(true)
                .font(.system(size: 14))
                .foregroundStyle(Ink.ink)
            if !searchQuery.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
        .padding(.horizontal, 18).padding(.bottom, 12)
    }

    private var memoryOverviewStrip: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                MemoryOverviewMetric(symbol: "bookmark", title: "Stored", value: overview.total, tint: Ink.clay)
                MemoryOverviewMetric(
                    symbol: "checklist",
                    title: "Review",
                    value: overview.pendingReview,
                    tint: overview.pendingReview > 0 ? Ink.warm : Ink.ink3
                )
                MemoryOverviewMetric(symbol: "point.3.connected.trianglepath.dotted", title: "Sources", value: overview.sourceCount, tint: Color(hex: 0x3F6F8F))
            }
            overviewChipRow(overview.byKind.filter { $0.count > 0 })
            overviewChipRow(overview.bySourceKind.filter { $0.count > 0 })
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 12)
    }

    private func memoryScanStatusCard(_ text: String) -> some View {
        HStack(spacing: 9) {
            Image(systemName: scanningSourceId == nil && !scanningRecent ? "bookmark" : "hourglass")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.clay)
            Text(text)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Ink.ink2)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
        .padding(.horizontal, 18)
        .padding(.bottom, 12)
    }

    private func memoryReachabilityCard(_ text: String) -> some View {
        HStack(spacing: 9) {
            Image(systemName: "exclamationmark.circle")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.clay)
            Text(text)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Ink.ink2)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.clayLine, lineWidth: 0.5))
        .padding(.horizontal, 18)
        .padding(.bottom, 12)
    }

    @ViewBuilder
    private func overviewChipRow(_ counts: [MemoryOverviewCount]) -> some View {
        if !counts.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(counts) { item in
                        Text("\(item.label) \(item.count)")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink2)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(Ink.card, in: Capsule())
                            .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                    }
                }
            }
        }
    }

    private var memoryFilterControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            filterRow(MemoryKindFilter.allCases, selection: $kindFilter)
            filterRow(MemorySourceFilter.allCases, selection: $sourceFilter)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 12)
    }

    private func filterRow<T: Identifiable & RawRepresentable & Equatable>(_ values: [T], selection: Binding<T>) -> some View where T.RawValue == String {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                ForEach(values) { value in
                    Button { selection.wrappedValue = value } label: {
                        Text(value.rawValue)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(selection.wrappedValue == value ? Ink.onInk : Ink.ink2)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(selection.wrappedValue == value ? Ink.ink : Ink.card, in: Capsule())
                            .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func loadDebounced() async {
        if mode == .memory && !searchQuery.isEmpty {
            try? await Task.sleep(nanoseconds: 220_000_000)
            if Task.isCancelled { return }
        }
        await load()
    }

    private func load() async {
        switch mode {
        case .memory:
            await loadMemories()
        case .used:
            await loadRecalls()
        case .log:
            await loadActivity()
        case .review:
            await loadSuggestions()
        case .recipes:
            await app.loadRecipes()
            await app.loadAutonomyBriefing()
            loadFailure = app.recipesLoadFailed ? macReachabilityText : nil
        }
    }

    private func loadMemories() async {
        let trimmed = searchQuery
        let method = trimmed.isEmpty ? "memory.list" : "memory.search"
        var params: [String: Any] = trimmed.isEmpty ? ["limit": 300] : ["query": trimmed, "limit": 100]
        if let kind = kindFilter.param { params["kind"] = kind }
        if let sourceKind = sourceFilter.param { params["sourceKind"] = sourceKind }
        do {
            let result = try await app.link.rpc(method, params)
            items = (result["memories"] as? [[String: Any]] ?? []).compactMap { MemoryItem(json: $0) }
            unreachable = false
            loadFailure = nil
            await loadOverview()
        } catch {
            unreachable = items.isEmpty
            loadFailure = macReachabilityText
        }
    }

    private func loadSuggestions() async {
        do {
            let result = try await app.link.rpc("memory.suggestions", ["limit": 100])
            suggestions = (result["suggestions"] as? [[String: Any]] ?? []).compactMap { MemoryItem(json: $0) }
            loadFailure = nil
            await loadOverview()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func loadRecalls() async {
        do {
            let result = try await app.link.rpc("memory.recentRecall", ["limit": 40])
            recalls = (result["recall"] as? [[String: Any]] ?? []).compactMap { MemoryRecallItem(json: $0) }
            loadFailure = nil
            do {
                let summary = try await app.link.rpc("memory.recallSummary", ["limit": 200])
                recallSummary = MemoryRecallSummaryItemSet(json: summary)
            } catch {
                loadFailure = "Couldn't refresh memory influence. Pull to retry."
            }
            await loadOverview()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func loadActivity() async {
        do {
            let result = try await app.link.rpc("memory.activity", ["limit": 60])
            activities = (result["activity"] as? [[String: Any]] ?? []).compactMap { MemoryActivityItem(json: $0) }
            loadFailure = nil
            await loadOverview()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func loadOverview() async {
        do {
            let result = try await app.link.rpc("memory.overview", [:])
            overview = MemoryOverview(json: result)
        } catch {
            loadFailure = "Couldn't refresh memory summary. Pull to retry."
        }
    }

    private func forget(_ item: MemoryItem) async {
        do {
            _ = try await app.link.rpc("memory.forget", ["id": item.id])
            items.removeAll { $0.id == item.id }
            forgetCandidate = nil
            loadFailure = nil
            await loadOverview()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func forgetSource(_ item: MemoryItem) async {
        let cleanSource = item.source.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSource.isEmpty else { return }
        do {
            _ = try await app.link.rpc("memory.forgetSource", ["source": cleanSource])
            items.removeAll { $0.source == item.source }
            forgetSourceCandidate = nil
            loadFailure = nil
            await loadOverview()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func beginEdit(_ item: MemoryItem) {
        editText = item.text
        editKind = item.kind
        editorMode = .edit(item)
    }

    private func beginCreate() {
        editText = ""
        editKind = "fact"
        editorMode = .create
    }

    private func createMemory() async -> Bool {
        let trimmed = editText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        do {
            _ = try await app.link.rpc("memory.create", ["kind": editKind, "text": trimmed])
            editorMode = nil
            loadFailure = nil
            await loadMemories()
            return true
        } catch {
            loadFailure = macReachabilityText
            return false
        }
    }

    private func updateMemory(_ item: MemoryItem) async -> Bool {
        let trimmed = editText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        do {
            _ = try await app.link.rpc("memory.update", ["id": item.id, "kind": editKind, "text": trimmed])
            editorMode = nil
            loadFailure = nil
            await loadMemories()
            return true
        } catch {
            loadFailure = macReachabilityText
            return false
        }
    }

    private func approveSuggestion(_ item: MemoryItem) async {
        do {
            _ = try await app.link.rpc("memory.approveSuggestion", ["id": item.id])
            suggestions.removeAll { $0.id == item.id }
            loadFailure = nil
            await loadMemories()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func dismissSuggestion(_ item: MemoryItem) async {
        do {
            _ = try await app.link.rpc("memory.dismissSuggestion", ["id": item.id])
            suggestions.removeAll { $0.id == item.id }
            loadFailure = nil
            await loadOverview()
        } catch {
            loadFailure = macReachabilityText
        }
    }

    private func approveVisibleSuggestions() async {
        let ids = suggestions.map(\.id)
        guard !ids.isEmpty, !reviewingSuggestions else { return }
        reviewingSuggestions = true
        defer { reviewingSuggestions = false }
        var processed: Set<String> = []
        for id in ids {
            do {
                _ = try await app.link.rpc("memory.approveSuggestion", ["id": id])
                processed.insert(id)
            } catch {
                loadFailure = macReachabilityText
                break
            }
        }
        suggestions.removeAll { processed.contains($0.id) }
        if processed.count == ids.count { loadFailure = nil }
        await loadMemories()
        await loadSuggestions()
    }

    private func dismissVisibleSuggestions() async {
        let ids = suggestions.map(\.id)
        guard !ids.isEmpty, !reviewingSuggestions else { return }
        reviewingSuggestions = true
        defer { reviewingSuggestions = false }
        var processed: Set<String> = []
        for id in ids {
            do {
                _ = try await app.link.rpc("memory.dismissSuggestion", ["id": id])
                processed.insert(id)
            } catch {
                loadFailure = macReachabilityText
                break
            }
        }
        suggestions.removeAll { processed.contains($0.id) }
        if processed.count == ids.count { loadFailure = nil }
        await loadOverview()
    }

    private func reviewBatchButton(_ title: String, tint: Color, action: @escaping () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(tint)
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(Ink.card, in: Capsule())
                .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
        .disabled(reviewingSuggestions)
    }

    private func scanSource(_ sessionId: String) {
        let cleanSessionId = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSessionId.isEmpty, scanningSourceId != cleanSessionId, !scanningRecent else { return }
        scanningSourceId = cleanSessionId
        scanStatus = nil
        Task {
            defer { scanningSourceId = nil }
            guard let result = try? await app.link.rpc("memory.scanSession", ["sessionId": cleanSessionId]) else {
                scanStatus = "Memory scan failed"
                return
            }
            scanStatus = memoryScanLabel(result)
            await load()
        }
    }

    private func scanRecentMemories() {
        guard !scanningRecent, scanningSourceId == nil else { return }
        scanningRecent = true
        scanStatus = nil
        Task {
            defer { scanningRecent = false }
            guard let result = try? await app.link.rpc("memory.scanRecent", ["limit": 8]) else {
                scanStatus = "Memory scan failed"
                return
            }
            scanStatus = memoryScanLabel(result)
            await load()
        }
    }

    private func runRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive else { return }
        Task {
            guard let sessionId = await app.runRecipe(recipe) else { return }
            openSession(sessionId, title: recipe.name)
        }
    }

    private func shareRecipe(_ recipe: RecipeSummary) {
        Task {
            guard let text = await app.exportRecipe(recipe) else { return }
            UIPasteboard.general.string = text
        }
    }

    private func openSession(_ sessionId: String, title: String) {
        openThread(ThreadModel(sessionId: sessionId, title: title, link: app.link, isNew: false))
    }
}

private struct MemoryOverviewMetric: View {
    let symbol: String
    let title: String
    let value: Int
    let tint: Color

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 23, height: 23)
                .background(tint.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 0) {
                Text("\(value)")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(Ink.ink)
                Text(title.uppercased())
                    .font(.system(size: 8.5, weight: .heavy))
                    .tracking(0.45)
                    .foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct EditableMemoryKind: Identifiable {
    let value: String
    let label: String
    var id: String { value }
}

private let editableMemoryKinds: [EditableMemoryKind] = [
    EditableMemoryKind(value: "profile", label: "About you"),
    EditableMemoryKind(value: "preference", label: "Preference"),
    EditableMemoryKind(value: "fact", label: "Fact"),
    EditableMemoryKind(value: "episode", label: "Moment"),
]

private struct MemoryEditSheet: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    @Binding var text: String
    @Binding var kind: String
    let onSave: () async -> Bool

    private var canSave: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                Picker("Type", selection: $kind) {
                    ForEach(editableMemoryKinds) { option in
                        Text(option.label).tag(option.value)
                    }
                }
                .pickerStyle(.segmented)
                TextEditor(text: $text)
                    .font(.system(size: 15))
                    .foregroundStyle(Ink.ink)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(minHeight: 150)
                    .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Ink.paper)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            if await onSave() {
                                dismiss()
                            }
                        }
                    }
                    .disabled(!canSave)
                }
            }
        }
    }
}

private struct StoredMemoryCard: View {
    let item: MemoryItem
    let sourceScanning: Bool
    let openSource: (() -> Void)?
    let scanSource: (() -> Void)?
    let edit: () -> Void
    let forget: () -> Void
    let forgetSource: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(item.kindLabel.uppercased())
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(Ink.clay)
                Spacer()
                if let openSource {
                    Button(action: openSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                if let scanSource {
                    Button(action: scanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                }
                Button(action: edit) {
                    Image(systemName: "pencil")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                if let forgetSource {
                    Button(action: forgetSource) {
                        Image(systemName: "rectangle.stack")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                Button(action: forget) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.text)
                .font(.system(size: 13.5))
                .foregroundStyle(Ink.ink)
                .lineSpacing(2)
            Text(item.metaLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct SuggestedMemoryCard: View {
    let item: MemoryItem
    let openSource: (() -> Void)?
    let scanSource: (() -> Void)?
    let sourceScanning: Bool
    let approve: () -> Void
    let dismiss: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(item.kindLabel.uppercased())
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(Ink.clay)
                Spacer()
                if let openSource {
                    Button(action: openSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                if let scanSource {
                    Button(action: scanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                }
                Button(action: approve) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Ink.clay)
                }
                .buttonStyle(.plain)
                Button(action: dismiss) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.text)
                .font(.system(size: 13.5))
                .foregroundStyle(Ink.ink)
                .lineSpacing(2)
            Text(item.metaLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct MemoryRecallCard: View {
    let item: MemoryRecallItem
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(item.title.isEmpty ? "Conversation" : item.title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(shortRelative(item.at))
                    .font(.system(size: 11))
                    .foregroundStyle(Ink.ink3)
                Spacer(minLength: 8)
                Button(action: scanSource) {
                    Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                .disabled(sourceScanning)
                Button(action: openSession) {
                    Image(systemName: "arrow.up.right.square")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.countLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
            ForEach(item.memories.prefix(2)) { memory in
                HStack(alignment: .top, spacing: 7) {
                    Text(memory.kindLabel.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .tracking(0.55)
                        .foregroundStyle(Ink.clay)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(Ink.clay.opacity(0.10), in: Capsule())
                    Text(memory.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Ink.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct MemoryRecallSummaryCard: View {
    let summary: MemoryRecallSummaryItemSet

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Top influence")
                    .font(.system(size: 12, weight: .bold))
                    .tracking(0.45)
                    .foregroundStyle(Ink.ink3)
                Spacer()
                Text("\(summary.memoryUseCount) uses")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
            }
            HStack(spacing: 7) {
                summaryMetric("Turns", summary.turnCount)
                summaryMetric("Details", summary.uniqueMemoryCount)
                if let source = summary.topSources.first {
                    Text("Source \(source.useCount)")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(Ink.paper, in: Capsule())
                }
            }
            ForEach(summary.topMemories.prefix(3)) { memory in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 7) {
                        Text(memory.kindLabel.uppercased())
                            .font(.system(size: 9.5, weight: .bold))
                            .tracking(0.55)
                            .foregroundStyle(Ink.clay)
                        Text("\(memory.useCount)x")
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(Ink.ink3)
                        Text("last \(shortRelative(memory.lastUsedAt))")
                            .font(.system(size: 10.5))
                            .foregroundStyle(Ink.ink3)
                    }
                    Text(memory.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Ink.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }

    private func summaryMetric(_ label: String, _ value: Int) -> some View {
        Text("\(label) \(value)")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Ink.ink2)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(Ink.paper, in: Capsule())
    }
}

private struct MemoryActivityCard: View {
    let item: MemoryActivityItem
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: item.symbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 24, height: 24)
                    .background(tint.opacity(0.11), in: Circle())
                Text(item.actionLabel)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Ink.ink)
                Text(shortRelative(item.at))
                    .font(.system(size: 11))
                    .foregroundStyle(Ink.ink3)
                Spacer(minLength: 8)
                Button(action: scanSource) {
                    Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                .disabled(sourceScanning)
                Button(action: openSession) {
                    Image(systemName: "arrow.up.right.square")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.title.isEmpty ? "Conversation" : item.title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .fixedSize(horizontal: false, vertical: true)
            if let text = item.text, !text.isEmpty {
                Text(text)
                    .font(.system(size: 13))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(item.detailLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }

    private var tint: Color {
        switch item.action {
        case "saved": return Ink.clay
        case "suggested": return Ink.warm
        case "recalled": return Color(hex: 0x3F6F8F)
        default: return Ink.ink3
        }
    }
}

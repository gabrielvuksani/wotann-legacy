import SwiftUI
import UIKit

private enum TabScrollMetrics {
    static let bottomTail: CGFloat = 112
}

// A plain serif screen header in the locked language, for the secondary tabs (which have no pushes,
// so they need no navigation bar).
struct ScreenHeader: View {
    let title: String
    var body: some View {
        HStack {
            Text(title).font(.display(28)).foregroundStyle(Ink.ink)
            Spacer()
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 10)
    }
}

// Activity: the cross-session feed of what the agent has been doing, from activity.recent.
private enum BrowserReviewScope: String, CaseIterable, Identifiable {
    case all = "All"
    case actions = "Actions"
    case reads = "Reads"
    case verified = "Verified"
    case rollback = "Rollback"
    case failed = "Failed"

    var id: String { rawValue }

    var kindParam: String? {
        switch self {
        case .actions: return "action"
        case .reads: return "read"
        case .all, .verified, .rollback, .failed: return nil
        }
    }

    var okParam: Bool? {
        self == .failed ? false : nil
    }

    var verifiedParam: Bool? {
        self == .verified ? true : nil
    }

    var rollbackParam: String? {
        self == .rollback ? "attempted" : nil
    }
}

private enum MemoryKindFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case profile = "About you"
    case preference = "Prefs"
    case fact = "Facts"
    case episode = "Moments"

    var id: String { rawValue }
    var param: String? { self == .all ? nil : String(describing: self) }
}

private enum MemorySourceFilter: String, CaseIterable, Identifiable {
    case all = "Any source"
    case conversation = "Chats"
    case manual = "Manual"
    case agent = "Agent"
    case scheduled = "Scheduled"
    case source = "Other"

    var id: String { rawValue }
    var param: String? { self == .all ? nil : String(describing: self) }
}

private enum MemoryEditorMode: Identifiable {
    case create
    case edit(MemoryItem)

    var id: String {
        switch self {
        case .create: return "create"
        case .edit(let item): return item.id
        }
    }

    var title: String {
        switch self {
        case .create: return "Add Memory"
        case .edit: return "Correct Memory"
        }
    }
}

struct ActivityView: View {
    @Environment(AppModel.self) private var app
    @State private var items: [ActivityItem] = []
    @State private var unreachable = false
    @State private var browserItems: [BrowserHistoryItem] = []
    @State private var browserUnreachable = false
    @State private var browserScope: BrowserReviewScope = .all
    @State private var browserQuery = ""
    @State private var browserScreenshotReview: BrowserScreenshotReview?

    private var browserSearchQuery: String {
        browserQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var browserFilterActive: Bool {
        browserScope != .all || !browserSearchQuery.isEmpty
    }

    private var browserLoadToken: String {
        "\(browserScope.rawValue)|\(browserSearchQuery)"
    }

    var body: some View {
        VStack(spacing: 0) {
            ScreenHeader(title: "Activity")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if items.isEmpty && browserItems.isEmpty && !browserFilterActive {
                        EmptyNote(text: unreachable
                            ? "Couldn't reach your Mac. Make sure it is awake, then pull to retry."
                            : "Nothing yet. What your agent does will show up here.")
                    }
                    if !browserItems.isEmpty || browserFilterActive {
                        browserSectionHeader
                        browserSearchField
                        if browserItems.isEmpty {
                            EmptyNote(text: browserUnreachable
                                ? "Couldn't load browser history. Make sure your Mac is awake, then pull to retry."
                                : "No browser work matches this filter.")
                        } else {
                            ForEach(browserItems.prefix(16)) { item in
                                BrowserHistoryCard(item: item) {
                                    browserScreenshotReview = BrowserScreenshotReview(
                                        current: item,
                                        previous: previousScreenshot(before: item)
                                    )
                                }
                                    .padding(.horizontal, 18).padding(.bottom, 10)
                            }
                        }
                    }
                    if !items.isEmpty {
                        sectionTitle("All activity")
                    }
                    ForEach(items) { item in
                        HStack(alignment: .top, spacing: 11) {
                            ClayGlyph(symbol: item.symbol)
                            VStack(alignment: .leading, spacing: 3) {
                                if !item.title.isEmpty {
                                    Text(item.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
                                }
                                Text(item.text).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(3)
                                Text(shortRelative(item.at)).font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(13)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
                        .padding(.horizontal, 18).padding(.bottom, 10)
                    }
                }
                .padding(.bottom, TabScrollMetrics.bottomTail)
            }
        }
        .background(Ink.paper)
        .task { await loadActivity() }
        .task(id: browserLoadToken) { await loadBrowserDebounced() }
        .sheet(item: $browserScreenshotReview) { review in
            BrowserScreenshotReviewSheet(review: review)
        }
        .refreshable {
            await loadActivity()
            await loadBrowser()
        }
    }

    private var browserSectionHeader: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Browser")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                Spacer(minLength: 8)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(BrowserReviewScope.allCases) { scope in
                        Button { browserScope = scope } label: {
                            Text(scope.rawValue)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(browserScope == scope ? Ink.onInk : Ink.ink2)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(browserScope == scope ? Ink.ink : Ink.card, in: Capsule())
                                .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 4)
        .padding(.bottom, 8)
    }

    private var browserSearchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Ink.ink3)
            TextField("Search browser history", text: $browserQuery)
                .textInputAutocapitalization(.never)
                .disableAutocorrection(true)
                .font(.system(size: 14))
                .foregroundStyle(Ink.ink)
            if !browserSearchQuery.isEmpty {
                Button { browserQuery = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
        .padding(.horizontal, 18).padding(.bottom, 10)
    }

    private func loadActivity() async {
        do {
            let result = try await app.link.rpc("activity.recent", ["limit": 60])
            items = (result["activity"] as? [[String: Any]] ?? []).compactMap { ActivityItem(json: $0) }
            unreachable = false
        } catch {
            // A dropped link must not masquerade as a genuinely empty history.
            unreachable = items.isEmpty
        }
    }

    private func loadBrowserDebounced() async {
        if !browserSearchQuery.isEmpty {
            try? await Task.sleep(nanoseconds: 220_000_000)
            if Task.isCancelled { return }
        }
        await loadBrowser()
    }

    private func loadBrowser() async {
        var params: [String: Any] = ["limit": 80]
        if let kind = browserScope.kindParam { params["kind"] = kind }
        if !browserSearchQuery.isEmpty { params["query"] = browserSearchQuery }
        if let ok = browserScope.okParam { params["ok"] = ok }
        if let verified = browserScope.verifiedParam { params["verified"] = verified }
        if let rollback = browserScope.rollbackParam { params["rollback"] = rollback }
        do {
            let result = try await app.link.rpc("browser.history", params)
            browserItems = (result["history"] as? [[String: Any]] ?? []).compactMap { BrowserHistoryItem(json: $0) }
            browserUnreachable = false
        } catch {
            browserUnreachable = browserItems.isEmpty
        }
    }

    private func previousScreenshot(before item: BrowserHistoryItem) -> BrowserHistoryItem? {
        guard let index = browserItems.firstIndex(where: { $0.id == item.id }) else { return nil }
        let currentHost = browserHistoryHostKey(item.url)
        return browserItems.dropFirst(index + 1).first { candidate in
            guard candidate.screenshot?.previewImageUrl != nil else { return false }
            if !item.sessionId.isEmpty, candidate.sessionId != item.sessionId { return false }
            let candidateHost = browserHistoryHostKey(candidate.url)
            return currentHost.isEmpty || candidateHost.isEmpty || currentHost == candidateHost
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Ink.ink3)
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 8)
    }
}

// Memory: what the agent knows about you (the continuity surface), from memory.list, with forget.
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

// Artifacts: retained documents and drafts, using the same daemon store as the Mac app.
struct ArtifactsView: View {
    @Environment(AppModel.self) private var app
    let openThread: ThreadOpenAction
    @State private var loadFailure: String?

    var body: some View {
        VStack(spacing: 0) {
            ScreenHeader(title: "Artifacts")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let loadFailure {
                        EmptyNote(text: loadFailure)
                    } else if app.artifacts.isEmpty {
                        EmptyNote(text: app.artifactsLoadFailed
                            ? "Couldn't reach your Mac. Make sure it is awake, then pull to retry."
                            : "Documents Wotann makes will land here.")
                    } else {
                        ForEach(app.artifacts) { artifact in
                            ArtifactLibraryRow(
                                artifact: artifact,
                                open: { openArtifact(artifact) },
                                delete: { Task { await app.deleteArtifact(artifact.id) } }
                            )
                        }
                    }
                }
                .padding(.horizontal, 18)
                .padding(.bottom, TabScrollMetrics.bottomTail)
            }
        }
        .background(Ink.paper)
        .task { await loadArtifacts() }
        .task(id: app.selectedProjectId) { await loadArtifacts() }
        .refreshable { await loadArtifacts() }
    }

    private func loadArtifacts() async {
        await app.loadArtifacts()
        loadFailure = app.artifactsLoadFailed ? "Couldn't reach your Mac. Make sure it is awake, then pull to retry." : nil
    }

    private func openArtifact(_ summary: ArtifactSummary) {
        Task {
            do {
                let result = try await app.link.rpc("artifacts.get", ["id": summary.id])
                guard let json = result["artifact"] as? [String: Any],
                      let artifact = Artifact(json: json) else { return }
                let model = ThreadModel(
                    sessionId: artifact.sessionId ?? app.newSessionID(),
                    title: artifact.title,
                    link: app.link,
                    projectId: artifact.projectId,
                    isNew: false
                )
                model.openArtifact = artifact
                loadFailure = nil
                openThread(model)
            } catch {
                loadFailure = "Couldn't open that artifact. Make sure your Mac is awake, then try again."
            }
        }
    }
}

private struct ArtifactLibraryRow: View {
    let artifact: ArtifactSummary
    let open: () -> Void
    let delete: () -> Void

    var body: some View {
        libraryRow(
            symbol: artifact.symbol,
            title: artifact.title,
            detail: artifact.preview.isEmpty ? artifact.kindLabel : artifact.preview,
            foot: artifactFoot,
            primary: open,
            trailing: delete,
            trailingSymbol: "trash"
        )
    }

    private var artifactFoot: String {
        let when = shortRelative(artifact.updatedAt)
        let edits = artifact.versionCount == 0 ? "" : "\(artifact.versionCount) edit\(artifact.versionCount == 1 ? "" : "s")"
        return [when, edits].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}

private struct RecipeLibraryRow: View {
    let recipe: RecipeSummary
    let recentAppEvents: [AutonomyBriefingAppEvent]
    let run: () -> Void
    let activate: () -> Void
    let schedule: () -> Void
    let scheduleAction: () -> Void
    let scheduleFile: (String, Bool) -> Void
    let scheduleEvent: (String, Bool) -> Void
    let makeLocationEvent: (LocationTriggerPhase) async -> String?
    let preapprove: () -> Void
    let share: () -> Void
    let openLastRun: (() -> Void)?
    let openSource: (() -> Void)?
    let delete: () -> Void
    @State private var watchPath = ""

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                Button(action: run) {
                    LibraryRowBody(
                        symbol: recipe.isActive ? "arrow.triangle.2.circlepath" : "wand.and.stars",
                        title: recipe.name,
                        detail: recipeDetail,
                        foot: recipeFoot,
                        steps: Array(recipe.stepsPreview.prefix(2))
                    )
                }
                .buttonStyle(.plain)
                .disabled(!recipe.isActive)
                .opacity(recipe.isActive ? 1 : 0.72)
                if recipe.isActive {
                    HStack(spacing: 8) {
                        TextField("Path or app event", text: $watchPath)
                            .textInputAutocapitalization(.never)
                            .disableAutocorrection(true)
                            .font(.system(size: 12.5))
                            .foregroundStyle(Ink.ink)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        Button { scheduleFile(cleanWatchPath, false) } label: {
                            Image(systemName: "folder.badge.gearshape")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.clayInk)
                                .frame(width: 34, height: 34)
                                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        .disabled(cleanWatchPath.isEmpty)
                        Button { scheduleEvent(cleanWatchPath, false) } label: {
                            Image(systemName: "app.badge")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.clayInk)
                                .frame(width: 34, height: 34)
                                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        .disabled(cleanWatchPath.isEmpty)
                        Menu {
                            Button("Calendar meeting") { watchPath = "Calendar: meeting starts" }
                            Button("Reminder due") { watchPath = "Reminders: reminder due" }
                            Button("Unread mail") { watchPath = "Mail: unread message" }
                            Button("Note changed") { watchPath = "Notes: note changed" }
                            Button("Music playing") { watchPath = "Music: track playing" }
                            if !recentAppEvents.isEmpty {
                                Divider()
                                ForEach(recentAppEvents) { event in
                                    Button(event.shortTitle) { watchPath = event.event }
                                }
                            }
                            Button("Arrive here") { fillCurrentLocationTrigger(.enter) }
                            Button("Leave here") { fillCurrentLocationTrigger(.exit) }
                        } label: {
                            Image(systemName: LocationTriggerEvent.parse(cleanWatchPath) == nil ? "app.badge" : "location.circle.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Ink.clayInk)
                                .frame(width: 34, height: 34)
                                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        if recipe.isPreapproved {
                            Button { scheduleFile(cleanWatchPath, true) } label: {
                                Image(systemName: "bolt.badge.clock")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.ok)
                                    .frame(width: 34, height: 34)
                                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                            .disabled(cleanWatchPath.isEmpty)
                            Button { scheduleEvent(cleanWatchPath, true) } label: {
                                Image(systemName: "bolt.circle")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.ok)
                                    .frame(width: 34, height: 34)
                                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                            .disabled(cleanWatchPath.isEmpty)
                        }
                    }
                    .padding(.leading, 4)
                }
            }

            VStack(spacing: 10) {
                if !recipe.isActive {
                    Button(action: activate) {
                        Image(systemName: "checkmark.circle").font(.system(size: 12)).foregroundStyle(Ink.ok)
                    }
                    .buttonStyle(.plain)
                }
                if recipe.isActive {
                    Button(action: schedule) {
                        Image(systemName: "calendar.badge.clock").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    Button(action: preapprove) {
                        Image(systemName: recipe.isPreapproved ? "shield.fill" : "shield").font(.system(size: 12)).foregroundStyle(recipe.isPreapproved ? Ink.ok : Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    if recipe.isPreapproved {
                        Button(action: scheduleAction) {
                            Image(systemName: "bolt.circle").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                        }
                        .buttonStyle(.plain)
                    }
                }
                Button(action: share) {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                if let openLastRun {
                    Button(action: openLastRun) {
                        Image(systemName: "clock.arrow.circlepath").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                if let openSource {
                    Button(action: openSource) {
                        Image(systemName: "text.bubble").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                Button(action: delete) {
                    Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 13)
        }
        .padding(.bottom, 10)
    }

    private var recipeDetail: String {
        if !recipe.isActive && recipe.note.isEmpty { return "Drafted from self-improvement. Review before running." }
        if recipe.isPreapproved && recipe.note.isEmpty { return "Pre-approved for scheduled action mode." }
        if recipe.note.isEmpty { return "Runs as a normal guarded chat." }
        return recipe.note
    }

    private var recipeFoot: String {
        let when = shortRelative(recipe.lastRunAt ?? recipe.updatedAt)
        let status = recipe.isActive ? "" : "Draft \u{00B7} "
        let approval = recipe.isPreapproved ? "Pre-approved \u{00B7} " : ""
        return "\(status)\(approval)\(recipe.stepCount) step\(recipe.stepCount == 1 ? "" : "s") \u{00B7} Run \(recipe.runCount)x\(when.isEmpty ? "" : " \u{00B7} \(when)")"
    }

    private var cleanWatchPath: String {
        watchPath.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func fillCurrentLocationTrigger(_ phase: LocationTriggerPhase) {
        Task {
            guard let event = await makeLocationEvent(phase) else { return }
            watchPath = event
        }
    }
}

private func libraryRow(
    symbol: String,
    title: String,
    detail: String,
    foot: String,
    primary: @escaping () -> Void,
    trailing: @escaping () -> Void,
    trailingSymbol: String
) -> some View {
    HStack(alignment: .top, spacing: 10) {
        Button(action: primary) {
            LibraryRowBody(symbol: symbol, title: title, detail: detail, foot: foot, steps: [])
        }
        .buttonStyle(.plain)

        Button(action: trailing) {
            Image(systemName: trailingSymbol).font(.system(size: 12)).foregroundStyle(Ink.ink3)
        }
        .buttonStyle(.plain)
        .padding(.top, 13)
    }
    .padding(.bottom, 10)
}

private struct LibraryRowBody: View {
    let symbol: String
    let title: String
    let detail: String
    let foot: String
    let steps: [String]

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            ClayGlyph(symbol: symbol)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(detail).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(2)
                ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                    Text("- \(step)").font(.system(size: 11)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
                if !foot.isEmpty {
                    Text(foot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
    }
}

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

// A centered empty-state note for the secondary screens.
struct EmptyNote: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.system(size: 13)).foregroundStyle(Ink.ink2)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity).padding(.vertical, 50).padding(.horizontal, 34)
    }
}

// One activity feed entry, from activity.recent.
struct ActivityItem: Identifiable {
    let id = UUID()
    let title: String
    let text: String
    let kind: String
    let at: String

    init?(json: [String: Any]) {
        guard let text = json["text"] as? String else { return nil }
        self.title = json["title"] as? String ?? ""
        self.text = text
        self.kind = json["kind"] as? String ?? "action"
        self.at = json["at"] as? String ?? ""
    }

    var symbol: String {
        switch kind {
        case "memory": return "bookmark"
        case "error": return "exclamationmark.triangle"
        default: return "waveform.path.ecg"
        }
    }
}

// One thing the agent remembers, from memory.list.
struct MemoryItem: Identifiable {
    let id: String
    let kind: String
    let text: String
    let source: String
    let createdAt: String
    let sourceKind: String
    let sourceLabel: String
    let sourceSessionId: String?
    let sourceTitle: String?

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let text = json["text"] as? String else { return nil }
        self.id = id
        self.kind = json["kind"] as? String ?? "fact"
        self.text = text
        self.source = json["source"] as? String ?? ""
        self.createdAt = json["createdAt"] as? String ?? ""
        self.sourceKind = json["sourceKind"] as? String ?? "source"
        let label = json["sourceLabel"] as? String ?? ""
        self.sourceLabel = label.isEmpty ? (self.source.isEmpty ? "Unknown source" : "Source \(self.source)") : label
        self.sourceSessionId = json["sourceSessionId"] as? String
        self.sourceTitle = json["sourceTitle"] as? String
    }

    var kindLabel: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }

    var metaLabel: String {
        let when = shortRelative(createdAt)
        if when.isEmpty { return sourceLabel }
        return "\(when) · \(sourceLabel)"
    }
}

struct RecalledMemoryItem: Identifiable {
    let id: String
    let kind: String
    let text: String
    let source: String
    let createdAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let text = json["text"] as? String else { return nil }
        self.id = id
        self.kind = json["kind"] as? String ?? "fact"
        self.text = text
        self.source = json["source"] as? String ?? ""
        self.createdAt = json["createdAt"] as? String ?? ""
    }

    var kindLabel: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }
}

struct MemoryRecallItem: Identifiable {
    let id: String
    let sessionId: String
    let title: String
    let at: String
    let profileCount: Int
    let relevantCount: Int
    let totalCount: Int
    let omittedCount: Int
    let memories: [RecalledMemoryItem]

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let sessionId = json["sessionId"] as? String else { return nil }
        let parsedMemories = (json["memories"] as? [[String: Any]] ?? []).compactMap { RecalledMemoryItem(json: $0) }
        self.id = id
        self.sessionId = sessionId
        self.title = json["title"] as? String ?? "Conversation"
        self.at = json["at"] as? String ?? ""
        self.profileCount = json["profileCount"] as? Int ?? 0
        self.relevantCount = json["relevantCount"] as? Int ?? 0
        self.totalCount = json["totalCount"] as? Int ?? parsedMemories.count
        self.omittedCount = json["omittedCount"] as? Int ?? 0
        self.memories = parsedMemories
    }

    var countLabel: String {
        let noun = totalCount == 1 ? "memory" : "memories"
        return omittedCount > 0 ? "\(totalCount) \(noun) used, \(omittedCount) not shown" : "\(totalCount) \(noun) used"
    }
}

struct MemoryRecallSummaryItemSet {
    let turnCount: Int
    let memoryUseCount: Int
    let uniqueMemoryCount: Int
    let topMemories: [MemoryRecallSummaryItem]
    let topSources: [MemoryRecallSourceSummaryItem]

    init(json: [String: Any] = [:]) {
        self.turnCount = json["turnCount"] as? Int ?? 0
        self.memoryUseCount = json["memoryUseCount"] as? Int ?? 0
        self.uniqueMemoryCount = json["uniqueMemoryCount"] as? Int ?? 0
        self.topMemories = (json["topMemories"] as? [[String: Any]] ?? []).compactMap { MemoryRecallSummaryItem(json: $0) }
        self.topSources = (json["topSources"] as? [[String: Any]] ?? []).compactMap { MemoryRecallSourceSummaryItem(json: $0) }
    }

    var hasData: Bool { turnCount > 0 || !topMemories.isEmpty || !topSources.isEmpty }
}

struct MemoryRecallSummaryItem: Identifiable {
    let id: String
    let kind: String
    let text: String
    let source: String
    let createdAt: String
    let useCount: Int
    let sessionCount: Int
    let lastUsedAt: String

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let text = json["text"] as? String else { return nil }
        self.id = id
        self.kind = json["kind"] as? String ?? "fact"
        self.text = text
        self.source = json["source"] as? String ?? ""
        self.createdAt = json["createdAt"] as? String ?? ""
        self.useCount = json["useCount"] as? Int ?? 0
        self.sessionCount = json["sessionCount"] as? Int ?? 0
        self.lastUsedAt = json["lastUsedAt"] as? String ?? ""
    }

    var kindLabel: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }
}

struct MemoryRecallSourceSummaryItem: Identifiable {
    let source: String
    let useCount: Int
    let memoryCount: Int
    let lastUsedAt: String
    var id: String { source }

    init?(json: [String: Any]) {
        guard let source = json["source"] as? String else { return nil }
        self.source = source
        self.useCount = json["useCount"] as? Int ?? 0
        self.memoryCount = json["memoryCount"] as? Int ?? 0
        self.lastUsedAt = json["lastUsedAt"] as? String ?? ""
    }
}

struct MemoryActivityItem: Identifiable {
    let id: String
    let sessionId: String
    let title: String
    let at: String
    let action: String
    let memoryId: String?
    let memoryKind: String
    let text: String?
    let scannedTurns: Int
    let capturedCount: Int
    let suggestedCount: Int
    let skippedKindCount: Int
    let extractionErrorCount: Int
    let skippedReason: String?
    let profileCount: Int
    let relevantCount: Int
    let totalCount: Int
    let omittedCount: Int

    init?(json: [String: Any]) {
        guard let id = json["id"] as? String, let sessionId = json["sessionId"] as? String else { return nil }
        self.id = id
        self.sessionId = sessionId
        self.title = json["title"] as? String ?? "Conversation"
        self.at = json["at"] as? String ?? ""
        self.action = json["action"] as? String ?? "scanned"
        self.memoryId = json["memoryId"] as? String
        self.memoryKind = json["memoryKind"] as? String ?? "fact"
        self.text = json["text"] as? String
        self.scannedTurns = json["scannedTurns"] as? Int ?? 0
        self.capturedCount = json["capturedCount"] as? Int ?? 0
        self.suggestedCount = json["suggestedCount"] as? Int ?? 0
        self.skippedKindCount = json["skippedKindCount"] as? Int ?? 0
        self.extractionErrorCount = json["extractionErrorCount"] as? Int ?? 0
        self.skippedReason = json["skippedReason"] as? String
        self.profileCount = json["profileCount"] as? Int ?? 0
        self.relevantCount = json["relevantCount"] as? Int ?? 0
        self.totalCount = json["totalCount"] as? Int ?? 0
        self.omittedCount = json["omittedCount"] as? Int ?? 0
    }

    var actionLabel: String {
        switch action {
        case "saved": return "Saved"
        case "suggested": return "For review"
        case "recalled": return "Used"
        default: return "Scanned"
        }
    }

    var symbol: String {
        switch action {
        case "saved": return "bookmark.fill"
        case "suggested": return "checklist"
        case "recalled": return "arrow.triangle.2.circlepath"
        default: return "magnifyingglass"
        }
    }

    var detailLabel: String {
        switch action {
        case "saved":
            return kindLabel(memoryKind)
        case "suggested":
            return "\(kindLabel(memoryKind)) waiting for review"
        case "recalled":
            let noun = totalCount == 1 ? "memory" : "memories"
            return omittedCount > 0 ? "\(totalCount) \(noun) used, \(omittedCount) hidden" : "\(totalCount) \(noun) used"
        default:
            var parts = ["\(scannedTurns) turns"]
            if capturedCount > 0 { parts.append("\(capturedCount) saved") }
            if suggestedCount > 0 { parts.append("\(suggestedCount) for review") }
            if skippedKindCount > 0 { parts.append("\(skippedKindCount) skipped") }
            if extractionErrorCount > 0 { parts.append("\(extractionErrorCount) extractor errors") }
            if let skippedReason, !skippedReason.isEmpty { parts.append(skippedReasonLabel(skippedReason)) }
            return parts.joined(separator: " · ")
        }
    }

    private func kindLabel(_ kind: String) -> String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }

    private func skippedReasonLabel(_ reason: String) -> String {
        switch reason {
        case "learning_paused": return "learning paused"
        case "capture_kinds_empty": return "no capture types enabled"
        default: return reason.replacingOccurrences(of: "_", with: " ")
        }
    }
}

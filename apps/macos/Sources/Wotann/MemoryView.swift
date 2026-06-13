import SwiftUI

private enum MemoryKindFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case profile = "About you"
    case preference = "Preferences"
    case fact = "Facts"
    case episode = "Moments"

    var id: String { rawValue }
    var param: String? { self == .all ? nil : String(describing: self) }
}

private enum MemorySourceFilter: String, CaseIterable, Identifiable {
    case all = "Any source"
    case conversation = "Conversations"
    case manual = "Manual"
    case agent = "Agent"
    case scheduled = "Scheduled"
    case source = "Other"

    var id: String { rawValue }
    var param: String? { self == .all ? nil : String(describing: self) }
}

private enum MemoryEditorMode: Identifiable {
    case create
    case edit(Memory)

    var id: String {
        switch self {
        case .create: return "create"
        case .edit(let memory): return memory.id
        }
    }

    var title: String {
        switch self {
        case .create: return "Add Memory"
        case .edit: return "Correct Memory"
        }
    }
}

// What Wotann remembers about you - the continuity that makes it yours, made legible. Browse it,
// search it, and forget anything. Read from the daemon's durable memory (memory.list / memory.forget);
// honest when there is nothing yet, rather than invented.
struct MemoryView: View {
    @Bindable var app: AppModel
    @State private var query = ""
    @State private var kindFilter: MemoryKindFilter = .all
    @State private var sourceFilter: MemorySourceFilter = .all
    @State private var forgetCandidate: Memory?
    @State private var forgetSourceCandidate: Memory?
    @State private var editorMode: MemoryEditorMode?
    @State private var editText = ""
    @State private var editKind = "fact"

    private var searchQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var filtersActive: Bool {
        kindFilter != .all || sourceFilter != .all
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                overviewSection
                if let status = app.memoryScanStatus {
                    scanStatusPill(status)
                }
                if !app.memoryRecall.isEmpty {
                    recentRecallSection
                }
                if !app.memoryActivity.isEmpty {
                    learningActivitySection
                }
                if !app.memorySuggestions.isEmpty {
                    suggestedSection
                }
                if !app.memories.isEmpty || !searchQuery.isEmpty || filtersActive {
                    searchField
                    filterControls
                }
                if app.memories.isEmpty && searchQuery.isEmpty && !filtersActive {
                    ComingSoon(
                        title: "Nothing yet",
                        note: "Wotann hasn't learned anything about you yet. As you talk, it remembers what matters - and you can prune it here anytime."
                    )
                } else if app.memories.isEmpty {
                    ComingSoon(title: "No matches", note: "No memory contains \u{201C}\(query)\u{201D}.")
                } else {
                    VStack(spacing: 10) {
                        ForEach(app.memories) { memory in
                            MemoryRow(
                                memory: memory,
                                onOpenSource: memory.sourceSessionId.map { id in { app.openSession(id: id) } },
                                onScanSource: memory.sourceSessionId.map { id in { scanSource(id) } },
                                sourceScanning: memory.sourceSessionId == app.memoryScanningSessionId,
                                onEdit: { beginEdit(memory) },
                                onForget: { forgetCandidate = memory },
                                onForgetSource: memory.source.isEmpty ? nil : { forgetSourceCandidate = memory }
                            )
                        }
                    }
                }
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .onAppear {
            refresh()
            app.refreshMemoryRecall()
            app.refreshMemoryActivity()
        }
        .onChange(of: query) { _, _ in refresh() }
        .onChange(of: kindFilter) { _, _ in refresh() }
        .onChange(of: sourceFilter) { _, _ in refresh() }
        .sheet(item: $editorMode) { mode in
            MemoryEditSheet(title: mode.title, text: $editText, kind: $editKind) {
                switch mode {
                case .create:
                    app.createMemory(kind: editKind, text: editText, query: query, kindFilter: kindFilter.param, sourceKind: sourceFilter.param)
                case .edit(let memory):
                    app.updateMemory(
                        memory.id,
                        kind: editKind,
                        text: editText,
                        query: query,
                        kindFilter: kindFilter.param,
                        sourceKind: sourceFilter.param
                    )
                }
                editorMode = nil
            }
        }
        .confirmationDialog("Forget this memory?", isPresented: forgetDialogOpen, titleVisibility: .visible) {
            if let memory = forgetCandidate {
                Button("Forget memory", role: .destructive) {
                    app.forgetMemory(memory.id, query: query, kind: kindFilter.param, sourceKind: sourceFilter.param)
                    forgetCandidate = nil
                }
            }
            Button("Cancel", role: .cancel) { forgetCandidate = nil }
        } message: {
            if let memory = forgetCandidate {
                Text(memory.text)
            }
        }
        .confirmationDialog("Forget this source?", isPresented: forgetSourceDialogOpen, titleVisibility: .visible) {
            if let memory = forgetSourceCandidate {
                Button("Forget source", role: .destructive) {
                    app.forgetMemorySource(memory.source, query: query, kind: kindFilter.param, sourceKind: sourceFilter.param)
                    forgetSourceCandidate = nil
                }
            }
            Button("Cancel", role: .cancel) { forgetSourceCandidate = nil }
        } message: {
            if let memory = forgetSourceCandidate {
                Text("Remove every memory learned from \(memory.sourceLabel).")
            }
        }
    }

    private var forgetDialogOpen: Binding<Bool> {
        Binding(get: { forgetCandidate != nil }, set: { if !$0 { forgetCandidate = nil } })
    }

    private var forgetSourceDialogOpen: Binding<Bool> {
        Binding(get: { forgetSourceCandidate != nil }, set: { if !$0 { forgetSourceCandidate = nil } })
    }

    private func refresh() {
        app.refreshMemories(query: query, kind: kindFilter.param, sourceKind: sourceFilter.param)
    }

    private func beginEdit(_ memory: Memory) {
        editText = memory.text
        editKind = memory.kind
        editorMode = .edit(memory)
    }

    private func beginCreate() {
        editText = ""
        editKind = "fact"
        editorMode = .create
    }

    private func scanSource(_ sessionId: String) {
        app.scanMemorySource(sessionId, query: query, kind: kindFilter.param, sourceKind: sourceFilter.param)
    }

    private func scanRecent() {
        app.scanRecentMemories(query: query, kind: kindFilter.param, sourceKind: sourceFilter.param)
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                Text("Memory")
                    .font(Theme.display(29, .bold)).tracking(-0.4)
                    .foregroundStyle(Theme.ink)
                Text("What Wotann remembers about you. It learns as you talk; forget anything anytime.")
                    .font(.system(size: 15)).foregroundStyle(Theme.ink2)
            }
            Spacer()
            Button(action: scanRecent) {
                Image(systemName: app.memoryScanningRecent ? "hourglass" : "arrow.clockwise")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                    .frame(width: 30, height: 30)
                    .background(Theme.surface, in: Circle())
                    .overlay(Circle().strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .disabled(app.memoryScanningRecent || app.memoryScanningSessionId != nil)
            .help("Scan recent chats")
            Button(action: beginCreate) {
                Image(systemName: "plus")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                    .frame(width: 30, height: 30)
                    .background(Theme.surface, in: Circle())
                    .overlay(Circle().strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .help("Add memory")
        }
    }

    private var overviewSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                MemoryOverviewCard(
                    symbol: "bookmark",
                    title: "Stored",
                    value: "\(app.memoryOverview.total)",
                    tint: Theme.accent
                )
                MemoryOverviewCard(
                    symbol: "checklist",
                    title: "Review",
                    value: "\(app.memoryOverview.pendingReview)",
                    tint: app.memoryOverview.pendingReview > 0 ? Color(hex: 0xA46A2A) : Theme.ink3
                )
                MemoryOverviewCard(
                    symbol: "point.3.connected.trianglepath.dotted",
                    title: "Sources",
                    value: "\(app.memoryOverview.sourceCount)",
                    tint: Color(hex: 0x3F6F8F)
                )
            }
            overviewChips(app.memoryOverview.byKind.filter { $0.count > 0 })
            overviewChips(app.memoryOverview.bySourceKind.filter { $0.count > 0 })
        }
    }

    @ViewBuilder
    private func overviewChips(_ counts: [MemoryOverviewCount]) -> some View {
        if !counts.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(counts) { item in
                        Text("\(item.label) \(item.count)")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Theme.ink2)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(Theme.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
                    }
                }
            }
        }
    }

    private var suggestedSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionLabel("Suggested")
                Spacer()
                Button("Approve all") {
                    app.approveAllMemorySuggestions(query: query, kind: kindFilter.param, sourceKind: sourceFilter.param)
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.accent)
                .buttonStyle(.plain)
                .disabled(app.memoryReviewingSuggestions)
                Button("Dismiss all") {
                    app.dismissAllMemorySuggestions()
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.ink3)
                .buttonStyle(.plain)
                .disabled(app.memoryReviewingSuggestions)
                Text("\(app.memorySuggestions.count)")
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
            }
            VStack(spacing: 10) {
                ForEach(app.memorySuggestions) { suggestion in
                    SuggestedMemoryRow(
                        memory: suggestion,
                        onOpenSource: suggestion.sourceSessionId.map { id in { app.openSession(id: id) } },
                        onScanSource: suggestion.sourceSessionId.map { id in { scanSource(id) } },
                        sourceScanning: suggestion.sourceSessionId == app.memoryScanningSessionId,
                        onApprove: {
                            app.approveMemorySuggestion(
                                suggestion.id,
                                query: query,
                                kind: kindFilter.param,
                                sourceKind: sourceFilter.param
                            )
                        },
                        onDismiss: { app.dismissMemorySuggestion(suggestion.id) }
                    )
                }
            }
        }
    }

    private var recentRecallSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionLabel("Used recently")
                Spacer()
                Text("\(app.memoryRecall.count)")
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
            }
            VStack(spacing: 10) {
                if app.memoryRecallSummary.hasData {
                    MemoryRecallSummaryCard(summary: app.memoryRecallSummary)
                }
                ForEach(app.memoryRecall.prefix(5)) { recall in
                    MemoryRecallRow(
                        recall: recall,
                        sourceScanning: app.memoryScanningSessionId == recall.sessionId,
                        openSession: { app.openSession(id: recall.sessionId) },
                        scanSource: { scanSource(recall.sessionId) }
                    )
                }
            }
        }
    }

    private var learningActivitySection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionLabel("Learning log")
                Spacer()
                Text("\(app.memoryActivity.count)")
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
            }
            VStack(spacing: 10) {
                ForEach(app.memoryActivity.prefix(8)) { item in
                    MemoryActivityRow(
                        item: item,
                        sourceScanning: app.memoryScanningSessionId == item.sessionId,
                        openSession: { app.openSession(id: item.sessionId) },
                        scanSource: { scanSource(item.sessionId) }
                    )
                }
            }
        }
    }

    private func scanStatusPill(_ text: String) -> some View {
        HStack(spacing: 9) {
            Image(systemName: app.memoryScanningSessionId == nil && !app.memoryScanningRecent ? "bookmark" : "hourglass")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.accent)
            Text(text)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.ink2)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Theme.ink3)
            TextField("Search memories", text: $query).textFieldStyle(.plain).font(.system(size: 14))
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private var filterControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            filterRow(MemoryKindFilter.allCases, selection: $kindFilter)
            filterRow(MemorySourceFilter.allCases, selection: $sourceFilter)
        }
    }

    private func filterRow<T: Identifiable & RawRepresentable & Equatable>(_ values: [T], selection: Binding<T>) -> some View where T.RawValue == String {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                ForEach(values) { value in
                    Button { selection.wrappedValue = value } label: {
                        Text(value.rawValue)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(selection.wrappedValue == value ? .white : Theme.ink2)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(selection.wrappedValue == value ? Theme.accent : Theme.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

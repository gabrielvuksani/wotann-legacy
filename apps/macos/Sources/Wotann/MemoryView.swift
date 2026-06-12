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
                    .font(.system(size: 29, weight: .bold)).tracking(-0.4)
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

private struct MemoryOverviewCard: View {
    let symbol: String
    let title: String
    let value: String
    let tint: Color

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 25, height: 25)
                .background(tint.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 1) {
                Text(value)
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.ink)
                Text(title.uppercased())
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct MemoryRecallSummaryCard: View {
    let summary: MemoryRecallSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionLabel("Top influence")
                Spacer()
                Text("\(summary.memoryUseCount) uses")
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
            }
            HStack(spacing: 7) {
                metric("Turns", summary.turnCount)
                metric("Details", summary.uniqueMemoryCount)
                if let source = summary.topSources.first {
                    metric("Top source", source.useCount)
                }
            }
            ForEach(summary.topMemories.prefix(3)) { memory in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        KindChip(kind: memory.kind)
                        Text("\(memory.useCount)x")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Theme.ink3)
                        Text("last \(shortRelative(memory.lastUsedAt))")
                            .font(.caption)
                            .foregroundStyle(Theme.ink3)
                    }
                    Text(memory.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func metric(_ label: String, _ value: Int) -> some View {
        Text("\(label) \(value)")
            .font(.caption.weight(.semibold))
            .foregroundStyle(Theme.ink2)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Theme.paper, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct MemoryRecallRow: View {
    let recall: MemoryRecall
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "bookmark")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.accent)
                .frame(width: 25, height: 25)
                .background(Theme.accent.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(recall.title.isEmpty ? "Conversation" : recall.title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(shortRelative(recall.at))
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
                Text(recall.countLabel)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                ForEach(recall.memories.prefix(2)) { memory in
                    HStack(alignment: .top, spacing: 7) {
                        KindChip(kind: memory.kind)
                        Text(memory.text)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Spacer(minLength: 8)
            Button(action: scanSource) {
                Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .disabled(sourceScanning)
            .opacity(hover || sourceScanning ? 1 : 0.8)
            .help("Scan source for memories")
            Button(action: openSession) {
                Image(systemName: "arrow.up.right.square")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .opacity(hover ? 1 : 0.8)
            .help("Open conversation")
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }
}

private struct MemoryActivityRow: View {
    let item: MemoryActivity
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: item.symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 25, height: 25)
                .background(tint.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 7) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.actionLabel)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.ink)
                    Text(item.title.isEmpty ? "Conversation" : item.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(shortRelative(item.at))
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
                if let text = item.text, !text.isEmpty {
                    Text(text)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
                Text(item.detailLabel)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Button(action: scanSource) {
                Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .disabled(sourceScanning)
            .opacity(hover || sourceScanning ? 1 : 0.8)
            .help("Scan source for memories")
            Button(action: openSession) {
                Image(systemName: "arrow.up.right.square")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .opacity(hover ? 1 : 0.8)
            .help("Open conversation")
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }

    private var tint: Color {
        switch item.action {
        case "saved": return Theme.accent
        case "suggested": return Color(hex: 0xA46A2A)
        case "recalled": return Color(hex: 0x3F6F8F)
        default: return Theme.ink2
        }
    }
}

private struct MemoryRow: View {
    let memory: Memory
    let onOpenSource: (() -> Void)?
    let onScanSource: (() -> Void)?
    let sourceScanning: Bool
    let onEdit: () -> Void
    let onForget: () -> Void
    let onForgetSource: (() -> Void)?
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                Text(memory.text)
                    .font(.system(size: 14)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                HStack(spacing: 8) {
                    KindChip(kind: memory.kind)
                    Text("\(shortRelative(memory.createdAt)) · \(memory.sourceLabel)")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 8)
            HStack(spacing: 8) {
                if let onOpenSource {
                    Button(action: onOpenSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Open source conversation")
                }
                if let onScanSource {
                    Button(action: onScanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                    .opacity(hover || sourceScanning ? 1 : 0)
                    .help("Scan source for memories")
                }
                if let onForgetSource {
                    Button(action: onForgetSource) {
                        Image(systemName: "rectangle.stack")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Forget everything from this source")
                }
                Button(action: onEdit) {
                    Image(systemName: "pencil").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Correct memory")
                Button(action: onForget) {
                    Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Forget this")
            }
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }
}

private struct SuggestedMemoryRow: View {
    let memory: Memory
    let onOpenSource: (() -> Void)?
    let onScanSource: (() -> Void)?
    let sourceScanning: Bool
    let onApprove: () -> Void
    let onDismiss: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                Text(memory.text)
                    .font(.system(size: 14)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                HStack(spacing: 8) {
                    KindChip(kind: memory.kind)
                    Text("\(shortRelative(memory.createdAt)) · \(memory.sourceLabel)")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 8)
            HStack(spacing: 9) {
                if let onOpenSource {
                    Button(action: onOpenSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .help("Open source conversation")
                }
                if let onScanSource {
                    Button(action: onScanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                    .help("Scan source for memories")
                }
                Button(action: onApprove) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.accent)
                }
                .buttonStyle(.plain)
                .help("Save memory")
                Button(action: onDismiss) {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .help("Dismiss")
            }
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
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
    let onSave: () -> Void

    private var canSave: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title)
                .font(.system(size: 21, weight: .bold))
                .foregroundStyle(Theme.ink)
            Picker("Type", selection: $kind) {
                ForEach(editableMemoryKinds) { option in
                    Text(option.label).tag(option.value)
                }
            }
            .pickerStyle(.segmented)
            TextEditor(text: $text)
                .font(.system(size: 14))
                .foregroundStyle(Theme.ink)
                .frame(minHeight: 110)
                .padding(8)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hair, lineWidth: 0.5))
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink2)
                Button("Save") {
                    onSave()
                    dismiss()
                }
                .disabled(!canSave)
                .buttonStyle(.borderedProminent)
                .tint(Theme.accent)
            }
        }
        .padding(20)
        .frame(width: 480)
        .background(Theme.paper)
    }
}

// A small tag for the kind of memory, in plain language. Profile/preference wear the clay accent (the
// stable "about you" block); facts are blue; a moment (episode) is quiet ink.
private struct KindChip: View {
    let kind: String

    var body: some View {
        Text(label.uppercased())
            .font(.system(size: 9.5, weight: .semibold)).tracking(0.4)
            .foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(color.opacity(0.12), in: Capsule())
    }

    private var label: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }

    private var color: Color {
        switch kind {
        case "profile", "preference": return Theme.accent
        case "episode": return Theme.ink2
        default: return Color(hex: 0x3F6F8F)
        }
    }
}

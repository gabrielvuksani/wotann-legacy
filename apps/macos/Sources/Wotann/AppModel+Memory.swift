import Foundation

extension AppModel {
    // Load what the agent remembers about you, for the Memory tab.
    func refreshMemories(query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        connectIfNeeded()
        guard let client else { return }
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        Task { [weak self] in
            guard let self else { return }
            let list = trimmed.isEmpty
                ? ((try? await client.listMemories(kind: kind, sourceKind: sourceKind)) ?? [])
                : ((try? await client.searchMemories(query: trimmed, kind: kind, sourceKind: sourceKind)) ?? [])
            self.memories = list
        }
        refreshMemorySuggestions()
    }

    func refreshMemorySuggestions() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memorySuggestions = (try? await client.listMemorySuggestions()) ?? []
            self.memoryOverview = (try? await client.memoryOverview()) ?? MemoryOverview()
        }
    }

    func refreshMemoryOverview() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memoryOverview = (try? await client.memoryOverview()) ?? MemoryOverview()
        }
    }

    func refreshMemoryRecall() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memoryRecall = (try? await client.recentMemoryRecall()) ?? []
            self.memoryRecallSummary = (try? await client.memoryRecallSummary()) ?? MemoryRecallSummary()
        }
    }

    func refreshMemoryActivity() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.memoryActivity = (try? await client.memoryActivity()) ?? []
        }
    }

    func scanMemorySource(_ sessionId: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        let cleanSessionId = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSessionId.isEmpty, memoryScanningSessionId != cleanSessionId, !memoryScanningRecent else { return }
        connectIfNeeded()
        guard let client else { return }
        memoryScanningSessionId = cleanSessionId
        memoryScanStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryScanningSessionId = nil }
            guard let result = try? await client.scanSessionMemories(sessionId: cleanSessionId) else {
                self.memoryScanStatus = "Memory scan failed"
                return
            }
            self.memoryScanStatus = result.label
            self.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
            self.refreshMemorySuggestions()
            self.refreshMemoryRecall()
            self.refreshMemoryActivity()
        }
    }

    func scanRecentMemories(query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        guard !memoryScanningRecent, memoryScanningSessionId == nil else { return }
        connectIfNeeded()
        guard let client else { return }
        memoryScanningRecent = true
        memoryScanStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryScanningRecent = false }
            guard let result = try? await client.scanRecentMemories() else {
                self.memoryScanStatus = "Memory scan failed"
                return
            }
            self.memoryScanStatus = result.label
            self.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
            self.refreshMemorySuggestions()
            self.refreshMemoryRecall()
            self.refreshMemoryActivity()
        }
    }

    func approveMemorySuggestion(_ id: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.approveMemorySuggestion(id: id)
            self?.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
        }
    }

    func dismissMemorySuggestion(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.dismissMemorySuggestion(id: id)
            self?.refreshMemorySuggestions()
        }
    }

    func approveAllMemorySuggestions(query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        let ids = memorySuggestions.map(\.id)
        guard !ids.isEmpty, !memoryReviewingSuggestions, let client else { return }
        memoryReviewingSuggestions = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryReviewingSuggestions = false }
            for id in ids {
                _ = try? await client.approveMemorySuggestion(id: id)
            }
            self.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
            self.refreshMemoryActivity()
        }
    }

    func dismissAllMemorySuggestions() {
        let ids = memorySuggestions.map(\.id)
        guard !ids.isEmpty, !memoryReviewingSuggestions, let client else { return }
        memoryReviewingSuggestions = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryReviewingSuggestions = false }
            for id in ids {
                _ = try? await client.dismissMemorySuggestion(id: id)
            }
            self.refreshMemorySuggestions()
            self.refreshMemoryActivity()
        }
    }

    // Add a manual memory, then reload the current review/search view.
    func createMemory(kind: String, text: String, query: String = "", kindFilter: String? = nil, sourceKind: String? = nil) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let client else { return }
        Task { [weak self] in
            _ = try? await client.createMemory(kind: kind, text: trimmed)
            self?.refreshMemories(query: query, kind: kindFilter, sourceKind: sourceKind)
        }
    }

    // Forget one memory, then refresh the list.
    func forgetMemory(_ id: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.forgetMemory(id: id)
            self?.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
        }
    }

    // Correct one memory, then reload the current review/search view so filters remain honest.
    func updateMemory(_ id: String, kind: String, text: String, query: String = "", kindFilter: String? = nil, sourceKind: String? = nil) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let client else { return }
        Task { [weak self] in
            _ = try? await client.updateMemory(id: id, kind: kind, text: trimmed)
            self?.refreshMemories(query: query, kind: kindFilter, sourceKind: sourceKind)
        }
    }

    // Forget every memory learned from one source conversation/run, then refresh the current list.
    func forgetMemorySource(_ source: String, query: String = "", kind: String? = nil, sourceKind: String? = nil) {
        let cleanSource = source.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanSource.isEmpty, let client else { return }
        Task { [weak self] in
            _ = try? await client.forgetMemorySource(cleanSource)
            self?.refreshMemories(query: query, kind: kind, sourceKind: sourceKind)
        }
    }
}

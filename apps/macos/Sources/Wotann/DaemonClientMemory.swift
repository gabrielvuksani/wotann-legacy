import Foundation

extension DaemonClient {
    // What the agent remembers about you, most recent first, for the Memory tab.
    func listMemories(limit: Int = 300, kind: String? = nil, sourceKind: String? = nil) async throws -> [Memory] {
        var params: [String: Any] = ["limit": limit]
        if let kind { params["kind"] = kind }
        if let sourceKind { params["sourceKind"] = sourceKind }
        let r = try await rpc("memory.list", params)
        let raw = r["memories"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    // Full-text memory search with the same provenance fields as memory.list.
    func searchMemories(query: String, limit: Int = 100, kind: String? = nil, sourceKind: String? = nil) async throws -> [Memory] {
        var params: [String: Any] = ["query": query, "limit": limit]
        if let kind { params["kind"] = kind }
        if let sourceKind { params["sourceKind"] = sourceKind }
        let r = try await rpc("memory.search", params)
        let raw = r["memories"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    // Memory candidates waiting for user approval when learning is set to Review.
    func listMemorySuggestions(limit: Int = 100) async throws -> [Memory] {
        let r = try await rpc("memory.suggestions", ["limit": limit])
        let raw = r["suggestions"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    func memoryOverview() async throws -> MemoryOverview {
        MemoryOverview(json: try await rpc("memory.overview", [:]))
    }

    func recentMemoryRecall(limit: Int = 40) async throws -> [MemoryRecall] {
        let r = try await rpc("memory.recentRecall", ["limit": limit])
        let raw = r["recall"] as? [[String: Any]] ?? []
        return raw.compactMap { MemoryRecall(json: $0) }
    }

    func memoryRecallSummary(limit: Int = 200) async throws -> MemoryRecallSummary {
        MemoryRecallSummary(json: try await rpc("memory.recallSummary", ["limit": limit]))
    }

    func memoryActivity(limit: Int = 60) async throws -> [MemoryActivity] {
        let r = try await rpc("memory.activity", ["limit": limit])
        let raw = r["activity"] as? [[String: Any]] ?? []
        return raw.compactMap { MemoryActivity(json: $0) }
    }

    func scanSessionMemories(sessionId: String) async throws -> MemoryScanResult {
        MemoryScanResult(json: try await rpc("memory.scanSession", ["sessionId": sessionId]))
    }

    func scanRecentMemories(limit: Int = 8) async throws -> MemoryScanResult {
        MemoryScanResult(json: try await rpc("memory.scanRecent", ["limit": limit]))
    }

    func approveMemorySuggestion(id: String) async throws -> Memory? {
        let r = try await rpc("memory.approveSuggestion", ["id": id])
        guard (r["approved"] as? Bool) == true, let raw = r["memory"] as? [String: Any] else { return nil }
        return Memory(json: raw)
    }

    @discardableResult
    func dismissMemorySuggestion(id: String) async throws -> Bool {
        let r = try await rpc("memory.dismissSuggestion", ["id": id])
        return r["dismissed"] as? Bool ?? false
    }

    // Add an explicit manual memory. The daemon fixes provenance to "user".
    func createMemory(kind: String, text: String) async throws -> Memory? {
        let r = try await rpc("memory.create", ["kind": kind, "text": text])
        guard (r["created"] as? Bool) == true, let raw = r["memory"] as? [String: Any] else { return nil }
        return Memory(json: raw)
    }

    // Correct one memory's text/type from the review surface. Provenance stays on the daemon.
    func updateMemory(id: String, kind: String, text: String) async throws -> Memory? {
        let r = try await rpc("memory.update", ["id": id, "kind": kind, "text": text])
        guard (r["updated"] as? Bool) == true, let raw = r["memory"] as? [String: Any] else { return nil }
        return Memory(json: raw)
    }

    // Forget one memory by id. Returns whether it existed.
    @discardableResult
    func forgetMemory(id: String) async throws -> Bool {
        let r = try await rpc("memory.forget", ["id": id])
        return r["forgotten"] as? Bool ?? false
    }

    // Forget every memory with one provenance source. Returns how many records were removed.
    @discardableResult
    func forgetMemorySource(_ source: String) async throws -> Int {
        let r = try await rpc("memory.forgetSource", ["source": source])
        return r["forgotten"] as? Int ?? 0
    }
}

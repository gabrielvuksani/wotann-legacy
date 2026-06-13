import Foundation

extension DaemonClient {
    // Create or edit an artifact, returning it with its id. Pass a nil id to create (the Canvas does
    // this when you open a draft), or a known id to save an edit (which records a version). projectId
    // groups the artifact under a project when the conversation is in one.
    @discardableResult
    func upsertArtifact(id: String?, title: String, content: String, sessionId: String, projectId: String?) async throws -> Artifact? {
        var params: [String: Any] = ["title": title, "content": content, "sessionId": sessionId]
        if let id { params["id"] = id }
        if let projectId { params["projectId"] = projectId }
        let r = try await rpc("artifacts.upsert", params)
        guard let a = r["artifact"] as? [String: Any] else { return nil }
        return Artifact(json: a)
    }

    // Fetch one artifact in full, to open it in the Canvas.
    func getArtifact(id: String) async throws -> Artifact? {
        let r = try await rpc("artifacts.get", ["id": id])
        guard let a = r["artifact"] as? [String: Any] else { return nil }
        return Artifact(json: a)
    }

    // The artifacts library, newest first, for the artifacts page.
    func listArtifacts() async throws -> [ArtifactSummary] {
        let r = try await rpc("artifacts.list", [:])
        let raw = r["artifacts"] as? [[String: Any]] ?? []
        return raw.compactMap { ArtifactSummary(json: $0) }
    }

    // Forget an artifact. Returns whether it existed.
    @discardableResult
    func deleteArtifact(id: String) async throws -> Bool {
        let r = try await rpc("artifacts.delete", ["id": id])
        return r["deleted"] as? Bool ?? false
    }

    // Saved repeatable workflows from prior conversations. Running one starts a normal conversation
    // turn, so the same consent gates and access rules apply to any real-world action.
    func listRecipes() async throws -> [RecipeSummary] {
        let r = try await rpc("recipes.list", [:])
        let raw = r["recipes"] as? [[String: Any]] ?? []
        return raw.compactMap { RecipeSummary(json: $0) }
    }

    @discardableResult
    func createRecipe(sessionId: String, name: String?) async throws -> RecipeSummary? {
        var params: [String: Any] = ["sessionId": sessionId]
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            params["name"] = name
        }
        let r = try await rpc("recipes.create", params)
        guard let recipe = r["recipe"] as? [String: Any] else { return nil }
        return RecipeSummary(json: recipe)
    }

    func runRecipe(id: String) async throws -> String? {
        let r = try await rpc("recipes.run", ["id": id])
        return r["sessionId"] as? String
    }

    func exportRecipe(id: String) async throws -> String? {
        let r = try await rpc("recipes.export", ["id": id])
        return r["shareText"] as? String
    }

    @discardableResult
    func scheduleRecipe(id: String, cadence: String = "daily", mode: String = "prepare", triggerKind: String? = nil, triggerPath: String? = nil) async throws -> AutonomyGoal? {
        var params: [String: Any] = ["id": id, "cadence": cadence, "mode": mode]
        if let triggerKind {
            params["trigger"] = goalTriggerPayload(kind: triggerKind, path: triggerPath)
        }
        let r = try await rpc("recipes.schedule", params)
        guard let goal = r["goal"] as? [String: Any] else { return nil }
        return AutonomyGoal(json: goal)
    }

    @discardableResult
    func preapproveRecipe(id: String, enabled: Bool) async throws -> RecipeSummary? {
        let r = try await rpc("recipes.preapprove", ["id": id, "enabled": enabled])
        guard let recipe = r["recipe"] as? [String: Any] else { return nil }
        return RecipeSummary(json: recipe)
    }

    @discardableResult
    func activateRecipe(id: String) async throws -> RecipeSummary? {
        let r = try await rpc("recipes.activate", ["id": id])
        guard let recipe = r["recipe"] as? [String: Any] else { return nil }
        return RecipeSummary(json: recipe)
    }

    @discardableResult
    func deleteRecipe(id: String) async throws -> Bool {
        let r = try await rpc("recipes.delete", ["id": id])
        return r["deleted"] as? Bool ?? false
    }
}

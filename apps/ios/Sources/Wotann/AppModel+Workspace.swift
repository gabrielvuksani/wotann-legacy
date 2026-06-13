import Foundation

extension AppModel {
    // Create a new project (context) from the + menu, then refresh and scope the home to it. The phone can
    // now make a context, not only the Mac. Color is optional; the daemon assigns a palette tone if absent.
    func createProject(name: String, colorHex: String?) async {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        var params: [String: Any] = ["name": trimmed]
        if let colorHex { params["color"] = colorHex }
        guard let result = try? await link.rpc("projects.create", params),
              let json = result["project"] as? [String: Any],
              let project = Project(json: json) else { return }
        await refresh()
        selectedProjectId = project.id
    }

    func assignSession(_ sessionId: String, to projectId: String?) async {
        _ = try? await link.rpc("session.assign", ["sessionId": sessionId, "projectId": projectId ?? NSNull()])
        await refresh()
    }

    func cancelSession(_ sessionId: String) async {
        _ = try? await link.rpc("chat.cancel", ["sessionId": sessionId])
        await refresh()
    }

    func loadArtifacts() async {
        var params: [String: Any] = [:]
        if let projectId = selectedProjectId { params["projectId"] = projectId }
        do {
            let result = try await link.rpc("artifacts.list", params)
            artifacts = (result["artifacts"] as? [[String: Any]] ?? []).compactMap { ArtifactSummary(json: $0) }
            artifactsLoadFailed = false
        } catch {
            artifactsLoadFailed = true
        }
    }

    func deleteArtifact(_ id: String) async {
        do {
            _ = try await link.rpc("artifacts.delete", ["id": id])
            artifacts.removeAll { $0.id == id }
            artifactsLoadFailed = false
        } catch {
            artifactsLoadFailed = true
        }
    }

    func loadRecipes() async {
        do {
            let result = try await link.rpc("recipes.list")
            recipes = (result["recipes"] as? [[String: Any]] ?? []).compactMap { RecipeSummary(json: $0) }
            recipesLoadFailed = false
        } catch {
            recipesLoadFailed = true
        }
    }

    func deleteRecipe(_ id: String) async {
        do {
            _ = try await link.rpc("recipes.delete", ["id": id])
            recipes.removeAll { $0.id == id }
            recipesLoadFailed = false
        } catch {
            recipesLoadFailed = true
        }
    }

    func activateRecipe(_ id: String) async {
        _ = try? await link.rpc("recipes.activate", ["id": id])
        await loadRecipes()
    }

    func runRecipe(_ recipe: RecipeSummary) async -> String? {
        guard let result = try? await link.rpc("recipes.run", ["id": recipe.id]) else { return nil }
        await refresh()
        await loadRecipes()
        return result["sessionId"] as? String
    }

    func exportRecipe(_ recipe: RecipeSummary) async -> String? {
        guard let result = try? await link.rpc("recipes.export", ["id": recipe.id]) else { return nil }
        return result["shareText"] as? String
    }

    func scheduleRecipe(_ recipe: RecipeSummary) async {
        guard recipe.isActive else { return }
        _ = try? await link.rpc("recipes.schedule", ["id": recipe.id, "cadence": "daily", "mode": "prepare"])
        await loadAutonomyReview()
    }

    func scheduleActionRecipe(_ recipe: RecipeSummary) async {
        guard recipe.isActive, recipe.isPreapproved else { return }
        _ = try? await link.rpc("recipes.schedule", ["id": recipe.id, "cadence": "daily", "mode": "act"])
        await loadAutonomyReview()
    }

    func scheduleRecipeOnFile(_ recipe: RecipeSummary, path: String, actionMode: Bool = false) async {
        let cleanPath = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanPath.isEmpty else { return }
        guard recipe.isActive, !actionMode || recipe.isPreapproved else { return }
        _ = try? await link.rpc("recipes.schedule", [
            "id": recipe.id,
            "cadence": "manual",
            "mode": actionMode ? "act" : "prepare",
            "trigger": ["kind": "file_change", "path": cleanPath],
        ])
        await loadAutonomyReview()
    }

    func scheduleRecipeOnAppEvent(_ recipe: RecipeSummary, event: String, actionMode: Bool = false) async {
        let cleanEvent = event.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEvent.isEmpty else { return }
        guard recipe.isActive, !actionMode || recipe.isPreapproved else { return }
        _ = try? await link.rpc("recipes.schedule", [
            "id": recipe.id,
            "cadence": "manual",
            "mode": actionMode ? "act" : "prepare",
            "trigger": ["kind": "app_event", "event": cleanEvent],
        ])
        await loadAutonomyReview()
    }

    func preapproveRecipe(_ recipe: RecipeSummary) async {
        guard recipe.isActive else { return }
        _ = try? await link.rpc("recipes.preapprove", ["id": recipe.id, "enabled": !recipe.isPreapproved])
        await loadRecipes()
    }
}

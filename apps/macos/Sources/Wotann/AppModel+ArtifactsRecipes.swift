import AppKit
import Foundation

extension AppModel {
    // Load the artifacts library, for the artifacts page.
    func refreshArtifacts() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.artifacts = (try? await client.listArtifacts()) ?? []
        }
    }

    // Forget an artifact, then refresh the library.
    func forgetArtifact(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.deleteArtifact(id: id)
            self?.refreshArtifacts()
        }
    }

    // Open an artifact from the library: open the conversation that made it, then load it into its Canvas.
    func openArtifact(_ summary: ArtifactSummary) {
        openSession(id: summary.sessionId)
        openThread?.loadArtifact(id: summary.id)
    }

    // Load saved recipes, for the Recipes tab.
    func refreshRecipes() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            self.recipes = (try? await client.listRecipes()) ?? []
        }
    }

    // Turn an existing conversation into a repeatable recipe. The daemon derives the prompt and step
    // summary from the session log; this action never grants extra permissions by itself.
    func saveRecipe(sessionId: String, name: String?) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.createRecipe(sessionId: sessionId, name: name)
            self?.refreshRecipes()
        }
    }

    // Run a recipe into a fresh conversation and open it immediately.
    func runRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let sessionId = try? await client.runRecipe(id: recipe.id) else { return }
            self.openSession(id: sessionId)
            self.refreshRecipes()
            self.refreshSessions()
        }
    }

    func activateRecipe(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.activateRecipe(id: id)
            self?.refreshRecipes()
        }
    }

    func copyRecipeShare(_ recipe: RecipeSummary) {
        guard let client else { return }
        Task {
            guard let text = try? await client.exportRecipe(id: recipe.id) else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        }
    }

    func scheduleRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(id: recipe.id)
            self?.refreshAutonomyReview()
        }
    }

    func scheduleActionRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive, recipe.isPreapproved, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(id: recipe.id, mode: "act")
            self?.refreshAutonomyReview()
        }
    }

    func scheduleRecipeOnFile(_ recipe: RecipeSummary, path: String, actionMode: Bool = false) {
        let cleanPath = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanPath.isEmpty else { return }
        guard recipe.isActive, !actionMode || recipe.isPreapproved, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(
                id: recipe.id,
                cadence: "manual",
                mode: actionMode ? "act" : "prepare",
                triggerKind: "file_change",
                triggerPath: cleanPath
            )
            self?.refreshAutonomyReview()
        }
    }

    func scheduleRecipeOnAppEvent(_ recipe: RecipeSummary, event: String, actionMode: Bool = false) {
        let cleanEvent = event.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEvent.isEmpty else { return }
        guard recipe.isActive, !actionMode || recipe.isPreapproved, let client else { return }
        Task { [weak self] in
            _ = try? await client.scheduleRecipe(
                id: recipe.id,
                cadence: "manual",
                mode: actionMode ? "act" : "prepare",
                triggerKind: "app_event",
                triggerPath: cleanEvent
            )
            self?.refreshAutonomyReview()
        }
    }

    func preapproveRecipe(_ recipe: RecipeSummary) {
        guard recipe.isActive, let client else { return }
        Task { [weak self] in
            _ = try? await client.preapproveRecipe(id: recipe.id, enabled: !recipe.isPreapproved)
            self?.refreshRecipes()
        }
    }

    func deleteRecipe(_ id: String) {
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.deleteRecipe(id: id)
            self?.refreshRecipes()
        }
    }
}

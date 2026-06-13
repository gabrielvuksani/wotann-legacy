import Foundation

@MainActor
extension ThreadViewModel {
    // Promote a turn's answer into a retained, editable artifact and open it in the Canvas. Persists it
    // (so it shows on the artifacts page) under this conversation and its project; reuses the turn's
    // existing artifact if it was promoted before, so reopening never creates a duplicate.
    func promoteToCanvas(_ turn: AgentTurn) {
        Task { [weak self] in
            guard let self else { return }
            if let existing = turn.artifactId, let loaded = (try? await self.client.getArtifact(id: existing)) ?? nil {
                self.openArtifact = loaded
                return
            }
            guard let saved = (try? await self.client.upsertArtifact(
                id: nil, title: self.artifactTitle(), content: turn.answer,
                sessionId: self.sessionId, projectId: self.projectId)) ?? nil else { return }
            turn.artifactId = saved.id
            self.openArtifact = saved
        }
    }

    // Save an edit to the open artifact (debounced from the Canvas editor). Records a version on the
    // daemon; a no-op edit is skipped. Updates the open state with the saved version count.
    func saveArtifactEdit(_ content: String) {
        guard let art = openArtifact, content != art.content else { return }
        artifactSaving = true
        Task { [weak self] in
            guard let self else { return }
            // Preserve the artifact's OWN filing (art.projectId), not the session's, so a "Save to
            // project" choice sticks instead of being re-synced to the conversation's project on edit.
            if let saved = (try? await self.client.upsertArtifact(
                id: art.id, title: art.title, content: content,
                sessionId: self.sessionId, projectId: art.projectId)) ?? nil {
                self.openArtifact = saved
            }
            self.artifactSaving = false
        }
    }

    // Restore a previous version: write its content as the current content. Because applyPatch records
    // the now-current content as a version first, a restore is itself undoable (it appears in history).
    // Reseeds the editor via the reload token so the restored text shows without clobbering live typing.
    func restoreArtifactVersion(_ content: String) {
        guard let art = openArtifact, content != art.content else { return }
        artifactSaving = true
        Task { [weak self] in
            guard let self else { return }
            if let saved = (try? await self.client.upsertArtifact(
                id: art.id, title: art.title, content: content,
                sessionId: self.sessionId, projectId: art.projectId)) ?? nil {
                self.openArtifact = saved
                self.canvasReloadToken += 1
            }
            self.artifactSaving = false
        }
    }

    // File the open artifact under a project (Magic 2's "Save to project"). A metadata-only change, so it
    // does not add a version; updates the open state so the Canvas reflects the new filing immediately.
    func saveArtifactToProject(_ projectId: String) {
        guard let art = openArtifact else { return }
        Task { [weak self] in
            guard let self else { return }
            if let saved = (try? await self.client.upsertArtifact(
                id: art.id, title: art.title, content: art.content,
                sessionId: self.sessionId, projectId: projectId)) ?? nil {
                self.openArtifact = saved
            }
        }
    }

    // Open an artifact by id (from the artifacts page) into the Canvas.
    func loadArtifact(id: String) {
        Task { [weak self] in
            guard let self, let loaded = (try? await self.client.getArtifact(id: id)) ?? nil else { return }
            self.openArtifact = loaded
        }
    }

    // Re-fetch the open artifact after the agent revised it, then bump the reload token so the Canvas
    // editor reseeds to the new content (the token, not a content-diff, so a user's own typing is safe).
    func reloadOpenArtifact() {
        guard let open = openArtifact else { artifactRevising = false; return }
        Task { [weak self] in
            guard let self else { return }
            if let loaded = (try? await self.client.getArtifact(id: open.id)) ?? nil {
                self.openArtifact = loaded
                self.canvasReloadToken += 1 // the Canvas reveals the new content (a token change, not a content diff)
            }
            self.artifactRevising = false // the working state ends; the reveal animation takes over
        }
    }

    // A title for an artifact promoted from this conversation: the conversation's title, or a plain
    // fallback for an untitled new chat.
    private func artifactTitle() -> String {
        let trimmed = title.trimmingCharacters(in: .whitespaces)
        return (trimmed.isEmpty || trimmed == "New conversation") ? "Document" : trimmed
    }
}

import Foundation

@MainActor
extension ThreadModel {
    // Open an artifact full-screen in the Canvas (from a turn's card). Fetches the full content; a missing
    // artifact just does nothing rather than opening a blank Canvas.
    func openCanvas(_ id: String) {
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await self.link.rpc("artifacts.get", ["id": id]),
                  let json = result["artifact"] as? [String: Any],
                  let artifact = Artifact(json: json) else { return }
            self.openArtifact = artifact
        }
    }

    // Promote a turn's answer into a retained, editable document and open it (the "Open in Canvas" action on
    // a plain answer). Reuses the turn's artifact if it was promoted before, so reopening never duplicates.
    // Persisted under this conversation and its context, so it shows on the Mac and the artifacts list too.
    func promote(_ turn: Turn) {
        if let existing = turn.artifactId { openCanvas(existing); return }
        let body = turn.answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        Task { [weak self] in
            guard let self else { return }
            let result = try? await self.link.rpc("artifacts.upsert", [
                "title": self.title, "content": body, "sessionId": self.sessionId, "type": "doc",
            ])
            guard let json = result?["artifact"] as? [String: Any], let artifact = Artifact(json: json) else { return }
            turn.artifactId = artifact.id
            turn.artifactType = artifact.type
            self.openArtifact = artifact
        }
    }

    func closeCanvas() {
        openArtifact = nil
        artifactRevising = false
        reloadArtifactId = nil
    }

    // Revise the open document from the Canvas composer ("make it warmer"): a normal turn, tagged with the
    // artifact id so the daemon gives the agent the document and it rewrites it in place. The open Canvas
    // reseeds to the new version when the turn settles.
    func reviseOpenArtifact(_ text: String) {
        guard let artifact = openArtifact else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        reloadArtifactId = artifact.id
        artifactRevising = true
        send(trimmed, artifactId: artifact.id)
    }

    // Reload the open artifact after a revise turn finishes, so the Canvas shows the agent's new version.
    // Only reseeds if the same artifact is still open (the user may have closed or switched it meanwhile).
    func reloadOpenArtifact() async {
        guard let id = reloadArtifactId else { return }
        reloadArtifactId = nil
        defer { artifactRevising = false }
        guard let result = try? await link.rpc("artifacts.get", ["id": id]),
              let json = result["artifact"] as? [String: Any],
              let artifact = Artifact(json: json) else { return }
        if openArtifact?.id == id { openArtifact = artifact }
    }
}

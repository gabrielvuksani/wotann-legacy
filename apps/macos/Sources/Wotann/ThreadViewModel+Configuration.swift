import Foundation

@MainActor
extension ThreadViewModel {
    // Change this conversation's access level. Reflected immediately, then persisted; the next turn
    // reads it from the session log and honors it (filtered tools, gated consent).
    func setAccess(_ level: AccessLevel) {
        guard level != accessLevel else { return }
        accessLevel = level
        Task { [weak self] in
            guard let self else { return }
            try? await self.client.setAccess(sessionId: self.sessionId, level: level.rawValue)
        }
    }

    // Change this conversation's model and reasoning effort, optionally pinning a provider (a pick
    // from a non-active group in the grouped pill). Reflected immediately, then persisted; the next
    // turn reads all three from the session log and runs on them.
    func setModel(_ modelId: String, effort: String?, provider providerKind: String? = nil) {
        guard modelId != model || effort != self.effort || providerKind != provider else { return }
        model = modelId
        self.effort = effort
        provider = providerKind
        Task { [weak self] in
            guard let self else { return }
            try? await self.client.setModel(
                sessionId: self.sessionId, model: modelId, effort: effort, provider: providerKind
            )
        }
    }

    // Load the model catalog once, so the composer's model pill has something to offer.
    func loadModels() {
        Task { [weak self] in
            guard let self else { return }
            guard let catalog = try? await self.client.listModels() else { return }
            self.availableModels = catalog.models
            self.modelGroups = catalog.groups
            self.defaultModelId = catalog.defaultId
        }
    }

    // File this conversation under a project (or pass nil to make it loose again). Reflected
    // immediately, then persisted; the next turn reads it from the log and composes that project's
    // instructions. Also covers moving a chat between projects mid-conversation.
    func setProject(_ id: String?) {
        guard id != projectId else { return }
        projectId = id
        Task { [weak self] in
            guard let self else { return }
            try? await self.client.assignSession(sessionId: self.sessionId, projectId: id)
        }
    }

    // Load the user's projects once, so the composer's project pill has something to offer.
    func loadProjects() {
        Task { [weak self] in
            guard let self else { return }
            guard let list = try? await self.client.listProjects() else { return }
            self.availableProjects = list
        }
    }
}

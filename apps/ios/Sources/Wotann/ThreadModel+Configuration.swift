import Foundation

@MainActor
extension ThreadModel {
    // Load the model catalog the picker offers, and adopt the default if none is chosen yet. If the link
    // is slow or returns nothing, keep the built-in fallback so the picker never goes dead (the bug where
    // it stayed disabled on "Model"). The real catalog replaces the fallback the moment it arrives.
    // {all:true} also brings every configured provider's menu, so the picker can group by provider.
    func loadModels() async {
        guard let result = try? await link.rpc("models.list", ["all": true]) else { return }
        let loaded = (result["models"] as? [[String: Any]] ?? []).compactMap { ModelChoice(json: $0) }
        if !loaded.isEmpty { models = loaded }
        modelGroups = (result["groups"] as? [[String: Any]] ?? []).compactMap { ModelGroupChoice(json: $0) }
        if modelId == nil { modelId = (result["defaultModel"] as? String) ?? models.first(where: { $0.isDefault })?.id }
    }

    // Set the conversation's permission level (Ask first / Read only / Full access). Optimistic locally,
    // persisted on the daemon. The egress gate still always prompts regardless of this, by design.
    func setAccess(_ level: String) {
        accessLevel = level
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.link.rpc("session.access", ["sessionId": self.sessionId, "level": level])
        }
    }

    // Set the conversation's model and reasoning effort, optionally pinning a provider (a pick from
    // a non-active group in the grouped picker). Optimistic locally, persisted on the daemon.
    func setModel(_ id: String, effort newEffort: String?, provider: String? = nil) {
        modelId = id
        effort = newEffort
        providerKind = provider
        var params: [String: Any] = ["sessionId": sessionId, "model": id]
        if let newEffort { params["effort"] = newEffort }
        if let provider { params["provider"] = provider }
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.link.rpc("session.model", params)
        }
    }

    // Friendly labels for the composer pills.
    var accessLabel: String {
        switch accessLevel {
        case "read": return "Read only"
        case "full": return "Full access"
        default: return "Ask first"
        }
    }

    var modelLabel: String {
        // Resolve to the chosen model, else the catalog default, else the first, so the pill always reads
        // a real model name (never a bare "Model") even before a pick or before the catalog loads.
        let chosen = resolvedModelChoice
        let name = chosen?.label ?? resolvedModelId ?? "Model"
        let effortLabel = chosen?.efforts.first(where: { $0.value == resolvedEffort })?.label ?? resolvedEffort
        var label = name
        if let effortLabel, !effortLabel.isEmpty { label = "\(name) \u{00B7} \(effortLabel)" }
        if let pinned = pinnedGroupLabel { label = "\(label) \u{00B7} \(pinned)" }
        return label
    }

    /// The pinned provider's section name ("Ollama"), when this chat runs off the active provider.
    var pinnedGroupLabel: String? {
        guard let providerKind else { return nil }
        return modelGroups.first { $0.kind == providerKind && !$0.active }?.label
    }

    var resolvedModelChoice: ModelChoice? {
        if let modelId {
            // A pinned conversation's model may live outside the active menu - search the groups too.
            return models.first { $0.id == modelId }
                ?? modelGroups.flatMap(\.models).first { $0.id == modelId }
        }
        return models.first(where: { $0.isDefault }) ?? models.first
    }

    var resolvedModelId: String? {
        modelId ?? resolvedModelChoice?.id
    }

    var resolvedEffort: String? {
        effort ?? resolvedModelChoice?.efforts.first?.value
    }
}

import Foundation

// Which project sheet is open: creating a new one, or editing an existing one. Both use the same
// editor (ProjectEditor); the caller decides whether to create or update on save.
enum ProjectSheet: Identifiable {
    case new
    case edit(Project)
    var id: String { if case .edit(let p) = self { return p.id } else { return "new" } }
}

extension AppModel {
    // Everything the projects-first sidebar shows: the projects and every conversation (grouped by
    // project, with loose chats on their own). Called when the shell appears and on refresh.
    func refreshShell() {
        refreshSessions()
        refreshProjects()
    }

    func refreshProjects() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.listProjects()) ?? []
            self.projects = list
        }
    }

    // Create a project with the full set of fields from the editor (a code project when a folder is
    // given), then refresh so it appears in the sidebar.
    func createProject(name: String, color: String? = nil, instructions: String = "", folder: String? = nil, branch: String? = nil) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.createProject(name: trimmed, color: color, instructions: instructions, folder: folder, branch: branch)
            self?.refreshProjects()
        }
    }

    // Save edits to a project (name / color / instructions / folder / branch), then refresh the sidebar.
    // A nil folder un-codes the project (a plain context project again).
    func updateProject(id: String, name: String, color: String, instructions: String, folder: String?, branch: String?) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            _ = try? await client.updateProject(
                id: id, name: trimmed, color: color, instructions: instructions, folder: folder, branch: branch
            )
            self?.refreshProjects()
        }
    }

    // Persist a new sidebar order (drag to reorder). The daemon returns the canonical ordering.
    func reorderProjects(_ orderedIds: [String]) {
        guard let client else { return }
        Task { [weak self] in
            let updated = (try? await client.reorderProjects(orderedIds: orderedIds)) ?? []
            if !updated.isEmpty { self?.projects = updated }
        }
    }

    func toggleProject(_ id: String) {
        if collapsedProjects.contains(id) { collapsedProjects.remove(id) } else { collapsedProjects.insert(id) }
    }

    // Drag-reorder: move one project to just before another, updating the sidebar immediately and
    // persisting the new order (the daemon returns the canonical ordering).
    func moveProject(_ draggedId: String, before targetId: String) {
        var ordered = projects
        guard let from = ordered.firstIndex(where: { $0.id == draggedId }) else { return }
        let dragged = ordered.remove(at: from)
        guard let insertAt = ordered.firstIndex(where: { $0.id == targetId }) else { return }
        ordered.insert(dragged, at: insertAt)
        projects = ordered
        reorderProjects(ordered.map { $0.id })
    }

    // Start a fresh conversation, optionally filed under a project (the "+ new chat" controls). The
    // session is assigned before the user types, so its first turn already carries the project's
    // instructions. A nil projectId is a loose chat.
    func newChat(projectId: String?) {
        connectIfNeeded()
        guard let client else { return }
        let sessionId = "mac-\(UUID().uuidString)"
        if let projectId {
            Task { try? await client.assignSession(sessionId: sessionId, projectId: projectId) }
        }
        let thread = ThreadViewModel(
            title: "New conversation",
            sessionId: sessionId,
            client: client,
            projectId: projectId,
            isNew: true
        )
        thread.startStream()
        openThread = thread
    }

    // Conversations filed under a given project, newest first (sessions arrive pre-sorted).
    func chats(in projectId: String) -> [SessionSummary] {
        sessions.filter { $0.projectId == projectId }
    }

    func moveChat(_ sessionId: String, projectId: String?) {
        guard let client else { return }
        if let index = sessions.firstIndex(where: { $0.id == sessionId }) {
            sessions[index].projectId = projectId
        }
        if openThread?.sessionId == sessionId { openThread?.projectId = projectId }
        Task { [weak self] in
            try? await client.assignSession(sessionId: sessionId, projectId: projectId)
            self?.refreshSessions()
        }
    }

    // Conversations not filed under any project.
    var looseChats: [SessionSummary] {
        sessions.filter { $0.projectId == nil }
    }
}

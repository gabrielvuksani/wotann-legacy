import SwiftUI
import Foundation

// App-wide state: the daemon connection and which conversation (if any) is open. The detail
// pane shows Today when no thread is open, and the open Thread otherwise.
@MainActor
@Observable
final class AppModel {
    var client: DaemonClient?
    var connectionError: String?
    var openThread: ThreadViewModel?
    var sessions: [SessionSummary] = []
    var pendingApprovals: [ApprovalRequest] = []
    var activity: [ActivityEntry] = []

    // Connect to a locally running daemon. For now the token is read from a path (set
    // AGENT_TOKEN_PATH, else the repo's .agent/token in development). Later the app will spawn
    // and host the daemon itself.
    func connectIfNeeded() {
        guard client == nil else { return }
        let env = ProcessInfo.processInfo.environment
        let tokenPath = env["AGENT_TOKEN_PATH"]
            ?? (NSHomeDirectory() + "/Projects/agentic-agent/.agent/token")
        guard let token = DaemonConfig.loadToken(at: tokenPath) else {
            connectionError = "No daemon found. Start it with `bun run daemon`, then try again."
            return
        }
        connectionError = nil
        client = DaemonClient(token: token)
    }

    func startConversation(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        connectIfNeeded()
        guard let client else { return }
        let sessionId = "mac-\(Int(Date().timeIntervalSince1970))"
        let thread = ThreadViewModel(title: shortTitle(trimmed), sessionId: sessionId, client: client)
        thread.startStream()
        thread.send(trimmed)
        openThread = thread
    }

    // Reopen a past conversation: load its messages, then subscribe for any new turns.
    func openSession(_ summary: SessionSummary) {
        connectIfNeeded()
        guard let client else { return }
        let thread = ThreadViewModel(title: summary.title, sessionId: summary.id, client: client)
        thread.loadHistory()
        thread.startStream()
        openThread = thread
    }

    // Open a past conversation by id (e.g. to review a request waiting on Today).
    func openSession(id: String) {
        connectIfNeeded()
        guard let client else { return }
        let title = sessions.first { $0.id == id }?.title ?? "Conversation"
        let thread = ThreadViewModel(title: title, sessionId: id, client: client)
        thread.loadHistory()
        thread.startStream()
        openThread = thread
    }

    // Pull the list of past conversations for the Conversations surface.
    func refreshSessions() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.listSessions()) ?? []
            self.sessions = list
        }
    }

    // Everything Today shows: recent conversations, anything parked needing your consent, and what
    // the agent has been doing.
    func refreshToday() {
        refreshSessions()
        refreshApprovals()
        refreshActivity()
    }

    func refreshActivity() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.recentActivity()) ?? []
            self.activity = list
        }
    }

    func refreshApprovals() {
        connectIfNeeded()
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            let list = (try? await client.pendingApprovals()) ?? []
            self.pendingApprovals = list
        }
    }

    // Approve or decline a parked request from Today, then drop it from the list and refresh.
    func respondToApproval(_ request: ApprovalRequest, approved: Bool) {
        pendingApprovals.removeAll { $0.id == request.id }
        guard let client else { return }
        Task { [weak self] in
            try? await client.approve(callId: request.id, approved: approved)
            self?.refreshApprovals()
        }
    }

    func closeThread() {
        openThread?.stop()
        openThread = nil
    }
}

// A short title from the first message, for the thread header and the sidebar later.
func shortTitle(_ text: String) -> String {
    let oneLine = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? text
    if oneLine.count <= 42 { return oneLine }
    return String(oneLine.prefix(42)).trimmingCharacters(in: .whitespaces) + "…"
}

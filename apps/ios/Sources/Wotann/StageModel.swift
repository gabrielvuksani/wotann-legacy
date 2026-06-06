import SwiftUI
import Foundation

// One watched task: subscribes to the session's live event stream and folds it into what the Work
// Stage and the Ledger render. The Mac does the work; this only routes frames, the iOS analogue of
// the Mac app's ThreadViewModel but shaped for watching (a perception frame and a now-line) rather
// than a chat thread. Steering (chips, voice) and consent are threaded back over the same session.
@MainActor
@Observable
final class StageModel: Identifiable {
    nonisolated let sessionId: String
    let title: String
    /// The opening task for new work (nil when re-attaching to watch an existing session).
    let initialText: String?
    private let link: HomeLink

    nonisolated var id: String { sessionId }

    var frame: StageFrame?              // the latest perception, re-rendered as the Stage
    var nowLine: String = "Starting"   // the current-step caption (the ledger marginalia line)
    var answer: String = ""            // the streamed reply, shown as the Ledger summary
    var ledger: [LedgerLine] = []      // the typeset actions, the trust receipt
    var approval: ApprovalRequest?     // a parked consent request, gated on the Stage
    var running = false
    var finished = false
    var stopped = false
    var failure: String?
    var elapsed: TimeInterval = 0

    private let startedAt = Date()
    private var streamTask: Task<Void, Never>?
    private var ticker: Task<Void, Never>?
    private var ready = false
    private var readyWaiters: [CheckedContinuation<Void, Never>] = []
    private var lastSeq: Int?

    init(sessionId: String, title: String, link: HomeLink, initialText: String? = nil) {
        self.sessionId = sessionId
        self.title = title
        self.link = link
        self.initialText = initialText
    }

    // Subscribe to the session, then (for new work) send the opening task. Subscribing first means no
    // early frame is missed; the reconnect resumes from the last seq if the link drops mid-task.
    func start(initialText: String?) {
        guard streamTask == nil else { return }
        running = true
        streamTask = Task { [weak self] in
            guard let self else { return }
            let stream = self.link.events(session: self.sessionId, sinceSeq: self.lastSeq)
            defer { self.resumeReady() }
            do {
                for try await frame in stream {
                    if let seq = frame.seq { self.lastSeq = seq }
                    self.handle(frame)
                }
            } catch {
                if !Task.isCancelled {
                    self.failure = (error as? LinkError)?.errorDescription ?? "Lost the link to your Mac."
                    self.running = false
                }
            }
        }
        startTicker()
        if let initialText, !initialText.isEmpty {
            Task { [weak self] in await self?.dispatch(initialText) }
        }
    }

    func stop() {
        streamTask?.cancel(); streamTask = nil
        ticker?.cancel(); ticker = nil
    }

    // Stop the running task; the daemon unwinds it and emits a final done frame, which clears running.
    func cancelTurn() {
        guard running else { return }
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.link.rpc("chat.cancel", ["sessionId": self.sessionId])
        }
    }

    // Approve or deny the parked consent request (the Stage's gate, the egress-firewall moment).
    func respond(approved: Bool) {
        guard let pending = approval else { return }
        approval = nil
        Task { [weak self] in
            _ = try? await self?.link.rpc("chat.approve", ["callId": pending.id, "decision": approved ? "approve" : "deny"])
        }
    }

    // Steer in plain language (a quick chip or voice), threaded as another message on this session.
    func steer(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        running = true
        finished = false
        if ticker == nil { startTicker() }
        Task { [weak self] in await self?.dispatch(trimmed) }
    }

    private func dispatch(_ text: String) async {
        await awaitReady()
        do {
            _ = try await link.rpc("chat.send", ["sessionId": sessionId, "text": text])
        } catch {
            failure = (error as? LinkError)?.errorDescription ?? "Could not reach your Mac."
            running = false
        }
    }

    private func handle(_ frame: SSEFrame) {
        let data = frame.data
        switch frame.event {
        case "ready":
            ready = true
            resumeReady()
        case "stage":
            if let stageFrame = StageFrame(json: data) {
                self.frame = stageFrame
                if !stageFrame.intent.isEmpty { nowLine = stageFrame.intent }
            }
        case "delta":
            if let text = data["text"] as? String { answer += text }
        case "event":
            handleStep(data)
        case "approval_request":
            approval = ApprovalRequest(json: data)
        case "done":
            running = false
            finished = true
            if (data["stopped"] as? Bool) == true { stopped = true }
            if answer.isEmpty, (data["ok"] as? Bool) == false,
               let reply = data["reply"] as? String, !reply.isEmpty {
                answer = reply
            }
            ticker?.cancel(); ticker = nil
        case "error":
            failure = data["message"] as? String ?? "Something went wrong."
            running = false
            ticker?.cancel(); ticker = nil
        default:
            break
        }
    }

    private func handleStep(_ data: [String: Any]) {
        guard (data["kind"] as? String) == "tool_call" else { return }
        let payload = data["data"] as? [String: Any] ?? [:]
        guard let name = payload["name"] as? String else { return }
        nowLine = stepCaption(name)
        let line = LedgerLine(verb: ledgerVerb(name), target: ledgerTarget(name, frame))
        // Dedup consecutive identical actions so a tool called twice reads as one printed line.
        if ledger.last?.verb != line.verb || ledger.last?.target != line.target {
            ledger.append(line)
        }
    }

    private func startTicker() {
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self, self.running else { return }
                self.elapsed = Date().timeIntervalSince(self.startedAt)
            }
        }
    }

    private func resumeReady() {
        let waiters = readyWaiters
        readyWaiters = []
        for waiter in waiters { waiter.resume() }
    }

    private func awaitReady() async {
        if ready { return }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            readyWaiters.append(continuation)
        }
    }
}

// The current-step caption shown on the now-line, in plain language. Mirrors the Mac app's labels so
// the same action reads identically on both surfaces.
func stepCaption(_ tool: String) -> String {
    switch tool {
    case "files_search": return "Searching your files"
    case "files_read", "files_read_many": return "Reading a file"
    case "files_write": return "Writing a file"
    case "browse_read": return "Reading the page"
    case "browse_click": return "Clicking"
    case "browse_type", "browse_press": return "Filling in a field"
    case "browse_scroll": return "Scrolling"
    case "browse_back", "browse_undo": return "Going back"
    case "open_website": return "Opening a site"
    case "open_item": return "Opening it on your Mac"
    case "add_reminder": return "Adding a reminder"
    case "add_calendar_event": return "Adding a calendar event"
    case "create_note": return "Making a note"
    case "draft_email": return "Drafting an email"
    case "run_command": return "Running a command"
    case "remember", "recall", "forget": return "Updating its memory"
    default: return "Working"
    }
}

// The Ledger's serif verb (past tense), the printed-page voice for the trust receipt.
func ledgerVerb(_ tool: String) -> String {
    switch tool {
    case "browse_read", "files_read", "files_read_many", "files_search": return "Read"
    case "browse_click": return "Clicked"
    case "browse_type", "browse_press": return "Filled"
    case "browse_scroll": return "Scrolled"
    case "open_website": return "Opened"
    case "files_write": return "Wrote"
    case "add_reminder": return "Added"
    case "add_calendar_event": return "Scheduled"
    case "create_note": return "Noted"
    case "draft_email": return "Drafted"
    case "run_command": return "Ran"
    case "open_item": return "Opened"
    default: return "Did"
    }
}

// The Ledger's monospaced target, drawn from the live perception for a browse action (the host) so the
// printed line reads "Read  google.com" rather than a bare verb.
func ledgerTarget(_ tool: String, _ frame: StageFrame?) -> String {
    if tool.hasPrefix("browse_") || tool == "open_website" { return frame?.host ?? "the page" }
    return ""
}

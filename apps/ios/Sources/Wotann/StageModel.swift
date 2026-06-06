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

    // Reply to the agent (it often answers in text or asks a clarifying question). Resets the shown
    // answer + perception so the new response reads fresh; the full exchange stays in the Ledger. Sent on
    // the same session, so the agent has the whole context.
    func reply(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        answer = ""
        frame = nil
        nowLine = "Thinking"
        steer(trimmed)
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

    // Fold one streamed step into the now-line (what it is doing now) and the Ledger (every action it
    // took, typeset). Shows EVERY tool call with its real target plus the agent's thinking before it acts,
    // so watching from your pocket you see everything, the same idea as the Mac's work feed.
    private func handleStep(_ data: [String: Any]) {
        let kind = data["kind"] as? String ?? ""
        let payload = data["data"] as? [String: Any] ?? [:]
        switch kind {
        case "model_response":
            // The agent thinking out loud before it acts: show the narration as the live intent caption,
            // and clear it from the streamed answer so the Ledger summary stays the clean final reply.
            let calls = payload["toolCalls"] as? [[String: Any]] ?? []
            guard !calls.isEmpty else { return }
            let content = (payload["content"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !content.isEmpty {
                nowLine = content.count > 120 ? String(content.prefix(120)) + "\u{2026}" : content
                if !answer.isEmpty { answer = "" }
            }
        case "tool_call":
            guard let name = payload["name"] as? String else { return }
            let args = payload["arguments"] as? [String: Any] ?? [:]
            nowLine = stepCaption(name, args)
            ledger.append(LedgerLine(verb: ledgerVerb(name), target: ledgerTarget(name, args, frame)))
        default:
            break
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

// The current-step caption shown on the now-line, in plain language WITH the real target (drawn from the
// call's own arguments), so watching reads "Reading google.com", not a bare "Reading the page". Mirrors
// the Mac app's work-feed labels so the same action reads identically on both surfaces.
func stepCaption(_ tool: String, _ args: [String: Any]) -> String {
    func s(_ key: String) -> String? {
        guard let v = args[key] as? String else { return nil }
        let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
    switch tool {
    case "files_search": return s("query").map { "Searching for \(shortArg($0))" } ?? "Searching your files"
    case "files_read", "files_read_many": return "Reading \(s("path").map(baseName) ?? "a file")"
    case "files_write": return "Writing \(s("path").map(baseName) ?? "a file")"
    case "files_list": return "Listing the folder"
    case "browse_read": return "Reading \(s("url").map(hostOf) ?? "the page")"
    case "browse_click": return "Clicking \(s("name") ?? s("role") ?? "an element")"
    case "browse_type", "browse_press": return "Filling in a field"
    case "browse_scroll": return "Scrolling"
    case "browse_back", "browse_undo": return "Going back"
    case "open_website": return "Opening \(s("host") ?? "a site")"
    case "open_item": return "Opening it on your Mac"
    case "add_reminder": return "Adding a reminder"
    case "add_calendar_event": return "Adding a calendar event"
    case "create_note": return "Making a note"
    case "draft_email": return s("to").map { "Drafting an email to \($0)" } ?? "Drafting an email"
    case "run_command": return s("purpose") ?? "Running a command"
    case "desktop_read": return s("app").map { "Reading the screen in \($0)" } ?? "Reading the screen"
    case "desktop_click": return "Clicking \(s("title") ?? s("role") ?? "on screen")"
    case "desktop_type": return "Typing on the screen"
    case "desktop_key": return "Pressing the \(s("key") ?? "a") key"
    case "clipboard_read": return "Reading the clipboard"
    case "clipboard_write": return "Copying to the clipboard"
    case "remember", "recall", "forget": return "Updating its memory"
    default: return "Working"
    }
}

// A short, one-line, length-capped form of an argument for a caption.
private func shortArg(_ s: String) -> String {
    let one = s.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? s
    return one.count > 40 ? String(one.prefix(40)) + "\u{2026}" : one
}

// The last path component, so a long file path reads as just its name.
private func baseName(_ path: String) -> String {
    let name = (path as NSString).lastPathComponent
    return name.isEmpty ? path : name
}

// A URL without scheme or trailing slash, capped, for a tidy caption/target.
private func hostOf(_ url: String) -> String {
    var u = url
    for p in ["https://", "http://"] where u.hasPrefix(p) { u = String(u.dropFirst(p.count)) }
    if u.hasSuffix("/") { u = String(u.dropLast()) }
    return u.count > 38 ? String(u.prefix(38)) + "\u{2026}" : u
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

// The Ledger's monospaced target, drawn from the call's own arguments (falling back to the live
// perception for a browse action), so the printed line reads "Read  google.com/flights", not a bare verb.
func ledgerTarget(_ tool: String, _ args: [String: Any], _ frame: StageFrame?) -> String {
    func s(_ key: String) -> String? {
        guard let v = args[key] as? String else { return nil }
        let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
    switch tool {
    case "browse_read": return s("url").map(hostOf) ?? frame?.host ?? "the page"
    case "open_website": return s("host") ?? frame?.host ?? "a site"
    case "browse_click": return s("name") ?? s("role") ?? ""
    case "browse_type", "browse_press": return s("text").map(shortArg) ?? ""
    case "files_read", "files_read_many", "files_write": return s("path").map(baseName) ?? ""
    case "files_search": return s("query").map(shortArg) ?? ""
    case "run_command": return s("command").map(shortArg) ?? ""
    case "draft_email": return s("to") ?? ""
    case "open_item": return s("app") ?? s("target") ?? ""
    case "desktop_click": return s("title") ?? s("role") ?? ""
    case "desktop_read": return s("app") ?? ""
    default: return ""
    }
}

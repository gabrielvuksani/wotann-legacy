import SwiftUI
import Foundation

// The conversation with your Mac, as one thread. It subscribes to the session's live event stream and
// folds every frame into an ordered list of turns: your message, then the agent's response (the work it
// does, what it perceives while operating your computer, and its answer). The Mac holds the brain; this
// only routes frames and sends, the iOS counterpart of the Mac app's ThreadViewModel. Everything that
// used to be three screens (hand off, watch, the ledger) is one turn in this thread now.

// One line of the agent's visible work within a turn: a tool call rendered in plain language with its
// real target, or (transiently) what it narrated before acting. `running` flips to done on its result.
struct TurnStep: Identifiable {
    let id: String
    var symbol: String
    var text: String
    var running: Bool
}

// One exchange: your message and the agent's response to it. A class so streamed deltas mutate in place
// and SwiftUI updates just this turn, not the whole thread, on every token.
@MainActor
@Observable
final class Turn: Identifiable {
    let id = UUID()
    let userText: String?          // the message that began this turn (nil for a loaded standalone reply)
    var steps: [TurnStep] = []     // the see-everything feed
    var thinking = ""              // the agent's latest narration before it acts (the live caption)
    var answer = ""                // the streamed reply, rendered as markdown
    var frame: StageFrame?         // a live perception frame: the inline Work Stage (computer-use)
    var ledger: [LedgerLine] = []  // the typeset actions, the trust receipt
    var running: Bool
    var finished = false
    var failure: String?
    let startedAt = Date()
    var elapsed: TimeInterval = 0

    init(userText: String?, running: Bool) {
        self.userText = userText
        self.running = running
    }

    // True when the agent is operating a page or app, so there is perception to draw as the inline Stage.
    var watching: Bool { frame != nil }
}

@MainActor
@Observable
final class ThreadModel: Identifiable {
    nonisolated let sessionId: String
    private(set) var title: String
    let isNew: Bool
    let seedText: String      // pre-fills the composer on a new thread (a tapped suggestion); not sent
    private let link: HomeLink
    private let initialText: String?

    nonisolated var id: String { sessionId }

    var turns: [Turn] = []
    var approval: ApprovalRequest?   // a parked consent request, shown inline at the active turn
    var question: PendingQuestion?   // a question the agent asked, answered inline (resumes the turn)
    var loadingHistory = false

    // A built-in catalog so the model picker ALWAYS works, even before models.list returns over the link
    // (a slow or blipped connection used to leave the picker permanently disabled with a bare "Model"
    // label). loadModels replaces this with the daemon's real catalog the moment it arrives.
    static let fallbackModels: [ModelChoice] = [
        ModelChoice(
            id: "gpt-5.5", label: "GPT-5.5", provider: "openai",
            efforts: [
                EffortChoice(value: "low", label: "Low"),
                EffortChoice(value: "medium", label: "Medium"),
                EffortChoice(value: "high", label: "High"),
                EffortChoice(value: "xhigh", label: "Xhigh"),
            ],
            isDefault: true
        )
    ]

    // The conversation's permissions and model, settable from the composer (before the first message or
    // mid-thread). Set via session.access / session.model; the daemon persists them on the session log.
    var accessLevel: String
    var modelId: String?
    var effort: String?
    var models: [ModelChoice] = ThreadModel.fallbackModels

    private var streamTask: Task<Void, Never>?
    private var ticker: Task<Void, Never>?
    private var ready = false
    private var readyWaiters: [CheckedContinuation<Void, Never>] = []
    private var lastSeq: Int?

    init(sessionId: String, title: String, link: HomeLink, initialText: String? = nil, seedText: String = "",
         accessLevel: String = "ask", modelId: String? = nil, effort: String? = nil, isNew: Bool) {
        self.sessionId = sessionId
        self.title = title
        self.link = link
        self.initialText = initialText
        self.seedText = seedText
        self.accessLevel = accessLevel
        self.modelId = modelId
        self.effort = effort
        self.isNew = isNew
    }

    // The active (latest) turn the live frames fold into.
    private var active: Turn? { turns.last }

    // The latest turn, for the Stage pane to render the current activity (perception / steps / resting).
    var latest: Turn? { turns.last }

    // Whether the agent is currently working (the composer shows a stop, the thread auto-scrolls).
    var running: Bool { turns.last?.running ?? false }

    // Subscribe to the session, replay an existing conversation's history first, then (for new work) send
    // the opening task. Subscribing before sending means no early frame is missed.
    func start() {
        guard streamTask == nil else { return }
        Task { [weak self] in await self?.loadModels() }
        streamTask = Task { [weak self] in
            guard let self else { return }
            if !self.isNew {
                self.loadingHistory = true
                await self.loadHistory()
                self.loadingHistory = false
            }
            // Stay subscribed for the life of the thread. The event stream can end quietly between turns
            // (the daemon closes an idle channel, or the link blips), so re-subscribe and resume from the
            // last seq rather than treating a quiet close as a turn failure. Only a genuine MID-turn drop
            // surfaces to the user, in plain language - never the raw transport context like "read event
            // frame" (that string leaking into a finished turn was the bug this fixes).
            var backoff: UInt64 = 800_000_000
            while !Task.isCancelled {
                let stream = self.link.events(session: self.sessionId, sinceSeq: self.lastSeq)
                var gotFrame = false
                do {
                    for try await frame in stream {
                        gotFrame = true
                        if let seq = frame.seq { self.lastSeq = seq }
                        self.handle(frame)
                    }
                } catch {
                    if let turn = self.active, turn.running, !turn.finished, !Task.isCancelled {
                        turn.failure = "Lost the link to your Mac."
                        turn.running = false
                    }
                }
                self.resumeReady() // never leave a pending send waiting on a dead attempt
                if Task.isCancelled { break }
                // Back off when the stream keeps ending with no frames, so a bad link never hammers the
                // shared transport runtime (a cause of the app freezing); reset the moment frames flow.
                backoff = gotFrame ? 800_000_000 : min(backoff * 2, 8_000_000_000)
                try? await Task.sleep(nanoseconds: backoff)
            }
        }
        startTicker()
        if let initialText, !initialText.isEmpty { send(initialText) }
    }

    func stop() {
        streamTask?.cancel(); streamTask = nil
        ticker?.cancel(); ticker = nil
    }

    // Send a message: starts a new turn and dispatches it on the session. This is the one entry point for
    // everything the user types: the first task, a reply, a clarification, or steering mid-task; the agent
    // has the whole thread as context, so there is no separate "reply" or "steer" path anymore.
    func send(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if turns.isEmpty, isNew { title = shortTitle(trimmed) }
        turns.append(Turn(userText: trimmed, running: true))
        if ticker == nil { startTicker() }
        Task { [weak self] in await self?.dispatch(trimmed) }
    }

    // Stop the running turn; the daemon unwinds it and emits a final done frame, which clears running.
    func cancelTurn() {
        guard running else { return }
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.link.rpc("chat.cancel", ["sessionId": self.sessionId])
        }
    }

    // Approve or deny the parked consent request (the egress / irreversible gate).
    func respond(approved: Bool) {
        guard let pending = approval else { return }
        approval = nil
        Task { [weak self] in
            _ = try? await self?.link.rpc("chat.approve", ["callId": pending.id, "decision": approved ? "approve" : "deny"])
        }
    }

    // Answer the question the agent asked (chat.answer). This RESUMES the parked turn with the reply as
    // the tool result, unlike send() which starts a new turn. Picking a chip or typing both route here.
    func answer(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let pending = question, !trimmed.isEmpty else { return }
        question = nil
        Task { [weak self] in
            _ = try? await self?.link.rpc("chat.answer", ["callId": pending.callId, "answer": trimmed])
        }
    }

    // Load the model catalog the picker offers, and adopt the default if none is chosen yet. If the link
    // is slow or returns nothing, keep the built-in fallback so the picker never goes dead (the bug where
    // it stayed disabled on "Model"). The real catalog replaces the fallback the moment it arrives.
    func loadModels() async {
        guard let result = try? await link.rpc("models.list") else { return }
        let loaded = (result["models"] as? [[String: Any]] ?? []).compactMap { ModelChoice(json: $0) }
        if !loaded.isEmpty { models = loaded }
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

    // Set the conversation's model and reasoning effort. Optimistic locally, persisted on the daemon.
    func setModel(_ id: String, effort newEffort: String?) {
        modelId = id
        effort = newEffort
        var params: [String: Any] = ["sessionId": sessionId, "model": id]
        if let newEffort { params["effort"] = newEffort }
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
        let chosen = models.first(where: { $0.id == modelId }) ?? models.first(where: { $0.isDefault }) ?? models.first
        let name = chosen?.label ?? modelId ?? "Model"
        let effortLabel = chosen?.efforts.first(where: { $0.value == effort })?.label ?? effort
        if let effortLabel, !effortLabel.isEmpty { return "\(name) \u{00B7} \(effortLabel)" }
        return name
    }

    private func dispatch(_ text: String) async {
        await awaitReady()
        do {
            _ = try await link.rpc("chat.send", ["sessionId": sessionId, "text": text])
        } catch {
            active?.failure = (error as? LinkError)?.errorDescription ?? "Could not reach your Mac."
            active?.running = false
        }
    }

    private func handle(_ frame: SSEFrame) {
        let data = frame.data
        switch frame.event {
        case "ready":
            ready = true
            resumeReady()
        case "delta":
            if let text = data["text"] as? String { active?.answer += text }
        case "event":
            handleStep(data)
        case "approval_request":
            approval = ApprovalRequest(json: data)
        case "question_request":
            question = PendingQuestion(json: data)
        case "queued":
            // A second message sent while a turn was running: the daemon queued it. Mark its turn so the
            // user sees "Queued, will run next" instead of a spinner that looks hung.
            if let turn = active, turn.running, turn.steps.isEmpty {
                turn.thinking = "Queued \u{2014} will run when the current task finishes"
            }
        case "done":
            question = nil // any question this turn asked is moot once it settles
            if let turn = active {
                turn.running = false
                turn.finished = true
                turn.thinking = ""
                turn.steps = turn.steps.map { var step = $0; step.running = false; return step }
                if turn.answer.isEmpty, (data["stopped"] as? Bool) == true { turn.answer = "Stopped." }
                if turn.answer.isEmpty, (data["ok"] as? Bool) == false,
                   let reply = data["reply"] as? String, !reply.isEmpty { turn.answer = reply }
            }
        case "error":
            question = nil
            active?.failure = data["message"] as? String ?? "Something went wrong."
            active?.running = false
        default:
            break
        }
    }

    // Fold one streamed step into the active turn: the agent's thinking before it acts (a transient
    // caption), or a tool call (a feed line plus a typeset ledger entry). Mirrors the Mac's work feed.
    private func handleStep(_ data: [String: Any]) {
        let kind = data["kind"] as? String ?? ""
        let payload = data["data"] as? [String: Any] ?? [:]
        switch kind {
        case "model_response":
            let calls = payload["toolCalls"] as? [[String: Any]] ?? []
            let content = (payload["content"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !calls.isEmpty, !content.isEmpty {
                active?.thinking = content.count > 140 ? String(content.prefix(140)) + "\u{2026}" : content
            }
        case "tool_call":
            guard let name = payload["name"] as? String else { return }
            let args = payload["arguments"] as? [String: Any] ?? [:]
            let callId = payload["callId"] as? String ?? UUID().uuidString
            active?.steps.append(TurnStep(id: callId, symbol: symbolFor(name), text: stepCaption(name, args), running: true))
            active?.ledger.append(LedgerLine(verb: ledgerVerb(name), target: ledgerTarget(name, args, active?.frame)))
            active?.thinking = "" // the action supersedes the thought it narrated
        case "tool_result":
            guard let callId = payload["callId"] as? String,
                  let index = active?.steps.firstIndex(where: { $0.id == callId }) else { return }
            active?.steps[index].running = false
        case "stage":
            // The agent's live perception of the page or app it is operating (the Work Stage). It arrives
            // as an `event` with kind "stage" - the daemon wraps every onEvent frame that way - so it is
            // folded HERE, not at the top level. Routing it to the wrong level is why the semantic
            // perception never actually rendered in the watch window before.
            if let f = StageFrame(json: payload) {
                active?.frame = f
                if !f.intent.isEmpty { active?.thinking = f.intent }
            }
        case "memory_captured":
            // The agent learned something durable about you this turn. Show it as a settled step so the
            // "I'll remember that" moment is visible here, not only later in the Memory tab.
            let text = (payload["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !text.isEmpty else { return }
            active?.steps.append(TurnStep(id: "mem-\(UUID().uuidString)", symbol: "brain",
                                          text: "Remembered: \(shortArg(text))", running: false))
        default:
            break
        }
    }

    // Replay an existing conversation as past turns (the user/assistant exchange), so opening it shows the
    // history and you can keep going. Live tool-by-tool detail belongs to turns watched live; a replayed
    // turn shows the question and the answer, which is what a returning reader wants.
    private func loadHistory() async {
        guard let result = try? await link.rpc("session.history", ["sessionId": sessionId]) else { return }
        let events = result["events"] as? [[String: Any]] ?? []
        var built: [Turn] = []
        for event in events {
            let kind = event["kind"] as? String
            let data = event["data"] as? [String: Any] ?? [:]
            guard let text = (data["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { continue }
            if kind == "user_message" {
                let turn = Turn(userText: text, running: false)
                turn.finished = true
                built.append(turn)
            } else if kind == "assistant_message" {
                if let last = built.last, last.answer.isEmpty {
                    last.answer = text
                } else {
                    let turn = Turn(userText: nil, running: false)
                    turn.answer = text
                    turn.finished = true
                    built.append(turn)
                }
            }
        }
        turns = built
    }

    private func startTicker() {
        ticker?.cancel()
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self else { return }
                if let turn = self.active, turn.running { turn.elapsed = Date().timeIntervalSince(turn.startedAt) }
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

// The SF Symbol for a tool, so each work-feed line carries a glyph that reads at a glance.
func symbolFor(_ tool: String) -> String {
    switch tool {
    case "files_search": return "magnifyingglass"
    case "files_read", "files_read_many": return "doc.text"
    case "files_write": return "square.and.pencil"
    case "files_list": return "folder"
    case "browse_read", "open_website": return "globe"
    case "browse_click", "desktop_click": return "hand.tap"
    case "browse_type", "browse_press", "desktop_type": return "keyboard"
    case "browse_scroll": return "arrow.up.arrow.down"
    case "browse_back", "browse_undo": return "arrow.uturn.backward"
    case "open_item": return "arrow.up.forward.app"
    case "add_reminder": return "checklist"
    case "add_calendar_event": return "calendar"
    case "create_note": return "note.text"
    case "draft_email": return "envelope"
    case "run_command": return "terminal"
    case "desktop_read": return "macwindow"
    case "desktop_key": return "command"
    case "clipboard_read", "clipboard_write": return "doc.on.clipboard"
    case "remember", "recall", "forget": return "brain"
    default: return "circle.dotted"
    }
}

// The current-step caption in plain language WITH the real target (from the call's own arguments), so the
// feed reads "Reading google.com", not a bare "Reading the page". Mirrors the Mac app's work-feed labels.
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
    case "desktop_click": return "Clicked"
    case "desktop_read": return "Read"
    default: return "Did"
    }
}

// The Ledger's monospaced target, from the call's own arguments (falling back to the live perception for a
// browse action), so the printed line reads "Read  google.com/flights", not a bare verb.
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

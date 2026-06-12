import SwiftUI
import Foundation
import AppKit
import UserNotifications

// TurnStep (one line in the live work feed) now lives in StepFeed.swift, enriched with a symbol, a
// specific target label, an optional verbatim detail, and a live state.

// A consent request the agent is parked on, awaiting approve or deny.
struct PendingApproval: Identifiable {
    let id = UUID()
    let callId: String
    let name: String
    let risk: String
    let summary: String
    var humanLoopReason: String? = nil
    // The exact thing being approved, shown verbatim beneath the plain-language summary when it matters
    // for trust - the shell command for run_command, so the user sees "what" as well as the agent's "why".
    var detail: String? = nil
}

// A single agent turn, updated live as frames stream in. A reference type so SwiftUI sees the
// in-place mutations (the streamed answer growing, steps appended, an approval arriving).
@MainActor
@Observable
final class AgentTurn: Identifiable {
    let id = UUID()
    let turnId: String
    /// When the turn began, so the finished work-receipt can say "Worked for Ns".
    let startedAt = Date()
    /// How long the turn took, set when it finishes (nil while running or for replayed history).
    var elapsed: TimeInterval?
    /// The retained artifact this turn was promoted into (nil until opened in the Canvas), so reopening
    /// the same turn reuses its artifact instead of creating a duplicate.
    var artifactId: String?
    /// The kind of artifact this turn produced when the agent built one directly (e.g. "comparison"),
    /// so the transcript shows the right card. Nil for a plain document promoted from the answer.
    var artifactType: String?
    var answer: String = ""
    var steps: [TurnStep] = []
    /// The agent's latest live perception while it operates a page or app (the Work Stage): the elements
    /// it sees with the acted-on one marked. Set from the `stage` event each frame, cleared when the turn
    /// settles so a finished turn shows the work-receipt, not a frozen window. Nil for a turn that never
    /// drove the browser or the desktop.
    var stage: StageFrame?
    var approval: PendingApproval?
    var finished = false
    var stopped = false
    var failure: String?

    init(turnId: String) { self.turnId = turnId }

    // When the turn ends, any step still showing as running is settled to done, so the feed never leaves
    // a row spinning if its result frame was the last thing in flight. The live Work Stage is also cleared
    // here: a finished turn collapses to its work-receipt, never a frozen perception window.
    func settleRunningSteps() {
        for index in steps.indices where steps[index].tone == .running {
            steps[index].tone = .ok
        }
        stage = nil
    }
}

enum ThreadEntry: Identifiable {
    case user(UUID, Int?, String)
    case agent(AgentTurn)

    var id: String {
        switch self {
        case .user(let id, _, _): return "u-\(id.uuidString)"
        case .agent(let turn): return "a-\(turn.id.uuidString)"
        }
    }
}

// Drives one conversation: sends messages over the daemon client and folds the live event
// stream into entries the view renders. The daemon does the thinking; this only routes frames.
@MainActor
@Observable
final class ThreadViewModel: Identifiable {
    let id = UUID()
    var title: String
    let sessionId: String
    /// A brand-new conversation (not reopened from history) shows the first screen while empty.
    /// Kept distinct from "no entries yet" so a reopened chat doesn't flash it before history loads.
    let isNew: Bool
    var entries: [ThreadEntry] = []
    var connectionError: String?
    /// True from the moment a message is sent until its turn settles (done, error, or stopped).
    /// Drives the composer's send/stop button.
    var isRunning = false
    /// How much this conversation may do on its own. Shown and changed in the composer.
    var accessLevel: AccessLevel
    /// The conversation's chosen model id, or nil to use the provider default. Shown in the composer.
    var model: String?
    /// The conversation's chosen reasoning effort ("low"/"medium"/"high"), or nil for the default.
    var effort: String?
    /// The provider kind this conversation is pinned to, or nil when it follows the active provider.
    var provider: String?
    /// The models the composer pill can offer (the daemon's catalog), loaded once on open.
    var availableModels: [ModelOption] = []
    /// Every configured provider's menu; with more than one, the pill shows provider sections.
    var modelGroups: [ModelGroup] = []
    /// The default model id, so the pill can show it before the user picks anything.
    var defaultModelId: String = ""
    /// The project this conversation is filed under (nil = loose). Shown and changed in the composer.
    var projectId: String?
    /// The projects the composer pill can file this conversation under, loaded once on open.
    var availableProjects: [Project] = []
    /// The retained artifact open in the Canvas, or nil when the conversation is full-width. Set by
    /// promoting a turn or opening one from the artifacts page; cleared when the Canvas is collapsed.
    /// The conversation stays live in the left rail while this is non-nil.
    var openArtifact: Artifact?
    /// Whether an edit is being saved (for a quiet "Saving / Saved" hint in the Canvas).
    var artifactSaving = false
    /// Bumped only when the AGENT revises the open artifact (never on the user's own typing), so the
    /// Canvas editor reseeds to the new content without ever clobbering an in-progress local edit.
    var canvasReloadToken = 0
    /// True from when the agent starts rewriting the open document (its update_artifact step) until the
    /// new version is loaded. Drives the Canvas's "Revising..." working state so it is clear the agent
    /// is at work, not just the composer's stop button.
    var artifactRevising = false
    /// A question the agent asked and is waiting on. While present, the composer becomes an answer card;
    /// answering calls chat.answer and resumes the parked turn instead of sending a new chat message.
    var question: PendingQuestion?
    var memoryScanning = false
    var memoryScanStatus: String?

    private let client: DaemonClient
    /// Set while a turn is revising the open artifact (it called update_artifact), so the done handler
    /// knows to reload the Canvas. Cleared after the reload. Avoids a needless refetch on normal turns.
    private var pendingArtifactReload = false
    private var turns: [String: AgentTurn] = [:]
    private var postedNotificationKeys: Set<String> = []
    /// Frames that arrived for a turn we have not registered yet. Events stream over SSE the instant the
    /// turn starts, which can beat the chat.send response that hands us the turnId; buffering here and
    /// replaying on registration is what makes a fast first tool call always show (the fix for the
    /// "tool calls appear inconsistently" bug). Bounded per turn so a foreign/never-claimed turn cannot grow it.
    private var pendingFrames: [String: [SSEFrame]] = [:]
    private var streamTask: Task<Void, Never>?
    private var streamReady = false
    private var readyWaiters: [CheckedContinuation<Void, Never>] = []

    init(
        title: String,
        sessionId: String,
        client: DaemonClient,
        accessLevel: AccessLevel = .ask,
        model: String? = nil,
        effort: String? = nil,
        provider: String? = nil,
        projectId: String? = nil,
        initialQuestion: PendingQuestion? = nil,
        isNew: Bool = false
    ) {
        self.title = title
        self.sessionId = sessionId
        self.client = client
        self.accessLevel = accessLevel
        self.model = model
        self.effort = effort
        self.provider = provider
        self.projectId = projectId
        self.question = initialQuestion
        self.isNew = isNew
    }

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

    func scanMemory() {
        guard !entries.isEmpty, !memoryScanning else { return }
        memoryScanning = true
        memoryScanStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryScanning = false }
            guard let result = try? await self.client.scanSessionMemories(sessionId: self.sessionId) else {
                self.memoryScanStatus = "Memory scan failed"
                return
            }
            self.memoryScanStatus = result.label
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

    // Subscribe to the session's event channel for the life of the conversation.
    func startStream() {
        guard streamTask == nil else { return }
        loadModels() // populate the composer's model pill from the daemon's catalog
        loadProjects() // populate the composer's project pill
        streamTask = Task { [weak self] in
            guard let self else { return }
            let stream = await self.client.events(sessionId: self.sessionId)
            defer { self.resumeReadyWaiters() } // never leave a pending send hanging
            do {
                for try await frame in stream {
                    self.handle(frame)
                }
            } catch {
                if !Task.isCancelled {
                    self.connectionError = friendly(error)
                    self.isRunning = false
                }
            }
        }
    }

    func stop() {
        streamTask?.cancel()
        streamTask = nil
        // No done frame can arrive on a cancelled stream, so reset the running UI here.
        isRunning = false
        for case let .agent(turn) in entries { turn.stage = nil }
    }

    // Load a past conversation so reopening shows not just what was said but what the agent DID: the
    // full work-step feed (thinking, tool calls and their results, memory) rebuilt by folding the raw
    // event log through the SAME handleStep the live stream uses, so a reopened turn matches a watched
    // one. Mirrors iOS. (Live perception frames are not persisted - they regenerate - so a replayed
    // turn has no Work Stage window, which is right since the window only shows while running.)
    func loadHistory() {
        Task { [weak self] in
            guard let self else { return }
            guard let events = try? await self.client.historyEvents(sessionId: self.sessionId), !events.isEmpty else { return }
            var built: [ThreadEntry] = []
            var current: AgentTurn?

            // The agent turn that work folds into. macOS keeps the user bubble and the agent turn as
            // separate entries, so a fresh agent turn starts after each user message (current = nil) or
            // when the log opens with the agent acting before any message. Annotated @MainActor: a nested
            // func does not inherit the enclosing Task closure's main-actor isolation, but it touches
            // main-actor state (the AgentTurn init and the turns map).
            @MainActor func turnForWork() -> AgentTurn {
                if let current { return current }
                let turn = AgentTurn(turnId: "past-\(UUID().uuidString)")
                self.turns[turn.turnId] = turn // handleStep looks the turn up by id
                built.append(.agent(turn))
                current = turn
                return turn
            }

            for event in events {
                let data = event.data
                switch event.kind {
                case "user_message":
                    guard let text = (data["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { continue }
                    built.append(.user(UUID(), event.seq, text)) // keep the seq so fork/edit work on reopen
                    current = nil
                case "assistant_message":
                    guard let text = (data["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { continue }
                    let turn = turnForWork()
                    turn.answer = turn.answer.isEmpty ? text : turn.answer + "\n\n" + text
                case "model_response", "tool_call", "tool_result", "verification", "memory_recalled", "memory_captured", "history_compacted":
                    // Fold the work exactly as the live stream does (handleStep reads {kind, data} by id).
                    let turn = turnForWork()
                    self.handleStep(turnId: turn.turnId, data: ["kind": event.kind, "data": data])
                case "error":
                    // The live stream surfaces this as the turn's failure text; replay must too, or
                    // a failed turn reads as a silent empty turn on reopen.
                    let turn = turnForWork()
                    turn.failure = (data["message"] as? String) ?? "Something went wrong."
                default:
                    break
                }
            }

            // A replayed turn is settled: finish it and settle any step left as running.
            for case let .agent(turn) in built {
                turn.finished = true
                turn.settleRunningSteps()
            }
            // handleStep may have flipped these on for a past update_artifact step; a reopened thread is
            // not actively revising, so clear them (no live "done" arrives during replay to clear them).
            self.pendingArtifactReload = false
            self.artifactRevising = false
            self.entries = built + self.entries
        }
    }

    func send(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if isNew, entries.isEmpty, isPlaceholderThreadTitle(title) {
            title = shortTitle(trimmed)
        }
        entries.append(.user(UUID(), nil, trimmed))
        isRunning = true
        Task { [weak self] in await self?.dispatchSend(trimmed) }
    }

    func forkFrom(seq: Int) async -> String? {
        guard let id = try? await client.forkSession(sourceSessionId: sessionId, upToSeq: seq) else { return nil }
        return id
    }

    func editFrom(seq: Int, text: String) async -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        guard let id = try? await client.editMessage(sourceSessionId: sessionId, userSeq: seq, text: trimmed) else { return nil }
        return id
    }

    // Like send, but first persists this conversation's chosen (non-default) access + model, so a
    // turn started from an entry composer (Today or the first screen) already honors what was picked
    // there. Writing the config events before the send means the first turn reads them from the log.
    func sendInitial(_ text: String) {
        entries.append(.user(UUID(), nil, text))
        isRunning = true
        Task { [weak self] in
            guard let self else { return }
            if self.accessLevel != .ask {
                try? await self.client.setAccess(sessionId: self.sessionId, level: self.accessLevel.rawValue)
            }
            if let chosen = self.model {
                try? await self.client.setModel(
                    sessionId: self.sessionId, model: chosen, effort: self.effort, provider: self.provider
                )
            }
            if let pid = self.projectId {
                try? await self.client.assignSession(sessionId: self.sessionId, projectId: pid)
            }
            await self.dispatchSend(text)
        }
    }

    // Subscribe-then-send, shared by both entry points. Subscribing before sending guarantees no
    // early frames are missed; a failure surfaces as the connection error rather than a hang.
    private func dispatchSend(_ text: String) async {
        await awaitReady()
        do {
            // Pass the open Canvas document so a rail message like "make it warmer" rewrites it in place.
            let result = try await client.send(sessionId: sessionId, text: text, artifactId: openArtifact?.id)
            if let turnId = result.turnId {
                let turn = AgentTurn(turnId: turnId)
                turns[turnId] = turn
                entries.append(.agent(turn))
                flushPending(turnId) // replay any frames that beat the send response here
            }
        } catch {
            connectionError = friendly(error)
            isRunning = false
        }
    }

    // Stop the running turn. The daemon aborts it between steps (and denies any approval it is
    // parked on) and emits a final done frame, which is what clears isRunning. We deliberately do
    // NOT clear it here: the turn keeps running until the daemon actually unwinds (a browse step
    // can take a moment), so the button stays a stop button until it has genuinely stopped, rather
    // than flipping back to send while the agent is still working.
    func cancel() {
        guard isRunning else { return }
        Task { [weak self] in
            guard let self else { return }
            try? await self.client.cancel(sessionId: self.sessionId)
        }
    }

    func respond(to approval: PendingApproval, approved: Bool) {
        for case let .agent(turn) in entries where turn.approval?.id == approval.id {
            turn.approval = nil
        }
        Task { [weak self] in
            try? await self?.client.approve(callId: approval.callId, approved: approved)
        }
    }

    func answer(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let pending = question, !trimmed.isEmpty else { return }
        Task { [weak self] in
            guard let self else { return }
            let ok = (try? await self.client.answer(callId: pending.id, answer: trimmed)) ?? false
            if ok, self.question?.id == pending.id {
                self.question = nil
            }
        }
    }

    // A title for an artifact promoted from this conversation: the conversation's title, or a plain
    // fallback for an untitled new chat.
    private func artifactTitle() -> String {
        let trimmed = title.trimmingCharacters(in: .whitespaces)
        return (trimmed.isEmpty || trimmed == "New conversation") ? "Document" : trimmed
    }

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

    private func handle(_ frame: SSEFrame) {
        // The ready handshake is global (no turn) and unblocks the first send.
        if frame.event == "ready" { markReady(); return }
        let data = frame.data
        let turnId = data["turnId"] as? String
        if frame.event == "question_request" {
            if let pending = PendingQuestion(json: data, fallbackSessionId: sessionId) {
                question = pending
                postNotificationOnce(
                    key: "question-\(pending.id)",
                    title: "Wotann has a question",
                    body: shortFeedText(pending.question),
                    subtitle: notificationThreadTitle
                )
            }
        }
        // A frame for a turn we have not registered yet: stash it and replay the moment the turn is
        // registered (flushPending), so a fast first tool call is never dropped on the send/SSE race.
        if let turnId, turns[turnId] == nil {
            buffer(turnId, frame)
            return
        }
        switch frame.event {
        case "delta":
            if let turn = turn(turnId), let text = data["text"] as? String {
                turn.answer += text
            }
        case "approval_request":
            if let turn = turn(turnId), let callId = data["callId"] as? String {
                turn.approval = PendingApproval(
                    callId: callId,
                    name: data["name"] as? String ?? "action",
                    risk: data["risk"] as? String ?? "caution",
                    summary: approvalSummary(data),
                    humanLoopReason: data["humanLoopReason"] as? String,
                    detail: approvalDetail(data)
                )
                postNotificationOnce(
                    key: "approval-\(callId)",
                    title: "Wotann needs approval",
                    body: shortFeedText(turn.approval?.summary ?? "Review the next step."),
                    subtitle: notificationThreadTitle
                )
            }
        case "question_request":
            question = PendingQuestion(json: data, fallbackSessionId: sessionId)
        case "event":
            handleStep(turnId: turnId, data: data)
        case "done":
            if question?.turnId == turnId || turnId == nil { question = nil }
            if let turn = turn(turnId) {
                turn.finished = true
                turn.elapsed = Date().timeIntervalSince(turn.startedAt)
                turn.settleRunningSteps()
                if (data["stopped"] as? Bool) == true { turn.stopped = true }
                // A turn can settle un-ok without ever streaming an answer (e.g. the model rejects
                // the request: the driver returns the error as the reply, not a stream). Surface
                // that reply so the failure is visible, never an empty bubble.
                if turn.answer.isEmpty, turn.failure == nil,
                   (data["ok"] as? Bool) == false,
                   let reply = data["reply"] as? String, !reply.isEmpty {
                    turn.failure = reply
                }
                if !turn.stopped {
                    let body = turn.failure ?? (turn.answer.isEmpty ? "Ready for your next step." : shortFeedText(turn.answer))
                    postNotificationOnce(
                        key: "done-\(turn.turnId)",
                        title: turn.failure == nil ? "Wotann finished" : "Wotann needs a look",
                        body: body,
                        subtitle: notificationThreadTitle
                    )
                }
            }
            isRunning = false
            // The agent revised the open document this turn: reload the Canvas to show the new version.
            if pendingArtifactReload {
                pendingArtifactReload = false
                reloadOpenArtifact()
            }
        case "error":
            if question?.turnId == turnId || turnId == nil { question = nil }
            if let turn = turn(turnId) {
                turn.failure = data["message"] as? String ?? "Something went wrong."
                turn.stage = nil // a failed turn collapses to its receipt, never a frozen Work Stage
                postNotificationOnce(
                    key: "error-\(turn.turnId)",
                    title: "Wotann hit a snag",
                    body: shortFeedText(turn.failure ?? "Something went wrong."),
                    subtitle: notificationThreadTitle
                )
            }
            isRunning = false
            // If a revise was mid-flight, reload (it may have saved before the error) and end the
            // working state, so the Canvas never stays stuck on "Revising...".
            if pendingArtifactReload {
                pendingArtifactReload = false
                reloadOpenArtifact()
            } else {
                artifactRevising = false
            }
        default:
            break
        }
    }

    // Stash a frame for a not-yet-registered turn, bounded so a turn we never claim cannot grow it forever.
    private func buffer(_ turnId: String, _ frame: SSEFrame) {
        var frames = pendingFrames[turnId] ?? []
        frames.append(frame)
        if frames.count > 1000 { frames.removeFirst(frames.count - 1000) }
        pendingFrames[turnId] = frames
    }

    // Replay buffered frames once the turn is registered, in arrival order, then drop the buffer.
    private func flushPending(_ turnId: String) {
        guard let frames = pendingFrames.removeValue(forKey: turnId) else { return }
        for frame in frames { handle(frame) }
    }

    // Fold one streamed step frame into the turn's live work feed, so EVERY tool call, its result, and
    // the agent's thinking between actions is visible (the addictive "watch it work" feed). The daemon
    // already emits all of these tagged with the turnId; this surfaces them instead of only tool_call.
    private func handleStep(turnId: String?, data: [String: Any]) {
        guard let turn = turn(turnId) else { return }
        let kind = data["kind"] as? String ?? ""
        let payload = data["data"] as? [String: Any] ?? [:]
        switch kind {
        case "delta_reset":
            if !turn.answer.isEmpty { turn.answer = "" }
        case "model_response":
            // Narration emitted alongside tool calls is the agent thinking out loud before it acts: show
            // it as a thinking line, and clear it from the streamed answer so the final reply stays clean
            // (the narration lives in the feed now). A response with no tool calls is the final answer,
            // left untouched so it renders as the reply.
            let calls = payload["toolCalls"] as? [[String: Any]] ?? []
            guard !calls.isEmpty else { return }
            let content = (payload["content"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !content.isEmpty { turn.steps.append(thinkingStep(content)) }
            if !turn.answer.isEmpty { turn.answer = "" }
        case "stage":
            // The agent's live perception while it operates a page or app: re-render it as the inline Work
            // Stage (the elements it sees, the acted-on one ringed, the clay cursor on it). The daemon
            // streams a frame on every browser and desktop computer-use action; this is where "watch your
            // agent operate your machine" finally shows on the Mac. Telemetry only - never persisted.
            if let frame = StageFrame(json: payload) { turn.stage = frame }
        case "tool_call":
            guard let name = payload["name"] as? String else { return }
            let args = payload["arguments"] as? [String: Any] ?? [:]
            turn.steps.append(toolCallStep(name: name, args: args, callId: payload["id"] as? String))
            // The agent is rewriting the open document; show the Canvas working state and reload on settle.
            if name == "update_artifact" {
                pendingArtifactReload = true
                artifactRevising = true
            }
        case "tool_result":
            // Flip the matching step from running to its settled state, so the feed shows success/failure.
            let ok = payload["ok"] as? Bool ?? true
            if let callId = payload["id"] as? String,
               let idx = turn.steps.lastIndex(where: { $0.callId == callId }) {
                turn.steps[idx].tone = ok ? .ok : .failed
                let result = payload["data"] as? [String: Any]
                if turn.steps[idx].toolName == "browse_execute", let result {
                    let receipt = browserPlanReceipt(result)
                    turn.steps[idx].browserPlan = receipt
                    turn.steps[idx].detail = receipt?.summary
                } else if turn.steps[idx].toolName == "desktop_execute", let result, let detail = desktopExecuteStepDetail(result) {
                    turn.steps[idx].detail = detail
                } else if let result, let detail = browserPromptInjectionStepDetail(result) {
                    turn.steps[idx].detail = detail
                }
            }
            // A structured artifact (e.g. a comparison) rides in the result data: tie it to the turn so
            // the transcript shows a card that opens it in the Canvas.
            if let result = payload["data"] as? [String: Any],
               let artifactId = result["artifactId"] as? String, let type = result["type"] as? String {
                turn.artifactId = artifactId
                turn.artifactType = type
            }
        case "retry":
            let attempt = payload["attempt"] as? Int ?? 0
            let of = payload["of"] as? Int ?? 0
            turn.steps.append(noteStep(symbol: "arrow.clockwise", text: "Retrying the model (\(attempt) of \(of))"))
        case "verification":
            let grade = payload["evidenceGrade"] as? String
            let label = payload["evidenceLabel"] as? String
            let verified = grade == nil && (payload["verdict"] as? String) == "verified"
            let symbol: String
            let tone: StepTone
            switch grade {
            case "strong":
                symbol = "checkmark.seal"
                tone = .ok
            case "partial":
                symbol = "checkmark.seal"
                tone = .note
            case "thin":
                symbol = "questionmark.circle"
                tone = .note
            case "conflict":
                symbol = "exclamationmark.triangle"
                tone = .failed
            default:
                symbol = verified ? "checkmark.seal" : "questionmark.circle"
                tone = verified ? .ok : .note
            }
            turn.steps.append(noteStep(
                symbol: symbol,
                text: label ?? (verified ? "Checked its own work" : "Could not fully verify"),
                tone: tone))
        case "approval":
            let approved = (payload["decision"] as? String) == "approve"
            turn.steps.append(noteStep(
                symbol: approved ? "checkmark.shield" : "xmark.shield",
                text: approved ? "You approved" : "You declined"))
        case "memory_recalled":
            // The always-on profile block rides every turn; announcing it each run reads as a glitch.
            // Only message-relevant recall earns a feed row; ambient profile stays in the Memory tab.
            let memories = payload["memories"] as? [[String: Any]] ?? []
            let recalled = memories.filter { memoryEntryIsRecall($0) }
            let relevantTotal = payload["relevantCount"] as? Int ?? recalled.count
            guard relevantTotal > 0, let first = (recalled.first?["text"] as? String)?
                .trimmingCharacters(in: .whitespacesAndNewlines), !first.isEmpty else { return }
            let text = relevantTotal == 1
                ? "Recalled: \(shortFeedText(first))"
                : "Recalled \(relevantTotal) memories, including \(shortFeedText(first))"
            turn.steps.append(noteStep(
                symbol: "bookmark",
                text: text,
                detail: memoryRecallStepDetail(payload: payload, memories: recalled, total: relevantTotal)))
        case "memory_captured":
            let text = (payload["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let label = text.isEmpty ? "Saved something to memory" : "Remembered: \(shortFeedText(text))"
            turn.steps.append(noteStep(symbol: "bookmark", text: label))
        case "history_compacted":
            let dropped = payload["droppedSteps"] as? Int ?? 0
            guard dropped > 0 else { return }
            turn.steps.append(noteStep(
                symbol: "rectangle.compress.vertical",
                text: "Compacted \(dropped) repetitive perception \(dropped == 1 ? "step" : "steps")"))
        case "user_message":
            // Stamp the optimistic user bubble with the durable log seq the daemon just assigned, so
            // Fork-from-here / Edit-and-resend (both need a seq) work on the live message right away,
            // not only after the thread is closed and reopened. The bubble for this turn is the user
            // entry just before the turn's agent entry (send appends the bubble, dispatchSend the turn).
            guard let seq = payload["seq"] as? Int,
                  let agentIdx = entries.firstIndex(where: {
                      if case .agent(let t) = $0 { return t.turnId == turn.turnId }
                      return false
                  }) else { return }
            for i in stride(from: agentIdx - 1, through: 0, by: -1) {
                if case .user(let uid, let existing, let text) = entries[i] {
                    if existing == nil { entries[i] = .user(uid, seq, text) }
                    break
                }
            }
        default:
            break
        }
    }

    // Re-fetch the open artifact after the agent revised it, then bump the reload token so the Canvas
    // editor reseeds to the new content (the token, not a content-diff, so a user's own typing is safe).
    private func reloadOpenArtifact() {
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

    private func turn(_ id: String?) -> AgentTurn? {
        guard let id else { return nil }
        return turns[id]
    }

    private func markReady() {
        streamReady = true
        resumeReadyWaiters()
    }

    private func resumeReadyWaiters() {
        let waiters = readyWaiters
        readyWaiters = []
        for waiter in waiters { waiter.resume() }
    }

    private func awaitReady() async {
        if streamReady { return }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            readyWaiters.append(continuation)
        }
    }

    private var notificationThreadTitle: String {
        let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return isPlaceholderThreadTitle(clean) ? "" : shortFeedText(clean)
    }

    private func postNotificationOnce(key: String, title: String, body: String, subtitle: String = "") {
        guard postedNotificationKeys.insert(key).inserted else { return }
        guard !NSApp.isActive else { return }
        let cleanBody = body.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanSubtitle = subtitle.trimmingCharacters(in: .whitespacesAndNewlines)
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            if !cleanSubtitle.isEmpty { content.subtitle = cleanSubtitle }
            if !cleanBody.isEmpty { content.body = cleanBody }
            content.sound = .default
            let request = UNNotificationRequest(
                identifier: "wotann-\(key)-\(UUID().uuidString)",
                content: content,
                trigger: nil
            )
            UNUserNotificationCenter.current().add(request)
        }
    }
}

private func stepLabel(for tool: String) -> String {
    switch tool {
    case "files_search": return "Searching your files"
    case "files_read", "files_read_many": return "Reading a file"
    case "files_write": return "Writing a file"
    case "files_restore": return "Undoing a change"
    case "browse_read": return "Reading a web page"
    case "browse_find_text": return "Finding page text"
    case "browse_hover": return "Hovering on a page"
    case "browse_click": return "Clicking on a page"
    case "browse_type", "browse_fill_form", "browse_press": return "Filling in a form"
    case "browse_select": return "Choosing a page option"
    case "browse_upload_file": return "Uploading a file"
    case "browse_download_file": return "Downloading a file"
    case "browse_execute": return "Running and verifying a web plan"
    case "browse_scroll": return "Scrolling the page"
    case "browse_back", "browse_undo": return "Returning the page"
    case "remember", "recall", "forget": return "Updating its memory"
    case "update_artifact": return "Revising the document"
    case "make_admin_case": return "Building an admin case"
    case "open_item": return "Opening it on your Mac"
    case "add_reminder": return "Adding a reminder"
    case "add_calendar_event": return "Adding a calendar event"
    case "create_note": return "Making a note"
    case "draft_email": return "Drafting an email"
    case "run_command": return "Running a command"
    case "mcp_servers_list": return "Finding MCP servers"
    case "mcp_server_read": return "Reading MCP config"
    case "mcp_server_tools_probe": return "Checking MCP tools"
    case "mcp_server_tool_call": return "Calling an MCP tool"
    case "desktop_context": return "Checking current Mac context"
    case "desktop_read": return "Reading the screen"
    case "desktop_list_controls": return "Listing screen controls"
    case "desktop_focus_window": return "Focusing a window"
    case "desktop_close_window": return "Closing a window"
    case "desktop_screenshot": return "Capturing the screen"
    case "desktop_wait_for": return "Waiting for the screen"
    case "desktop_click", "desktop_click_point": return "Clicking on the screen"
    case "desktop_double_click_point": return "Double-clicking on the screen"
    case "desktop_right_click_point": return "Right-clicking on the screen"
    case "desktop_drag_point": return "Dragging on the screen"
    case "desktop_execute": return "Running a Mac app plan"
    case "desktop_type", "desktop_key": return "Typing on the screen"
    case "desktop_set_value": return "Setting a screen field"
    case "desktop_shortcut": return "Pressing a shortcut"
    case "desktop_scroll": return "Scrolling the screen"
    case "clipboard_read": return "Reading the clipboard"
    case "clipboard_write": return "Copying to the clipboard"
    case "finder_selection": return "Reading Finder selection"
    case "finder_open_selection": return "Opening Finder selection"
    case "spotlight_search": return "Searching your Mac"
    case "reveal_in_finder": return "Showing it in Finder"
    default: return "Working (\(tool))"
    }
}

private func browserPromptInjectionStepDetail(_ data: [String: Any]) -> String? {
    guard let warnings = data["promptInjectionWarnings"] as? [String], !warnings.isEmpty else { return nil }
    let labels = warnings.prefix(3).map(browserPromptInjectionLabel).joined(separator: ", ")
    return "Ignored page instructions: \(labels)"
}

private func desktopExecuteStepDetail(_ data: [String: Any]) -> String? {
    if let plans = data["suggestedPlans"] as? [[String: Any]], let first = plans.first {
        let title = (first["title"] as? String) ?? (first["intent"] as? String) ?? "native plan"
        let missing = (first["missing"] as? [String] ?? []).filter { !$0.isEmpty }
        let missingText = missing.isEmpty ? "" : " with \(missing.joined(separator: ", "))"
        let more = plans.count > 1 ? " + \(plans.count - 1) more" : ""
        return "Try next: run \(shortFeedText(title))\(missingText)\(more)"
    }
    guard let actions = data["suggestedActions"] as? [[String: Any]], let first = actions.first else { return nil }
    let tool = first["tool"] as? String ?? "desktop action"
    let args = first["arguments"] as? [String: Any] ?? [:]
    let source = first["source"] as? [String: Any] ?? [:]
    let target = (args["title"] as? String) ?? (source["name"] as? String) ?? (args["role"] as? String) ?? "screen control"
    let label: String
    switch tool {
    case "desktop_set_value": label = "set \(shortFeedText(target))"
    case "desktop_click": label = "click \(shortFeedText(target))"
    case "desktop_screenshot": label = "inspect the screen"
    default: label = tool.replacingOccurrences(of: "_", with: " ")
    }
    let app = (args["app"] as? String).map { " in \(shortFeedText($0))" } ?? ""
    let missing = (first["missing"] as? [String] ?? []).filter { !$0.isEmpty }
    let missingText = missing.isEmpty ? "" : " with \(missing.joined(separator: ", "))"
    let more = actions.count > 1 ? " + \(actions.count - 1) more" : ""
    return "Try next: \(label)\(app)\(missingText)\(more)"
}

private func browserPromptInjectionLabel(_ raw: String) -> String {
    switch raw {
    case "ignore-prior-instructions": return "rule override"
    case "system-prompt-request": return "hidden prompt request"
    case "secret-exfiltration": return "secret request"
    case "tool-hijack": return "approval bypass"
    default: return raw.replacingOccurrences(of: "-", with: " ")
    }
}

// The plain-language intent for a native-app action - shown on the consent card and the Needs-you card
// so the user sees exactly what will happen ("Add a reminder: buy milk"), never just a tool name. The
// args come straight from the approval frame. Returns nil for tools that are not native-app actions.
func nativeActionSummary(_ name: String, _ args: [String: Any]) -> String? {
    func text(_ key: String) -> String? {
        guard let value = args[key] as? String, !value.isEmpty else { return nil }
        return value
    }
    switch name {
    case "add_reminder":
        let what = text("text") ?? "a reminder"
        if let due = text("due") { return "Add a reminder: \(what) (due \(due))" }
        return "Add a reminder: \(what)"
    case "add_calendar_event":
        let title = text("title") ?? "an event"
        if let start = text("start") { return "Add a calendar event: \(title) on \(start)" }
        return "Add a calendar event: \(title)"
    case "create_note":
        let label = text("title") ?? text("body") ?? "a note"
        return "Make a note: \(firstLine(label))"
    case "draft_email":
        let to = text("to") ?? "someone"
        if let subject = text("subject") { return "Draft an email to \(to): \(subject)" }
        return "Draft an email to \(to)"
    case "run_command":
        // The plain-language intent the agent must supply; the exact command shows underneath on the card.
        let purpose = text("purpose") ?? "Run a command"
        let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
        guard !secretEnv.isEmpty else { return purpose }
        return "\(purpose) using env \(secretEnv.joined(separator: ", "))"
    case "desktop_read":
        if let app = text("app") { return "Read what is on your screen in \(app)" }
        return "Read what is on your screen"
    case "desktop_context":
        return "Check which Mac app and window are currently in front"
    case "desktop_list_controls":
        if let app = text("app") { return "List actionable controls in \(app)" }
        return "List actionable controls on your screen"
    case "desktop_focus_window":
        let app = text("app") ?? "an app"
        if let title = text("title") { return "Bring \(app) window \(title) forward" }
        return "Bring \(app) forward"
    case "desktop_close_window":
        let app = text("app") ?? "the frontmost app"
        if let title = text("title") { return "Close \(app) window \(title)" }
        return "Close \(app) window"
    case "desktop_screenshot":
        return "Capture your screen as an image"
    case "desktop_wait_for":
        return "Wait for \(text("text") ?? text("title") ?? text("role") ?? "a control") on the screen"
    case "desktop_click":
        return "Click \(text("title") ?? text("role") ?? "an element") on the screen"
    case "desktop_click_point":
        return "Click a point from the screen image"
    case "desktop_double_click_point":
        return "Double-click a point from the screen image"
    case "desktop_right_click_point":
        return "Right-click a point from the screen image"
    case "desktop_drag_point":
        return "Drag between two points on the screen"
    case "desktop_execute":
        return "Run a Mac app plan: \(firstLine(text("intent") ?? "desktop task"))"
    case "desktop_type":
        if (args["sensitive"] as? Bool) == true { return "Type sensitive text on the screen" }
        if let typed = text("text") { return "Type on the screen: \(firstLine(typed))" }
        return "Type on the screen"
    case "desktop_set_value":
        let field = text("title") ?? text("role") ?? "a field"
        if (args["sensitive"] as? Bool) == true { return "Set sensitive text in \(field) on the screen" }
        if let value = text("value") { return "Set \(field) on the screen: \(firstLine(value))" }
        return "Set \(field) on the screen"
    case "desktop_key":
        return "Press the \(text("key") ?? "a") key"
    case "desktop_shortcut":
        return "Press \(shortcutSummary(args))"
    case "desktop_scroll":
        return "Scroll \(text("direction") ?? "down") on the screen"
    case "clipboard_read":
        return "Read your clipboard"
    case "clipboard_write":
        return "Copy to your clipboard"
    case "finder_selection":
        return "Read Finder selection"
    case "finder_open_selection":
        return "Open Finder selection"
    case "spotlight_search":
        if let query = text("query") { return "Search your Mac for \(firstLine(query))" }
        return "Search your Mac"
    default:
        return nil
    }
}

// The first line of a possibly-multi-line string, for a one-line consent label (the UI truncates width).
func firstLine(_ s: String) -> String {
    String(s.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? Substring(s))
}

private func shortFeedText(_ s: String) -> String {
    let one = firstLine(s).trimmingCharacters(in: .whitespacesAndNewlines)
    return one.count > 46 ? String(one.prefix(46)) + "\u{2026}" : one
}

// Origin arrives from current daemons; older events fall back to kind (fact/episode = recall).
func memoryEntryIsRecall(_ memory: [String: Any]) -> Bool {
    if let origin = memory["origin"] as? String { return origin == "recall" }
    let kind = (memory["kind"] as? String) ?? ""
    return kind == "fact" || kind == "episode"
}

private func memoryRecallStepDetail(payload: [String: Any], memories: [[String: Any]], total: Int) -> String? {
    func count(_ key: String) -> Int {
        guard let value = payload[key] as? Int else { return 0 }
        return max(0, value)
    }

    let profile = count("profileCount")
    let relevant = count("relevantCount")
    let omitted = count("omittedCount")
    let shown = min(memories.count, max(0, total))
    var facts: [String] = []
    if profile > 0 { facts.append("profile \(profile)") }
    if relevant > 0 { facts.append("related \(relevant)") }
    if total > 1 { facts.append(omitted > 0 ? "showing \(shown)/\(total)" : "showing \(shown)") }
    if omitted > 0, total <= 1 { facts.append("\(omitted) not shown") }

    let also = memories.dropFirst().prefix(2).compactMap { memory -> String? in
        guard let text = memory["text"] as? String else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : shortFeedText(trimmed)
    }

    let firstLine = facts.joined(separator: " · ")
    let secondLine = also.isEmpty ? "" : "also: \(also.joined(separator: "; "))"
    if firstLine.isEmpty { return secondLine.isEmpty ? nil : secondLine }
    return secondLine.isEmpty ? firstLine : "\(firstLine)\n\(secondLine)"
}

private func isPlaceholderThreadTitle(_ title: String) -> Bool {
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return clean.isEmpty || clean == "new conversation" || clean == "untitled" || clean == "(untitled)"
}

// What an open_item call is opening, for the consent card: "<target> in <app>", "<app>", or "<target>".
func openTarget(_ args: [String: Any]) -> String {
    let target = args["target"] as? String
    let app = args["app"] as? String
    if let target, let app { return "\(target) in \(app)" }
    return app ?? target ?? "an item"
}

private func approvalSummary(_ data: [String: Any]) -> String {
    let name = data["name"] as? String ?? "do something"
    let args = data["arguments"] as? [String: Any] ?? [:]
    if name == "open_website", let host = args["host"] as? String {
        return "Open \(host)"
    }
    if name == "open_item" {
        return "Open \(openTarget(args))"
    }
    if let native = nativeActionSummary(name, args) {
        return native
    }
    if let path = args["path"] as? String {
        return "\(stepLabel(for: name).lowercased()): \(path)"
    }
    return stepLabel(for: name)
}

// The exact payload to show verbatim under the consent summary when seeing it matters for trust: the
// shell command for run_command, so the user approves the real "what", not just the agent's stated "why".
private func approvalDetail(_ data: [String: Any]) -> String? {
    let name = data["name"] as? String ?? ""
    let args = data["arguments"] as? [String: Any] ?? [:]
    if name == "run_command", let command = args["command"] as? String, !command.isEmpty {
        let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
        guard !secretEnv.isEmpty else { return command }
        return "\(command)\nEnv: \(secretEnv.joined(separator: ", "))"
    }
    return nil
}

private func friendly(_ error: Error) -> String {
    if let daemon = error as? DaemonError {
        switch daemon {
        case .http(let code): return "The daemon answered with status \(code)."
        case .rpc(let message): return message
        case .badResponse: return "The daemon sent something unexpected."
        }
    }
    return "Could not reach the daemon. Is it running (`bun run daemon`)?"
}

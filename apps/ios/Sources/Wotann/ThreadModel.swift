import SwiftUI
import Foundation
import UIKit

struct ChatImageAttachment: Identifiable, Equatable, Sendable {
    let id = UUID()
    let imageUrl: String
    let byteCount: Int
    let detail = "auto"

    var label: String {
        let mb = Double(byteCount) / 1_000_000.0
        if mb >= 0.1 { return String(format: "Image %.1f MB", mb) }
        return "Image"
    }

    var rpcValue: [String: Any] {
        ["imageUrl": imageUrl, "detail": detail]
    }
}

struct ChatFileAttachment: Identifiable, Equatable, Sendable {
    let id = UUID()
    let name: String
    let mimeType: String?
    let text: String

    var label: String {
        let clean = name.isEmpty ? "File" : name
        return clean.count > 28 ? "\(clean.prefix(24))..." : clean
    }

    var detail: String {
        "\(text.count) chars"
    }

    var rpcValue: [String: Any] {
        var value: [String: Any] = ["name": name, "text": text]
        if let mimeType { value["mimeType"] = mimeType }
        return value
    }
}

// The conversation with your Mac, as one thread. It subscribes to the session's live event stream and
// folds every frame into an ordered list of turns: your message, then the agent's response (the work it
// does, what it perceives while operating your computer, and its answer). The Mac holds the brain; this
// only routes frames and sends, the iOS counterpart of the Mac app's ThreadViewModel. Everything that
// used to be three screens (hand off, watch, the ledger) is one turn in this thread now.

// Whether a feed line is the agent thinking out loud (its narration before it acts), an action it took
// (a tool call), or a note (something it chose to remember). The thread draws the three differently so a
// reader can tell thinking from doing from the result. (#142)
enum StepKind: Equatable { case thought, action, note }

// One line of the agent's visible work within a turn: a tool call rendered in plain language with its
// real target, a thought it narrated, or a note. `running` flips to done on its result.
struct TurnStep: Identifiable, Equatable {
    let id: String
    var symbol: String
    var text: String
    var running: Bool
    var kind: StepKind = .action
    var detail: String? = nil
    var browserPlan: BrowserPlanReceipt? = nil
    var toolName: String? = nil
}

// A narrow, stage-only projection of the active turn. The full step ledger can carry receipts, browser
// plans, and other trust detail; the live Watch card only needs the current text/glyph/run state. Keeping
// this cached avoids invalidating the keyboard-adjacent live surface for every detail mutation in `steps`.
struct LiveStageTurnState: Equatable {
    var thinking = ""
    var steps: [TurnStep] = []
    var pocketStep: String?
    var pocketSymbol = "sparkles"
    var actionStepCount = 0
}

private enum StreamCadence {
    // Keep live output feeling immediate while preventing token/frame bursts from driving SwiftUI at
    // display-refresh speed on device. The user still sees several updates per second; the conversation
    // tree does much less repeated layout work.
    static let answerFlushNs: UInt64 = 130_000_000
    static let stageFlushNs: UInt64 = 220_000_000
}

// One exchange: your message and the agent's response to it. A class so streamed deltas mutate in place
// and SwiftUI updates just this turn, not the whole thread, on every token.
@MainActor
@Observable
final class Turn: Identifiable {
    let id = UUID()
    // The daemon's id for this turn, set when chat.send returns. Every live frame is tagged with it, so
    // frames route to THIS turn instead of always to the latest one - the fix for messages landing on
    // the wrong turn (or vanishing) when a second message is queued while one is running. (#142)
    var turnId: String?
    var userSeq: Int?
    let userText: String?          // the message that began this turn (nil for a loaded standalone reply)
    var steps: [TurnStep] = []     // the see-everything feed
    var thinking = ""              // the agent's latest narration before it acts (the live caption)
    var answer = ""                // the streamed reply, rendered as markdown
    var answerScrollBucket = 0     // coarse follow signal; keeps parent scroll work off token cadence
    var liveStageRevision = 0      // coarse Watch-card/scroll signal; avoids observing the full step array
    var frame: StageFrame?         // a live perception frame: the inline Work Stage (computer-use)
    var ledger: [LedgerLine] = []  // the typeset actions, the trust receipt
    var actionStepCount = 0
    var artifactId: String?        // a document this turn produced (a comparison) or was promoted into
    var artifactType: String?      // its kind (e.g. "comparison"), so the card and Canvas read right
    let userImageCount: Int
    let userAttachmentCount: Int
    var running: Bool
    var finished = false
    var failure: String?
    let startedAt = Date()
    @ObservationIgnored var pendingAnswerDelta = ""
    @ObservationIgnored var answerFlushTask: Task<Void, Never>?
    @ObservationIgnored var pendingStageFrame: StageFrame?
    @ObservationIgnored var stageFlushTask: Task<Void, Never>?
    @ObservationIgnored var liveStageState = LiveStageTurnState()

    init(userText: String?, imageCount: Int = 0, attachmentCount: Int = 0, userSeq: Int? = nil, running: Bool) {
        self.userText = userText
        self.userImageCount = imageCount
        self.userAttachmentCount = attachmentCount
        self.userSeq = userSeq
        self.running = running
    }
}

private extension Turn {
    func refreshLiveStageState() {
        let next = LiveStageTurnState(
            thinking: thinking,
            steps: steps.suffix(4).map(Self.stageStep),
            pocketStep: Self.pocketStep(steps: steps, thinking: thinking),
            pocketSymbol: Self.pocketSymbol(steps: steps),
            actionStepCount: actionStepCount
        )
        guard liveStageState != next else { return }
        liveStageState = next
        liveStageRevision = liveStageRevision == Int.max ? 0 : liveStageRevision + 1
    }

    private static func stageStep(_ step: TurnStep) -> TurnStep {
        TurnStep(
            id: step.id,
            symbol: step.symbol,
            text: step.text,
            running: step.running,
            kind: step.kind
        )
    }

    private static func pocketStep(steps: [TurnStep], thinking: String) -> String? {
        if let step = steps.reversed().first(where: { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
            return step.text
        }
        let clean = thinking.trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? nil : clean
    }

    private static func pocketSymbol(steps: [TurnStep]) -> String {
        guard let step = steps.reversed().first(where: { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else {
            return "sparkles"
        }
        return step.symbol.isEmpty ? "sparkles" : step.symbol
    }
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
    // The Canvas: the artifact open full-screen, whether the agent is rewriting it right now, and the id
    // whose content to reload once a revise turn settles (so the Canvas reseeds to the agent's new version).
    var openArtifact: Artifact?
    var artifactRevising = false
    private var reloadArtifactId: String?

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
                EffortChoice(value: "xhigh", label: "Extra High"),
            ],
            isDefault: true
        )
    ]

    // The conversation's permissions and model, settable from the composer (before the first message or
    // mid-thread). Set via session.access / session.model; the daemon persists them on the session log.
    var accessLevel: String
    var modelId: String?
    var effort: String?
    /// The provider kind this conversation is pinned to, or nil when it follows the active provider.
    var providerKind: String?
    var projectId: String?
    var models: [ModelChoice] = ThreadModel.fallbackModels
    /// Every configured provider's menu; with more than one, the pill shows provider sections.
    var modelGroups: [ModelGroupChoice] = []
    var memoryScanning = false
    var memoryScanStatus: String?

    private var streamTask: Task<Void, Never>?
    private var ready = false
    private var readyWaiters: [CheckedContinuation<Void, Never>] = []
    private var lastSeq: Int?
    private var initialConfigPersisted = false
    @ObservationIgnored private var locallyGeneratedTitle: String?
    @ObservationIgnored private var titleRefreshTask: Task<Void, Never>?
    // Frames for a turn can arrive before chat.send returns that turn's id (the daemon starts the turn
    // the instant it is queued, which can beat the RPC response). They are buffered here by turnId and
    // replayed the moment the turn registers, so nothing is dropped or misrouted. (#142)
    private var pendingFrames: [String: [SSEFrame]] = [:]

    init(sessionId: String, title: String, link: HomeLink, initialText: String? = nil, seedText: String = "",
         accessLevel: String = "ask", modelId: String? = nil, effort: String? = nil,
         providerKind: String? = nil, projectId: String? = nil, pendingQuestion: PendingQuestion? = nil,
         isNew: Bool) {
        self.sessionId = sessionId
        self.title = title
        self.link = link
        self.initialText = initialText
        self.seedText = seedText
        self.accessLevel = accessLevel
        self.modelId = modelId
        self.effort = effort
        self.providerKind = providerKind
        self.projectId = projectId
        self.isNew = isNew
        self.question = pendingQuestion
    }

    // The latest turn. Now a FALLBACK target only: a frame that carries no turnId (just the ready
    // handshake) and the mid-turn link-drop path use it; every tagged frame routes by turnId instead. (#142)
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
        if let initialText, !initialText.isEmpty { send(initialText) }
    }

    func stop() {
        streamTask?.cancel(); streamTask = nil
        titleRefreshTask?.cancel(); titleRefreshTask = nil
    }

    // Send a message: starts a new turn and dispatches it on the session. This is the one entry point for
    // everything the user types: the first task, a reply, a clarification, or steering mid-task; the agent
    // has the whole thread as context, so there is no separate "reply" or "steer" path anymore.
    func send(_ text: String, artifactId: String? = nil, images: [ChatImageAttachment] = [], attachments: [ChatFileAttachment] = []) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if turns.isEmpty, isNew, isPlaceholderThreadTitle(title) {
            let generated = shortTitle(trimmed)
            title = generated
            locallyGeneratedTitle = generated
        }
        let turn = Turn(userText: trimmed, imageCount: images.count, attachmentCount: attachments.count, running: true)
        turns.append(turn)
        Task { [weak self] in await self?.dispatch(turn, trimmed, artifactId: artifactId, images: images, attachments: attachments) }
    }

    // Stop the running turn; the daemon unwinds it and emits a final done frame, which clears running.
    func cancelTurn() {
        guard running else { return }
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.link.rpc("chat.cancel", ["sessionId": self.sessionId])
        }
    }

    func scanMemory() {
        guard !turns.isEmpty, !memoryScanning else { return }
        memoryScanning = true
        memoryScanStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.memoryScanning = false }
            guard let result = try? await self.link.rpc("memory.scanSession", ["sessionId": self.sessionId]) else {
                self.memoryScanStatus = "Memory scan failed"
                return
            }
            self.memoryScanStatus = memoryScanLabel(result)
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

    func forkFrom(seq: Int) async -> String? {
        await awaitReady()
        guard let result = try? await link.rpc("session.fork", ["sourceSessionId": sessionId, "upToSeq": seq]) else { return nil }
        return result["sessionId"] as? String
    }

    func editFrom(seq: Int, text: String) async -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        await awaitReady()
        guard let result = try? await link.rpc("chat.edit", ["sourceSessionId": sessionId, "userSeq": seq, "text": trimmed]) else { return nil }
        return result["sessionId"] as? String
    }

    func assignProject(_ id: String?) async {
        guard id != projectId else { return }
        projectId = id
        await awaitReady()
        _ = try? await link.rpc("session.assign", ["sessionId": sessionId, "projectId": id ?? NSNull()])
    }

    // Answer the question the agent asked (chat.answer). This RESUMES the parked turn with the reply as
    // the tool result, unlike send() which starts a new turn. Picking a chip or typing both route here.
    func answer(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let pending = question, !trimmed.isEmpty else { return }
        Task { [weak self] in
            guard let self else { return }
            let result = try? await self.link.rpc("chat.answer", ["callId": pending.callId, "answer": trimmed])
            if (result?["ok"] as? Bool) != false, self.question?.callId == pending.callId {
                self.question = nil
            }
        }
    }

    // ---- Canvas (artifacts) ----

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

    func closeCanvas() { openArtifact = nil; artifactRevising = false; reloadArtifactId = nil }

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
    private func reloadOpenArtifact() async {
        guard let id = reloadArtifactId else { return }
        reloadArtifactId = nil
        defer { artifactRevising = false }
        guard let result = try? await link.rpc("artifacts.get", ["id": id]),
              let json = result["artifact"] as? [String: Any],
              let artifact = Artifact(json: json) else { return }
        if openArtifact?.id == id { openArtifact = artifact }
    }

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

    private var resolvedModelChoice: ModelChoice? {
        if let modelId {
            // A pinned conversation's model may live outside the active menu - search the groups too.
            return models.first { $0.id == modelId }
                ?? modelGroups.flatMap(\.models).first { $0.id == modelId }
        }
        return models.first(where: { $0.isDefault }) ?? models.first
    }

    private var resolvedModelId: String? {
        modelId ?? resolvedModelChoice?.id
    }

    private var resolvedEffort: String? {
        effort ?? resolvedModelChoice?.efforts.first?.value
    }

    private func dispatch(_ turn: Turn, _ text: String, artifactId: String? = nil, images: [ChatImageAttachment] = [], attachments: [ChatFileAttachment] = []) async {
        await awaitReady()
        await persistInitialConfig()
        do {
            var params: [String: Any] = [
                "sessionId": sessionId,
                "text": text,
                "client": ["surface": "ios", "deviceName": UIDevice.current.name]
            ]
            if let artifactId { params["artifactId"] = artifactId } // revise the open Canvas doc in place
            if !images.isEmpty { params["images"] = images.map(\.rpcValue) }
            if !attachments.isEmpty { params["attachments"] = attachments.map(\.rpcValue) }
            let result = try await link.rpc("chat.send", params)
            // Tag this turn with the daemon's id so its frames route to it, and replay any frames that
            // already arrived under that id before this response did (the send/stream race). (#142)
            if let id = result["turnId"] as? String {
                turn.turnId = id
                flushPending(id)
            }
        } catch {
            turn.failure = (error as? LinkError)?.errorDescription ?? "Could not reach your Mac."
            turn.running = false
        }
    }

    private func persistInitialConfig() async {
        guard !initialConfigPersisted else { return }
        initialConfigPersisted = true
        if accessLevel != "ask" {
            _ = try? await link.rpc("session.access", ["sessionId": sessionId, "level": accessLevel])
        }
        if let modelId = resolvedModelId {
            var params: [String: Any] = ["sessionId": sessionId, "model": modelId]
            if let effort = resolvedEffort { params["effort"] = effort }
            _ = try? await link.rpc("session.model", params)
        }
        if let projectId {
            _ = try? await link.rpc("session.assign", ["sessionId": sessionId, "projectId": projectId])
        }
    }

    private func handle(_ frame: SSEFrame) {
        let data = frame.data
        let turnId = data["turnId"] as? String
        switch frame.event {
        case "ready":
            ready = true
            resumeReady()
        case "delta":
            guard let turn = route(turnId, frame) else { return }
            if let text = data["text"] as? String { enqueueAnswerDelta(text, for: turn) }
        case "event":
            guard let turn = route(turnId, frame) else { return }
            handleStep(turn, data)
        case "approval_request":
            approval = ApprovalRequest(json: data)
        case "question_request":
            question = PendingQuestion(json: data, fallbackSessionId: sessionId)
        case "queued":
            // A second message sent while a turn was running: the daemon queued it. Mark its turn so the
            // user sees "Queued, will run next" instead of a spinner that looks hung.
            if let turn = turnFor(turnId), turn.running, turn.steps.isEmpty {
                turn.thinking = "Queued \u{2014} will run when the current task finishes"
                turn.refreshLiveStageState()
            }
        case "done":
            question = nil // any question this turn asked is moot once it settles
            guard let turn = route(turnId, frame) else { return }
            Self.flushAnswerDelta(for: turn)
            Self.flushStageFrame(for: turn)
            turn.running = false
            turn.finished = true
            turn.thinking = ""
            turn.steps = turn.steps.map { var step = $0; step.running = false; return step }
            if turn.answer.isEmpty, (data["stopped"] as? Bool) == true { turn.answer = "Stopped." }
            if turn.answer.isEmpty, (data["ok"] as? Bool) == false,
               let reply = data["reply"] as? String, !reply.isEmpty { turn.answer = reply }
            scheduleTitleRefresh()
            // If this turn revised the open Canvas doc, reload it so the Canvas reseeds to the new version.
            if reloadArtifactId != nil { Task { [weak self] in await self?.reloadOpenArtifact() } }
        case "error":
            question = nil
            if let turn = turnFor(turnId) {
                Self.flushAnswerDelta(for: turn)
                Self.flushStageFrame(for: turn)
                turn.failure = data["message"] as? String ?? "Something went wrong."
                turn.running = false
                scheduleTitleRefresh()
            }
        default:
            break
        }
    }

    private func scheduleTitleRefresh() {
        guard isNew else { return }
        titleRefreshTask?.cancel()
        titleRefreshTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 450_000_000)
            guard !Task.isCancelled else { return }
            await self?.adoptSessionTitle()
        }
    }

    private func adoptSessionTitle() async {
        guard isNew,
              let result = try? await link.rpc("sessions.list"),
              let rows = result["sessions"] as? [[String: Any]] else { return }
        guard let summary = rows.compactMap({ SessionSummary(json: $0) }).first(where: { $0.id == sessionId }) else { return }
        let candidate = summary.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !candidate.isEmpty, !isPlaceholderThreadTitle(candidate) else { return }
        if isPlaceholderThreadTitle(title) || title == locallyGeneratedTitle {
            title = candidate
            locallyGeneratedTitle = candidate
        }
    }

    // The turn a frame belongs to, by its daemon turnId. Frames with no id (only the ready handshake)
    // fall back to the latest turn. Used for lookups that must not buffer (queued, error).
    private func turnFor(_ turnId: String?) -> Turn? {
        guard let turnId else { return active }
        return turns.first(where: { $0.turnId == turnId })
    }

    // Route a content frame to its turn. If the turnId has not registered yet (its frames beat chat.send's
    // response over the wire), buffer the frame and return nil; flushPending replays it the moment the turn
    // registers, so a fast first step is never dropped and never lands on the wrong turn. (#142)
    private func route(_ turnId: String?, _ frame: SSEFrame) -> Turn? {
        guard let turnId else { return active }
        if let turn = turns.first(where: { $0.turnId == turnId }) { return turn }
        if canAdoptUnknownTurn {
            let turn = Turn(userText: nil, running: true)
            turn.turnId = turnId
            turns.append(turn)
            return turn
        }
        buffer(turnId, frame)
        return nil
    }

    private var canAdoptUnknownTurn: Bool {
        !turns.contains { $0.running && $0.turnId == nil }
    }

    private func buffer(_ turnId: String, _ frame: SSEFrame) {
        var frames = pendingFrames[turnId] ?? []
        if frames.count < 256 { frames.append(frame) } // bounded: a stray id can never grow unchecked
        pendingFrames[turnId] = frames
    }

    private func flushPending(_ turnId: String) {
        guard let frames = pendingFrames.removeValue(forKey: turnId) else { return }
        for frame in frames { handle(frame) }
    }

    // Streaming can deliver answer deltas and Stage perception frames much faster than a phone should
    // redraw a complex SwiftUI tree. Coalesce those hot paths so typing, keyboard movement, and scrolling
    // stay fluid while the content still feels live.
    private func enqueueAnswerDelta(_ text: String, for turn: Turn) {
        guard !text.isEmpty else { return }
        turn.pendingAnswerDelta += text
        guard turn.answerFlushTask == nil else { return }
        turn.answerFlushTask = Task { @MainActor [weak turn] in
            try? await Task.sleep(nanoseconds: StreamCadence.answerFlushNs)
            guard let turn else { return }
            Self.flushAnswerDelta(for: turn)
        }
    }

    private static func flushAnswerDelta(for turn: Turn) {
        turn.answerFlushTask?.cancel()
        turn.answerFlushTask = nil
        let pending = turn.pendingAnswerDelta
        turn.pendingAnswerDelta = ""
        guard !pending.isEmpty else { return }
        turn.answer += pending
        let nextBucket = turn.answer.count / 800
        if turn.answerScrollBucket != nextBucket { turn.answerScrollBucket = nextBucket }
    }

    private func enqueueStageFrame(_ frame: StageFrame, for turn: Turn) {
        guard turn.frame != frame else {
            if !frame.intent.isEmpty, turn.thinking != frame.intent { turn.thinking = frame.intent }
            return
        }
        turn.pendingStageFrame = frame
        guard turn.stageFlushTask == nil else { return }
        turn.stageFlushTask = Task { @MainActor [weak turn] in
            try? await Task.sleep(nanoseconds: StreamCadence.stageFlushNs)
            guard let turn else { return }
            Self.flushStageFrame(for: turn)
        }
    }

    private static func flushStageFrame(for turn: Turn) {
        turn.stageFlushTask?.cancel()
        turn.stageFlushTask = nil
        guard let frame = turn.pendingStageFrame else { return }
        turn.pendingStageFrame = nil
        if turn.frame != frame { turn.frame = frame }
        if !frame.intent.isEmpty, turn.thinking != frame.intent { turn.thinking = frame.intent }
        turn.refreshLiveStageState()
    }

    // Fold one streamed step into its turn: the agent's thinking before it acts (a transient caption AND a
    // recorded thought step), a tool call (a feed line plus a typeset ledger entry), or a note. Mirrors
    // the Mac's work feed, now routed to the specific turn rather than always the latest. (#142)
    private func handleStep(_ turn: Turn, _ data: [String: Any]) {
        let kind = data["kind"] as? String ?? ""
        let payload = data["data"] as? [String: Any] ?? [:]
        switch kind {
        case "delta_reset":
            Self.flushAnswerDelta(for: turn)
            if !turn.answer.isEmpty { turn.answer = "" }
        case "model_response":
            let calls = payload["toolCalls"] as? [[String: Any]] ?? []
            let content = (payload["content"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            // Narration that PRECEDES tool calls is the agent thinking out loud. (With no tool calls the
            // content IS the answer and arrives via deltas, so it is not a thought.) Keep the latest as
            // the live caption AND record it as a thought step, so a finished turn can show its thinking
            // distinct from its actions. (#142)
            guard !calls.isEmpty, !content.isEmpty else { return }
            Self.flushAnswerDelta(for: turn)
            let thought = content.count > 160 ? String(content.prefix(160)) + "\u{2026}" : content
            turn.thinking = thought
            if !turn.answer.isEmpty { turn.answer = "" }
            if turn.steps.last?.text != thought {
                turn.steps.append(TurnStep(id: "thought-\(UUID().uuidString)", symbol: "bubble.left.fill",
                                           text: thought, running: false, kind: .thought))
            }
            turn.refreshLiveStageState()
        case "tool_call":
            guard let name = payload["name"] as? String else { return }
            let args = payload["arguments"] as? [String: Any] ?? [:]
            let callId = payload["callId"] as? String ?? UUID().uuidString
            turn.steps.append(TurnStep(id: callId, symbol: symbolFor(name), text: stepCaption(name, args),
                                       running: true, kind: .action, toolName: name))
            turn.actionStepCount += 1
            turn.ledger.append(LedgerLine(verb: ledgerVerb(name), target: ledgerTarget(name, args, turn.frame)))
            turn.thinking = "" // the action supersedes the thought it narrated
            turn.refreshLiveStageState()
        case "tool_result":
            // Mark the matching step done (live frames carry callId; the replayed history log carries id).
            let cid = (payload["callId"] as? String) ?? (payload["id"] as? String)
            if let cid, let index = turn.steps.firstIndex(where: { $0.id == cid }) {
                turn.steps[index].running = false
                let resultData = payload["data"] as? [String: Any]
                if turn.steps[index].toolName == "browse_execute", let resultData {
                    let receipt = browserPlanReceipt(resultData)
                    turn.steps[index].browserPlan = receipt
                    turn.steps[index].detail = receipt?.summary
                } else if turn.steps[index].toolName == "desktop_execute", let resultData, let detail = desktopExecuteStepDetail(resultData) {
                    turn.steps[index].detail = detail
                } else if let resultData, let detail = browserPromptInjectionStepDetail(resultData) {
                    turn.steps[index].detail = detail
                }
                turn.refreshLiveStageState()
            }
            // An artifact the agent built this step (e.g. a comparison): the result carries its id + type,
            // top-level on the live stream or nested under `data` in the replayed log. Tag the turn so it
            // shows a Canvas card, live and on reopen. (Magic 3 / Canvas on iOS)
            let resultData = payload["data"] as? [String: Any]
            if let artifactId = (payload["artifactId"] as? String) ?? (resultData?["artifactId"] as? String) {
                turn.artifactId = artifactId
                turn.artifactType = (payload["type"] as? String) ?? (resultData?["type"] as? String) ?? turn.artifactType
            }
        case "stage":
            // The agent's live perception of the page or app it is operating (the Work Stage). It arrives
            // as an `event` with kind "stage" - the daemon wraps every onEvent frame that way - so it is
            // folded HERE, not at the top level. Routing it to the wrong level is why the semantic
            // perception never actually rendered in the watch window before.
            if let f = StageFrame(json: payload) {
                enqueueStageFrame(f, for: turn)
            }
        case "verification":
            let grade = payload["evidenceGrade"] as? String
            let label = (payload["evidenceLabel"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let verified = grade == nil && (payload["verdict"] as? String) == "verified"
            let symbol: String
            switch grade {
            case "strong", "partial":
                symbol = "checkmark.seal"
            case "conflict":
                symbol = "exclamationmark.triangle"
            default:
                symbol = verified ? "checkmark.seal" : "questionmark.circle"
            }
            let text = {
                if let label, !label.isEmpty { return label }
                return verified ? "Checked its own work" : "Could not fully verify"
            }()
            turn.steps.append(TurnStep(
                id: "verify-\(UUID().uuidString)",
                symbol: symbol,
                text: text,
                running: false,
                kind: .note))
            turn.refreshLiveStageState()
        case "memory_recalled":
            // The always-on profile block rides every turn; announcing it each run reads as a glitch
            // ("Used memory: you take your coffee black" forever). Only message-relevant recall earns
            // a row; ambient profile stays reviewable in the Memory tab and the recall summary.
            let memories = payload["memories"] as? [[String: Any]] ?? []
            let recalled = memories.filter { memoryEntryIsRecall($0) }
            let relevantTotal = payload["relevantCount"] as? Int ?? recalled.count
            guard relevantTotal > 0, let first = (recalled.first?["text"] as? String)?
                .trimmingCharacters(in: .whitespacesAndNewlines), !first.isEmpty else { return }
            let text = relevantTotal == 1
                ? "Recalled: \(shortArg(first))"
                : "Recalled \(relevantTotal) memories, including \(shortArg(first))"
            let detail = memoryRecallStepDetail(payload: payload, memories: recalled, total: relevantTotal)
            turn.steps.append(TurnStep(id: "recall-\(UUID().uuidString)", symbol: "bookmark",
                                       text: text, running: false, kind: .note, detail: detail))
            turn.refreshLiveStageState()
        case "memory_captured":
            // The agent learned something durable about you this turn. Show it as a settled note step so
            // the "I'll remember that" moment is visible here, not only later in the Memory tab.
            let text = (payload["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !text.isEmpty else { return }
            turn.steps.append(TurnStep(id: "mem-\(UUID().uuidString)", symbol: "bookmark",
                                       text: "Remembered: \(shortArg(text))", running: false, kind: .note))
            turn.refreshLiveStageState()
        case "history_compacted":
            let dropped = payload["droppedSteps"] as? Int ?? 0
            guard dropped > 0 else { return }
            turn.steps.append(TurnStep(id: "compact-\(UUID().uuidString)",
                                       symbol: "rectangle.compress.vertical",
                                       text: "Compacted \(dropped) repetitive perception \(dropped == 1 ? "step" : "steps")",
                                       running: false,
                                       kind: .note))
            turn.refreshLiveStageState()
        case "user_message":
            if turn.userSeq == nil, let seq = payload["seq"] as? Int { turn.userSeq = seq }
        default:
            break
        }
    }

    // Replay an existing conversation as past turns, rebuilding not just the user/assistant text but the
    // WORK each turn did - the steps it took and the typeset ledger - so reopening a finished thread shows
    // what it did, not only the answer (the trust receipt persists across a reopen). session.history returns
    // a compact replay projection; each kept work event is folded into its turn through the SAME handleStep
    // the live stream uses, so a replayed turn matches a watched one without replaying every repetitive
    // perception/read frame from long CU/browser turns. (#142/#135/#119) Live perception frames are not
    // persisted (regenerable), so a replayed turn has no Work Stage window - which is right, since the
    // window only shows while running.
    private func loadHistory() async {
        guard let result = try? await link.rpc("session.history", ["sessionId": sessionId, "compact": true]) else { return }
        let events = result["events"] as? [[String: Any]] ?? []
        var built: [Turn] = []
        var current: Turn?

        // The turn work folds into, starting one if the log opens with the agent acting before any message.
        func turnForWork() -> Turn {
            if let current { return current }
            let turn = Turn(userText: nil, running: false)
            built.append(turn)
            current = turn
            return turn
        }

        for event in events {
            let kind = event["kind"] as? String ?? ""
            let data = event["data"] as? [String: Any] ?? [:]
            switch kind {
            case "user_message":
                guard let text = (data["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { continue }
                let turn = Turn(
                    userText: text,
                    imageCount: data["imageCount"] as? Int ?? 0,
                    attachmentCount: data["attachmentCount"] as? Int ?? 0,
                    userSeq: event["seq"] as? Int,
                    running: false
                )
                built.append(turn)
                current = turn
            case "assistant_message":
                guard let text = (data["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { continue }
                let turn = turnForWork()
                turn.answer = turn.answer.isEmpty ? text : turn.answer + "\n\n" + text
            case "model_response", "tool_call", "tool_result", "verification", "memory_recalled", "memory_captured", "history_compacted":
                // Fold the work exactly as the live stream does (handleStep reads {kind, data}), so the
                // rebuilt feed and ledger match a turn watched live.
                handleStep(turnForWork(), ["kind": kind, "data": data])
            case "error":
                // The live stream surfaces this as the turn's failure text; replay must too, or a
                // failed turn reads as a silent empty turn on reopen.
                let turn = turnForWork()
                turn.failure = (data["message"] as? String) ?? "Something went wrong."
            default:
                break
            }
        }

        // A replayed turn is settled: clear any transient thinking and mark every step done.
        for turn in built {
            turn.finished = true
            turn.running = false
            turn.thinking = ""
            turn.steps = turn.steps.map { var step = $0; step.running = false; return step }
        }
        turns = built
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
    case "finder_selection", "reveal_in_finder": return "folder"
    case "finder_open_selection": return "arrow.up.forward.app"
    case "spotlight_search": return "magnifyingglass.circle"
    case "files_read", "files_read_many": return "doc.text"
    case "files_write": return "square.and.pencil"
    case "files_list": return "folder"
    case "browse_read", "open_website": return "globe"
    case "browse_find_text": return "text.magnifyingglass"
    case "browse_hover": return "cursorarrow.rays"
    case "browse_click", "desktop_click", "desktop_click_point", "desktop_double_click_point": return "hand.tap"
    case "desktop_right_click_point": return "contextualmenu.and.cursorarrow"
    case "desktop_drag_point": return "arrow.up.left.and.arrow.down.right"
    case "browse_type", "browse_fill_form", "browse_press", "desktop_type", "desktop_set_value": return "keyboard"
    case "browse_upload_file": return "paperclip"
    case "browse_download_file": return "arrow.down.doc"
    case "browse_select": return "checkmark.circle"
    case "browse_execute", "desktop_execute": return "checklist"
    case "browse_scroll", "desktop_scroll": return "arrow.up.arrow.down"
    case "browse_back", "browse_undo": return "arrow.uturn.backward"
    case "open_item": return "arrow.up.forward.app"
    case "add_reminder": return "checklist"
    case "add_calendar_event": return "calendar"
    case "create_note": return "note.text"
    case "draft_email": return "envelope"
    case "run_command": return "terminal"
    case "mcp_servers_list", "mcp_server_read", "mcp_server_tools_probe", "mcp_server_tool_call": return "puzzlepiece.extension"
    case "desktop_read": return "macwindow"
    case "desktop_context": return "rectangle.stack"
    case "desktop_list_windows", "desktop_list_controls": return "list.bullet.rectangle"
    case "desktop_focus_window": return "rectangle.on.rectangle"
    case "desktop_close_window": return "xmark.rectangle"
    case "desktop_screenshot": return "camera.viewfinder"
    case "desktop_wait_for": return "hourglass"
    case "desktop_key", "desktop_shortcut": return "command"
    case "clipboard_read", "clipboard_write": return "doc.on.clipboard"
    case "remember", "recall", "forget": return "bookmark"
    case "make_admin_case": return "doc.text.magnifyingglass"
    default: return "circle.dotted"
    }
}

func memoryScanLabel(_ result: [String: Any]) -> String {
    let captured = result["capturedCount"] as? Int ?? 0
    let suggested = result["suggestedCount"] as? Int ?? 0
    let scannedSessions = result["scannedSessions"] as? Int ?? 0
    let skippedRunning = result["skippedRunningCount"] as? Int ?? 0
    if let reason = result["skippedReason"] as? String, reason == "learning_paused" { return "Memory paused" }
    if let reason = result["skippedReason"] as? String, reason == "capture_kinds_empty" { return "Auto-capture off" }
    if captured > 0 { return "Saved \(captured) \(captured == 1 ? "memory" : "memories")" }
    if suggested > 0 { return "\(suggested) for review" }
    if scannedSessions > 1 { return "Scanned \(scannedSessions) chats, nothing new" }
    if skippedRunning > 0 { return "Skipped active chat" }
    return "Nothing new"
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
    case "finder_selection": return "Reading Finder selection"
    case "finder_open_selection": return "Opening Finder selection"
    case "reveal_in_finder": return s("path").map { "Showing \(baseName($0)) in Finder" } ?? "Showing it in Finder"
    case "spotlight_search": return s("query").map { "Searching your Mac for \(shortArg($0))" } ?? "Searching your Mac"
    case "files_read", "files_read_many": return "Reading \(s("path").map(baseName) ?? "a file")"
    case "files_write": return "Writing \(s("path").map(baseName) ?? "a file")"
    case "files_list": return "Listing the folder"
    case "browse_read": return "Reading \(s("url").map(hostOf) ?? "the page")"
    case "browse_find_text": return "Finding \(s("query") ?? "text")"
    case "browse_hover": return "Hovering over \(s("name") ?? s("role") ?? "an element")"
    case "browse_click": return "Clicking \(s("name") ?? s("role") ?? "an element")"
    case "browse_type", "browse_press": return "Filling in a field"
    case "browse_select": return "Selecting \(s("option") ?? s("name") ?? "an option")"
    case "browse_upload_file": return "Uploading \(s("name") ?? "a file")"
    case "browse_download_file": return "Downloading \(s("name") ?? s("path") ?? "a file")"
    case "browse_fill_form":
        if let fields = args["fields"] as? [[String: Any]], fields.count > 1 { return "Filling \(fields.count) fields" }
        return "Filling a form"
    case "browse_execute": return s("intent").map { "Verifying \(shortArg($0))" } ?? "Running and verifying a web plan"
    case "browse_scroll": return "Scrolling"
    case "browse_back", "browse_undo": return "Returning the page"
    case "open_website": return "Opening \(s("host") ?? "a site")"
    case "open_item": return "Opening it on your Mac"
    case "add_reminder": return "Adding a reminder"
    case "add_calendar_event": return "Adding a calendar event"
    case "create_note": return "Making a note"
    case "draft_email": return s("to").map { "Drafting an email to \($0)" } ?? "Drafting an email"
    case "run_command": return s("purpose") ?? "Running a command"
    case "mcp_servers_list": return "Finding MCP servers"
    case "mcp_server_read": return "Reading MCP config"
    case "mcp_server_tools_probe": return "Checking MCP tools for \(s("id") ?? "server")"
    case "mcp_server_tool_call": return "Calling MCP tool \(s("toolName") ?? "tool")"
    case "desktop_context": return "Checking current Mac context"
    case "desktop_list_windows": return "Listing app windows"
    case "desktop_read": return s("app").map { "Reading the screen in \($0)" } ?? "Reading the screen"
    case "desktop_list_controls": return s("app").map { "Listing controls in \($0)" } ?? "Listing screen controls"
    case "desktop_focus_window":
        let app = s("app") ?? "an app"
        if let title = s("title") { return "Focusing \(app) window \(title)" }
        return "Focusing \(app)"
    case "desktop_close_window":
        let app = s("app") ?? "the frontmost app"
        if let title = s("title") { return "Closing \(app) window \(title)" }
        return "Closing \(app) window"
    case "desktop_screenshot": return "Capturing the screen image"
    case "desktop_wait_for": return "Waiting for \(s("text") ?? s("title") ?? s("role") ?? "the screen")"
    case "desktop_click": return "Clicking \(s("title") ?? s("role") ?? "on screen")"
    case "desktop_click_point": return "Clicking a visual point"
    case "desktop_double_click_point": return "Double-clicking a visual point"
    case "desktop_right_click_point": return "Right-clicking a visual point"
    case "desktop_drag_point": return "Dragging a visual point"
    case "desktop_execute": return s("intent").map { "Running \(shortArg($0))" } ?? "Running a Mac app plan"
    case "desktop_type": return "Typing on the screen"
    case "desktop_set_value":
        let field = s("title") ?? s("role") ?? "a field"
        return (args["sensitive"] as? Bool) == true ? "Setting sensitive text in \(field)" : "Setting \(field)"
    case "desktop_key": return "Pressing the \(s("key") ?? "a") key"
    case "desktop_shortcut": return "Pressing a shortcut"
    case "desktop_scroll": return "Scrolling \(s("direction") ?? "down")"
    case "clipboard_read": return "Reading the clipboard"
    case "clipboard_write": return "Copying to the clipboard"
    case "remember", "recall", "forget": return "Updating its memory"
    case "make_admin_case": return "Building an admin case"
    default: return "Working"
    }
}

// A short, one-line, length-capped form of an argument for a caption.
private func shortArg(_ s: String) -> String {
    let one = s.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? s
    return one.count > 40 ? String(one.prefix(40)) + "\u{2026}" : one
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
        return trimmed.isEmpty ? nil : shortArg(trimmed)
    }

    let firstLine = facts.joined(separator: " · ")
    let secondLine = also.isEmpty ? "" : "also: \(also.joined(separator: "; "))"
    if firstLine.isEmpty { return secondLine.isEmpty ? nil : secondLine }
    return secondLine.isEmpty ? firstLine : "\(firstLine)\n\(secondLine)"
}

private let sensitiveBrowserNeedles = [
    "password", "passcode", "pin", "one-time", "one time", "otp", "2fa", "mfa",
    "verification code", "security code", "cvv", "cvc", "card number", "credit card",
    "debit card", "social security", "ssn", "routing number", "account number",
    "api key", "secret", "token", "private key", "recovery phrase", "seed phrase"
]

private func browserEntryIsSensitive(_ args: [String: Any]) -> Bool {
    if (args["sensitive"] as? Bool) == true { return true }
    let target = "\((args["role"] as? String) ?? "") \((args["name"] as? String) ?? "")".lowercased()
    return sensitiveBrowserNeedles.contains { target.contains($0) }
}

private func browserTypedLedgerTarget(_ args: [String: Any]) -> String {
    guard let text = args["text"] as? String else { return "" }
    return browserEntryIsSensitive(args) ? "sensitive text" : shortArg(text)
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

private func isPlaceholderThreadTitle(_ title: String) -> Bool {
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return clean.isEmpty || clean == "new" || clean == "new conversation" || clean == "untitled" || clean == "(untitled)"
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
        return "Try next: run \(shortArg(title))\(missingText)\(more)"
    }
    guard let actions = data["suggestedActions"] as? [[String: Any]], let first = actions.first else { return nil }
    let tool = first["tool"] as? String ?? "desktop action"
    let args = first["arguments"] as? [String: Any] ?? [:]
    let source = first["source"] as? [String: Any] ?? [:]
    let target = (args["title"] as? String) ?? (source["name"] as? String) ?? (args["role"] as? String) ?? "screen control"
    let label: String
    switch tool {
    case "desktop_set_value": label = "set \(shortArg(target))"
    case "desktop_click": label = "click \(shortArg(target))"
    case "desktop_screenshot": label = "inspect the screen"
    default: label = tool.replacingOccurrences(of: "_", with: " ")
    }
    let app = (args["app"] as? String).map { " in \(shortArg($0))" } ?? ""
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

// The Ledger's serif verb (past tense), the printed-page voice for the trust receipt.
func ledgerVerb(_ tool: String) -> String {
    switch tool {
    case "browse_read", "browse_find_text", "files_read", "files_read_many", "files_search", "finder_selection", "spotlight_search", "desktop_context", "desktop_list_windows": return "Read"
    case "browse_hover": return "Hovered"
    case "browse_click": return "Clicked"
    case "browse_type", "browse_fill_form", "browse_press": return "Filled"
    case "browse_upload_file": return "Uploaded"
    case "browse_download_file": return "Downloaded"
    case "browse_select": return "Selected"
    case "browse_execute", "desktop_execute": return "Ran"
    case "browse_scroll", "desktop_scroll": return "Scrolled"
    case "open_website": return "Opened"
    case "files_write": return "Wrote"
    case "add_reminder": return "Added"
    case "add_calendar_event": return "Scheduled"
    case "create_note": return "Noted"
    case "draft_email": return "Drafted"
    case "run_command": return "Ran"
    case "mcp_servers_list": return "Found"
    case "mcp_server_read": return "Read"
    case "mcp_server_tools_probe": return "Checked"
    case "mcp_server_tool_call": return "Called"
    case "open_item": return "Opened"
    case "finder_open_selection": return "Opened"
    case "reveal_in_finder": return "Showed"
    case "desktop_click", "desktop_click_point": return "Clicked"
    case "desktop_double_click_point": return "Double-clicked"
    case "desktop_right_click_point": return "Right-clicked"
    case "desktop_drag_point": return "Dragged"
    case "desktop_focus_window": return "Focused"
    case "desktop_close_window": return "Closed"
    case "desktop_type": return "Typed"
    case "desktop_set_value": return "Set"
    case "desktop_read", "desktop_list_controls", "desktop_wait_for", "clipboard_read": return "Read"
    case "desktop_key", "desktop_shortcut": return "Pressed"
    case "clipboard_write": return "Copied"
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
    case "browse_find_text": return s("query").map(shortArg) ?? "page text"
    case "open_website": return s("host") ?? frame?.host ?? "a site"
    case "browse_hover": return s("name") ?? s("role") ?? ""
    case "browse_click": return s("name") ?? s("role") ?? ""
    case "browse_type": return browserTypedLedgerTarget(args)
    case "browse_select": return s("option") ?? s("name") ?? ""
    case "browse_upload_file":
        guard let paths = args["paths"] as? [String], let first = paths.first else { return s("name") ?? "file" }
        let extra = paths.count > 1 ? " + \(paths.count - 1)" : ""
        return "\(baseName(first))\(extra)"
    case "browse_download_file":
        return s("path").map(baseName) ?? s("name") ?? "file"
    case "browse_press": return s("key") ?? ""
    case "browse_fill_form":
        guard let fields = args["fields"] as? [[String: Any]], let first = fields.first else { return "form" }
        let firstName = (first["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        if fields.count > 1, let firstName, !firstName.isEmpty { return "\(shortArg(firstName)) + \(fields.count - 1)" }
        if let firstName, !firstName.isEmpty { return shortArg(firstName) }
        return "form"
    case "browse_execute": return s("intent").map(shortArg) ?? "web plan"
    case "files_read", "files_read_many", "files_write": return s("path").map(baseName) ?? ""
    case "files_search", "spotlight_search": return s("query").map(shortArg) ?? ""
    case "finder_selection": return "Finder selection"
    case "finder_open_selection": return "Finder selection"
    case "reveal_in_finder": return s("path").map(baseName) ?? "Finder"
    case "run_command": return s("command").map(shortArg) ?? ""
    case "mcp_servers_list": return s("scope") ?? "servers"
    case "mcp_server_read", "mcp_server_tools_probe": return s("id") ?? "server"
    case "mcp_server_tool_call": return s("toolName") ?? s("id") ?? "tool"
    case "draft_email": return s("to") ?? ""
    case "open_item": return s("app") ?? s("target") ?? ""
    case "desktop_click": return s("title") ?? s("role") ?? ""
    case "desktop_double_click_point", "desktop_right_click_point": return "\(s("x") ?? "?"),\(s("y") ?? "?")"
    case "desktop_drag_point": return "\(s("fromX") ?? "?"),\(s("fromY") ?? "?") to \(s("toX") ?? "?"),\(s("toY") ?? "?")"
    case "desktop_execute": return s("intent").map(shortArg) ?? "Mac app plan"
    case "desktop_context": return "current Mac context"
    case "desktop_list_windows": return "app windows"
    case "desktop_read", "desktop_list_controls": return s("app") ?? ""
    case "desktop_focus_window":
        if let title = s("title") { return "\(s("app") ?? "") \(title)".trimmingCharacters(in: .whitespaces) }
        return s("app") ?? ""
    case "desktop_close_window":
        if let title = s("title") { return "\(s("app") ?? "") \(title)".trimmingCharacters(in: .whitespaces) }
        return s("app") ?? "frontmost window"
    case "desktop_wait_for": return s("text") ?? s("title") ?? s("role") ?? ""
    case "desktop_set_value":
        if (args["sensitive"] as? Bool) == true { return "sensitive text" }
        return s("title") ?? s("role") ?? ""
    case "desktop_type":
        if (args["sensitive"] as? Bool) == true { return "sensitive text" }
        return s("text").map(shortArg) ?? ""
    case "desktop_key": return s("key") ?? ""
    case "desktop_shortcut":
        let modifiers = (args["modifiers"] as? [String] ?? []).joined(separator: "-")
        return "\(modifiers)-\(s("key") ?? "?")"
    case "desktop_scroll": return s("direction") ?? "down"
    case "clipboard_read": return "clipboard"
    case "clipboard_write": return "clipboard"
    default: return ""
    }
}

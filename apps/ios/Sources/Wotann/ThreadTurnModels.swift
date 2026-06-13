import Foundation
import SwiftUI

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

extension Turn {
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

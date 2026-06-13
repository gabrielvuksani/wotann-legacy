import SwiftUI
import Foundation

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

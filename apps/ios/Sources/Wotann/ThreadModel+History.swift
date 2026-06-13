import Foundation

@MainActor
extension ThreadModel {
    // Replay an existing conversation as past turns, rebuilding not just the user/assistant text but the
    // WORK each turn did - the steps it took and the typeset ledger - so reopening a finished thread shows
    // what it did, not only the answer (the trust receipt persists across a reopen). session.history returns
    // a compact replay projection; each kept work event is folded into its turn through the SAME handleStep
    // the live stream uses, so a replayed turn matches a watched one without replaying every repetitive
    // perception/read frame from long CU/browser turns. (#142/#135/#119) Live perception frames are not
    // persisted (regenerable), so a replayed turn has no Work Stage window - which is right, since the
    // window only shows while running.
    func loadHistory() async {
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

    func resumeReady() {
        let waiters = readyWaiters
        readyWaiters = []
        for waiter in waiters { waiter.resume() }
    }

    func awaitReady() async {
        if ready { return }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            readyWaiters.append(continuation)
        }
    }
}

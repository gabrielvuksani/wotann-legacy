import Foundation

@MainActor
extension ThreadViewModel {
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
}

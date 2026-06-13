import SwiftUI

// The Stage pane: the live window onto your Mac, shown directly above the input only while the agent works.
// The window's chrome carries where the agent is and the live clock; the compact strip below it is the
// pocket control surface for steering or stopping the running turn.
struct LiveStageSnapshot: Equatable {
    let frame: StageFrame?
    let thinking: String
    let steps: [TurnStep]
    let startedAt: Date
    let pocketStep: String?
    let pocketSymbol: String
    let pocketPlace: String?
    let actionStepCount: Int

    @MainActor
    init(turn: Turn) {
        // Observe the coarse revision, then read the ignored cached projection. This keeps the live Watch
        // card off the full mutable receipt array while preserving complete work history below the answer.
        _ = turn.liveStageRevision
        let state = turn.liveStageState
        self.frame = turn.frame
        self.thinking = state.thinking
        self.steps = state.steps
        self.startedAt = turn.startedAt
        self.pocketStep = state.pocketStep
        self.pocketSymbol = state.pocketSymbol
        self.pocketPlace = Self.pocketPlace(frame: turn.frame)
        self.actionStepCount = state.actionStepCount
    }

    private static func pocketPlace(frame: StageFrame?) -> String? {
        guard let frame else { return nil }
        let candidates = [frame.host, frame.title, frame.url]
        for raw in candidates {
            let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if clean.isEmpty { continue }
            return clean
        }
        return nil
    }
}

struct StagePane: View, Equatable {
    let snapshot: LiveStageSnapshot
    let onSteer: () -> Void
    let onStop: () -> Void
    // The strip is the default; the full Stage is an opt-in window. Persisted so someone who loves
    // watching keeps the window across turns, and someone who wants a calm composer keeps the strip.
    @AppStorage("thread.watchStageExpanded") private var stageExpanded = false

    static func == (lhs: StagePane, rhs: StagePane) -> Bool {
        lhs.snapshot == rhs.snapshot
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 5) {
                if stageExpanded {
                    WorkStage(
                        frame: snapshot.frame,
                        thinking: snapshot.thinking,
                        steps: snapshot.steps,
                        running: true,
                        elapsed: 0,
                        compact: true
                    )
                    .transition(.asymmetric(
                        insertion: .opacity.combined(with: .move(edge: .bottom)),
                        removal: .opacity
                    ))
                }
                TimelineView(.periodic(from: snapshot.startedAt, by: 1)) { context in
                    WatchControlStrip(
                        onSteer: onSteer,
                        onStop: onStop,
                        elapsed: max(0, context.date.timeIntervalSince(snapshot.startedAt)),
                        currentStep: snapshot.pocketStep,
                        currentSymbol: snapshot.pocketSymbol,
                        placeText: snapshot.pocketPlace,
                        stepCount: snapshot.actionStepCount,
                        expanded: stageExpanded,
                        onToggle: {
                            withAnimation(.spring(duration: 0.32)) { stageExpanded.toggle() }
                        }
                    )
                    .transaction { transaction in
                        transaction.animation = nil
                    }
                }
            }
            .lift()
        }
        .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 5)
        .frame(maxWidth: .infinity)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
    }
}

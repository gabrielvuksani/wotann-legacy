import SwiftUI

// The work feed: the first layer of a turn. While the agent works it shows EVERY step live (each tool
// call with its real target, the agent's thinking between actions, results, retries) so you watch it
// work; once finished it collapses to a one-line summary ("Worked for 9s, 4 steps") you can expand to
// see exactly what it did. Transparency you can watch live, then tidy away. Matches the locked .receipt.
struct WorkReceipt: View {
    let steps: [TurnStep]
    let elapsed: TimeInterval?
    let isRunning: Bool
    /// The answer has streamed but the turn is still settling (memory capture etc.) - several real
    /// seconds where "Working" after a finished-looking reply read as stuck.
    let hasAnswer: Bool
    @State private var expanded = false

    var body: some View {
        VStack(spacing: 0) {
            summaryRow
            if expanded || isRunning {
                stepsList
            }
        }
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hair, lineWidth: 0.5))
        .padding(.bottom, 13)
        .animation(.easeOut(duration: 0.2), value: steps.count)
    }

    private var summaryRow: some View {
        Button {
            withAnimation(.easeInOut(duration: 0.18)) { expanded.toggle() }
        } label: {
            HStack(spacing: 9) {
                Image(systemName: isRunning ? "circle.dotted" : "checkmark")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(isRunning ? Theme.working : Theme.ink3)
                Text(summaryText)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(1)
                Spacer(minLength: 8)
                if !isRunning {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Theme.ink3)
                        .rotationEffect(.degrees(expanded ? 0 : -90))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isRunning) // while running it stays expanded, showing live progress
    }

    // A steady "Working" while running - the live list below already shows every step, and echoing
    // the latest one here read as a duplicated row. A tidy tally once finished.
    private var summaryText: String {
        if isRunning { return hasAnswer ? "Finishing up" : "Working" }
        let n = steps.count
        let phrase = "\(n) step\(n == 1 ? "" : "s")"
        if let elapsed, elapsed >= 1 {
            return "Worked for \(Int(elapsed.rounded()))s \u{00B7} \(phrase)"
        }
        return "Worked \u{00B7} \(phrase)"
    }

    private var stepsList: some View {
        VStack(alignment: .leading, spacing: 0) {
            Rectangle().fill(Theme.hair).frame(height: 0.5)
            VStack(alignment: .leading, spacing: 5) {
                ForEach(steps) { step in
                    StepRow(step: step, isLast: step.id == steps.last?.id, running: isRunning)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        }
    }
}

// One line in the feed: a state glyph, the specific label, and (for run_command) the verbatim command.
private struct StepRow: View {
    let step: TurnStep
    let isLast: Bool
    let running: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            glyph
                .frame(width: 13)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.text)
                    .font(step.tone == .thinking
                          ? .system(size: 12.5).italic()
                          : .system(size: 12.5))
                    .foregroundStyle(textColor)
                if let browserPlan = step.browserPlan {
                    BrowserPlanReceiptView(receipt: browserPlan)
                        .padding(.top, 4)
                } else if let detail = step.detail {
                    Text(detail)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(2)
                        .truncationMode(.middle)
                }
            }
        }
        .padding(.vertical, 1)
        .transition(.opacity)
    }

    // A pulsing dot for the one still running; otherwise the step's own symbol, tinted by its outcome.
    @ViewBuilder private var glyph: some View {
        if step.tone == .running {
            PulsingDot()
        } else if step.tone == .failed {
            Image(systemName: "xmark")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.danger)
        } else {
            Image(systemName: step.symbol)
                .font(.system(size: 11))
                .foregroundStyle(step.tone == .thinking ? Theme.ink3 : Theme.ink3)
        }
    }

    private var textColor: Color {
        switch step.tone {
        case .running: return Theme.working
        case .failed: return Theme.danger
        case .thinking, .note: return Theme.ink3
        case .ok: return Theme.ink2
        }
    }
}

// A gently pulsing dot marking the step in flight, so the feed reads as alive without a busy spinner.
private struct PulsingDot: View {
    @State private var on = false
    var body: some View {
        Circle()
            .fill(Theme.working)
            .frame(width: 7, height: 7)
            .opacity(on ? 0.4 : 1)
            .animation(.easeInOut(duration: 0.7).repeatForever(autoreverses: true), value: on)
            .onAppear { on = true }
    }
}

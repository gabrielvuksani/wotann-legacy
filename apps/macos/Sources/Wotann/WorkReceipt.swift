import SwiftUI

// The collapsible work-receipt: the first layer of a turn. While the agent is working it shows the
// live steps; once finished it collapses to a one-line summary ("Worked for 9s, 4 steps") you can
// expand to see exactly what it did. Transparency on demand, not a wall of steps. Matches the locked
// design's .receipt.
struct WorkReceipt: View {
    let steps: [TurnStep]
    let elapsed: TimeInterval?
    let isRunning: Bool
    @State private var expanded = false

    // Collapse consecutive identical steps so an agent that calls the same tool twice in a row (e.g.
    // revising a document, then revising it again) reads as one "Revising the document", not two rows.
    private var displaySteps: [TurnStep] {
        var collapsed: [TurnStep] = []
        for step in steps where collapsed.last?.text != step.text {
            collapsed.append(step)
        }
        return collapsed
    }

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

    // The latest action while running; a tidy tally once finished.
    private var summaryText: String {
        if isRunning { return displaySteps.last?.text ?? "Working" }
        let n = displaySteps.count
        let phrase = "\(n) step\(n == 1 ? "" : "s")"
        if let elapsed, elapsed >= 1 {
            return "Worked for \(Int(elapsed.rounded()))s \u{00B7} \(phrase)"
        }
        return "Worked \u{00B7} \(phrase)"
    }

    private var stepsList: some View {
        VStack(alignment: .leading, spacing: 0) {
            Rectangle().fill(Theme.hair).frame(height: 0.5)
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(displaySteps.enumerated()), id: \.element.id) { index, step in
                    let live = isRunning && index == displaySteps.count - 1
                    HStack(spacing: 9) {
                        if live {
                            Circle().fill(Theme.working).frame(width: 7, height: 7)
                                .frame(width: 13)
                        } else {
                            Image(systemName: icon(for: step.text))
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.ink3)
                                .frame(width: 13)
                        }
                        Text(step.text)
                            .font(.system(size: 12.5))
                            .foregroundStyle(live ? Theme.working : Theme.ink2)
                    }
                    .padding(.vertical, 3)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        }
    }

    private func icon(for text: String) -> String {
        let t = text.lowercased()
        if t.contains("web") || t.contains("page") { return "globe" }
        if t.contains("read") { return "doc.text" }
        if t.contains("writ") { return "square.and.pencil" }
        if t.contains("search") { return "magnifyingglass" }
        if t.contains("form") || t.contains("click") { return "hand.tap" }
        if t.contains("memory") { return "brain" }
        if t.contains("open") { return "arrow.up.forward.app" }
        if t.contains("back") || t.contains("undo") { return "arrow.uturn.backward" }
        return "circle.fill"
    }
}

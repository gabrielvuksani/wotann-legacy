import SwiftUI

// The one live strip above the composer while Wotann works. It owns the live status - breathing dot,
// current step, elapsed, where - in a single compact line, with Steer/Stop always reachable. Tapping the
// status area opens the full Work Stage; the strip alone is the default so the keyboard area stays calm.
struct WatchControlStrip: View {
    let onSteer: () -> Void
    let onStop: () -> Void
    let elapsed: TimeInterval
    let currentStep: String?
    let currentSymbol: String
    let placeText: String?
    let stepCount: Int
    var expanded: Bool = false
    var onToggle: (() -> Void)?

    init(
        onSteer: @escaping () -> Void,
        onStop: @escaping () -> Void,
        elapsed: TimeInterval = 0,
        currentStep: String? = nil,
        currentSymbol: String = "sparkles",
        placeText: String? = nil,
        stepCount: Int = 0,
        expanded: Bool = false,
        onToggle: (() -> Void)? = nil
    ) {
        self.onSteer = onSteer
        self.onStop = onStop
        self.elapsed = elapsed
        self.currentStep = currentStep
        self.currentSymbol = currentSymbol.isEmpty ? "sparkles" : currentSymbol
        self.placeText = placeText
        self.stepCount = stepCount
        self.expanded = expanded
        self.onToggle = onToggle
    }

    var body: some View {
        HStack(spacing: 9) {
            statusArea
            Spacer(minLength: 4)
            Button {
                Tactile.selection()
                onSteer()
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "steeringwheel")
                        .font(.system(size: 10.5, weight: .semibold))
                    Text("Steer")
                        .font(.system(size: 11.5, weight: .bold))
                }
                .foregroundStyle(Ink.clay)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Ink.clayTint, in: Capsule())
                .overlay(Capsule().stroke(Ink.clayLine, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Grab the wheel")
            .layoutPriority(2)
            Button {
                Tactile.notify(.warning)
                onStop()
            } label: {
                Image(systemName: "stop.fill")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(Ink.onInk)
                    .frame(width: 27, height: 27)
                    .background(Ink.ink, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Stop Wotann")
            .layoutPriority(2)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }

    // The tappable left side: dot + step + time on one line, the quiet where/steps line under it only
    // when there is something to say. The chevron makes the watch window discoverable without chrome.
    private var statusArea: some View {
        Button {
            guard let onToggle else { return }
            Tactile.selection()
            onToggle()
        } label: {
            HStack(spacing: 8) {
                PulseDot()
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(stepText)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Ink.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .allowsTightening(true)
                        if elapsed >= 1 {
                            Text(watchClock(elapsed))
                                .font(.system(size: 10.5, weight: .semibold))
                                .foregroundStyle(Ink.ink3)
                                .monospacedDigit()
                        }
                    }
                    if let context = contextLine {
                        Text(context)
                            .font(.system(size: 10))
                            .foregroundStyle(Ink.ink3)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                }
                if onToggle != nil {
                    Image(systemName: expanded ? "chevron.down" : "chevron.up")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Ink.ink3)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(expanded ? "Hide the work window" : "Watch the work window")
        .frame(maxWidth: .infinity, alignment: .leading)
        .layoutPriority(1)
    }

    private var stepText: String {
        let clean = currentStep?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? "Working on your Mac" : clean
    }

    private var contextLine: String? {
        var parts: [String] = []
        if let place = placeText?.trimmingCharacters(in: .whitespacesAndNewlines), !place.isEmpty {
            parts.append(place)
        }
        if stepCount > 0 { parts.append("\(stepCount) \(stepCount == 1 ? "step" : "steps")") }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }
}

struct WatchElapsedChip: View {
    let elapsed: TimeInterval
    var compact = false

    var body: some View {
        HStack(spacing: compact ? 3 : 4) {
            Image(systemName: "timer")
                .font(.system(size: compact ? 8.5 : 9.5, weight: .bold))
            Text(watchClock(elapsed))
                .font(.system(size: compact ? 10 : 10.5, weight: .semibold))
                .monospacedDigit()
        }
        .foregroundStyle(Ink.ink3)
        .padding(.horizontal, compact ? 6 : 8)
        .padding(.vertical, compact ? 2.5 : 4)
        .background(Ink.sunk, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
    }
}

private func watchClock(_ elapsed: TimeInterval) -> String {
    let total = max(0, Int(elapsed))
    return String(format: "%d:%02d", total / 60, total % 60)
}
struct ComposerRunButton: View {
    let running: Bool
    let canSend: Bool
    let send: () -> Void
    let stop: () -> Void

    private var stopping: Bool { running && !canSend }
    private var enabled: Bool { running || canSend }
    private var symbol: String {
        if stopping { return "stop.fill" }
        return canSend ? "arrow.up" : "sparkle.magnifyingglass"
    }

    var body: some View {
        Button {
            guard enabled else { return }
            if stopping {
                Tactile.notify(.warning)
                stop()
            } else {
                send()
            }
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(iconTint)
                .frame(width: 36, height: 36)
                .background(fill, in: Circle())
                .overlay(Circle().stroke(stroke, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(stopping ? "Stop Wotann" : (canSend ? "Send" : "Ask Wotann"))
    }

    private var fill: Color {
        if stopping { return Ink.ink }
        return canSend ? Ink.clay : Ink.clayTint
    }

    private var iconTint: Color {
        if stopping || canSend { return Ink.onInk }
        return Ink.clay
    }

    private var stroke: Color {
        if stopping || canSend { return .clear }
        return Ink.clayLine
    }
}

import SwiftUI

// Compact controls for the "watch from pocket" surface. The card itself remains a semantic live view of
// the Mac; these controls expose the two actions the current backend can honestly honor from the phone:
// steer the running turn from the composer, or stop it between steps.
struct WatchControlStrip: View {
    let onSteer: () -> Void
    let onStop: () -> Void
    let elapsed: TimeInterval
    let currentStep: String?
    let currentSymbol: String
    let placeText: String?
    let stepCount: Int

    init(
        onSteer: @escaping () -> Void,
        onStop: @escaping () -> Void,
        elapsed: TimeInterval = 0,
        currentStep: String? = nil,
        currentSymbol: String = "sparkles",
        placeText: String? = nil,
        stepCount: Int = 0
    ) {
        self.onSteer = onSteer
        self.onStop = onStop
        self.elapsed = elapsed
        self.currentStep = currentStep
        self.currentSymbol = currentSymbol.isEmpty ? "sparkles" : currentSymbol
        self.placeText = placeText
        self.stepCount = stepCount
    }

    var body: some View {
        HStack(spacing: 9) {
            VStack(alignment: .leading, spacing: 3) {
                metadata
                HStack(spacing: 5) {
                    Image(systemName: currentSymbol)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(Ink.clay)
                        .frame(width: 13)
                    Text(stepText)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                        .lineLimit(1)
                        .minimumScaleFactor(0.78)
                        .allowsTightening(true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .layoutPriority(1)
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
        .padding(.vertical, 7)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }

    @ViewBuilder
    private var metadata: some View {
        if let place = cleanPlaceText {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    statusGroup
                    WatchMetaPill(symbol: "macwindow", text: place)
                }
                VStack(alignment: .leading, spacing: 3) {
                    statusGroup
                    WatchMetaPill(symbol: "macwindow", text: place, maxWidth: 168)
                }
            }
        } else {
            statusGroup
        }
    }

    private var statusGroup: some View {
        HStack(spacing: 6) {
            PulseDot()
            Text("LIVE")
                .font(.system(size: 9.5, weight: .heavy))
                .tracking(0.8)
                .foregroundStyle(Ink.clay)
            WatchElapsedChip(elapsed: elapsed, compact: true)
            if stepCount > 0 {
                WatchMetaPill(symbol: "checklist", text: "\(stepCount) steps")
            }
        }
    }

    private var stepText: String {
        let clean = currentStep?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? "Watching your Mac work" : clean
    }

    private var cleanPlaceText: String? {
        let clean = placeText?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? nil : clean
    }
}

private struct WatchMetaPill: View {
    let symbol: String
    let text: String
    var maxWidth: CGFloat?

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: symbol)
                .font(.system(size: 8.5, weight: .bold))
            Text(text)
                .font(.system(size: 9.5, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.78)
                .allowsTightening(true)
        }
        .foregroundStyle(Ink.ink3)
        .padding(.horizontal, 6)
        .padding(.vertical, 2.5)
        .background(Ink.sunk, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
        .frame(maxWidth: maxWidth, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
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

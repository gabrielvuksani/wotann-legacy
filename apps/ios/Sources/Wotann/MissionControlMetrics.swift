import SwiftUI

// The dashboard strip that makes the home read as mission control: real counts from the daemon, scoped by
// the project chip, with clay only spent on live or waiting-for-you state.
struct MissionSnapshot: View {
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let contextName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Kicker("Mission Control")
                Spacer(minLength: 8)
                Text(contextName)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(1)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
            HStack(spacing: 8) {
                MissionMetric(symbol: "hand.raised.fill", value: "\(needCount)", label: "Needs", highlighted: needCount > 0)
                MissionMetric(symbol: "dot.radiowaves.left.and.right", value: "\(runningCount)", label: "Live", highlighted: runningCount > 0)
                MissionMetric(symbol: "tray.full.fill", value: "\(recentCount)", label: "Recent", highlighted: false)
            }
        }
        .padding(11)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
    }
}

struct MissionMetric: View {
    let symbol: String
    let value: String
    let label: String
    let highlighted: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 0) {
                Image(systemName: symbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(highlighted ? Ink.clay : Ink.ink3)
                Spacer(minLength: 4)
                if highlighted { PulseDot() }
            }
            Text(value)
                .font(.display(22))
                .foregroundStyle(highlighted ? Ink.clayInk : Ink.ink)
                .monospacedDigit()
            Text(label)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Ink.ink3)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .background(highlighted ? Ink.clayTint : Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(highlighted ? Ink.clayLine : Ink.hair, lineWidth: 0.5))
    }
}

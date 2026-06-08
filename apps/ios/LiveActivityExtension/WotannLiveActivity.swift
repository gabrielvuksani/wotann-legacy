import ActivityKit
import SwiftUI
import WidgetKit

@main
struct WotannLiveActivityBundle: WidgetBundle {
    var body: some Widget {
        WotannLiveActivityWidget()
    }
}

struct WotannLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: WotannLiveActivityAttributes.self) { context in
            WotannLiveActivityLockView(state: context.state)
                .activityBackgroundTint(LivePalette.paper)
                .activitySystemActionForegroundColor(LivePalette.clay)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    LiveBadge(state: context.state)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LiveCounts(state: context.state)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(context.state.title)
                            .font(.headline)
                            .lineLimit(2)
                        Text(context.state.detail)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                Image(systemName: "dot.radiowaves.left.and.right")
                    .foregroundStyle(LivePalette.clay)
            } compactTrailing: {
                Text(context.state.runningCount > 1 ? "\(context.state.runningCount)" : "Live")
                    .font(.caption2.weight(.bold))
                    .monospacedDigit()
            } minimal: {
                Image(systemName: "bolt.fill")
                    .foregroundStyle(LivePalette.clay)
            }
        }
    }
}

private struct WotannLiveActivityLockView: View {
    let state: WotannLiveActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                LiveBadge(state: state)
                Spacer(minLength: 8)
                LiveCounts(state: state)
            }
            Text(state.title)
                .font(.system(size: 18, weight: .semibold, design: .serif))
                .foregroundStyle(LivePalette.ink)
                .lineLimit(2)
            Text(state.detail)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(LivePalette.ink2)
                .lineLimit(2)
            Text(state.macName)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(LivePalette.ink3)
                .lineLimit(1)
        }
        .padding(15)
    }
}

private struct LiveBadge: View {
    let state: WotannLiveActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(LivePalette.clay).frame(width: 7, height: 7)
            Text("WOTANN LIVE")
                .font(.system(size: 11, weight: .heavy))
                .tracking(0.6)
        }
        .foregroundStyle(LivePalette.clay)
        .lineLimit(1)
    }
}

private struct LiveCounts: View {
    let state: WotannLiveActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 7) {
            Label("\(state.runningCount)", systemImage: "dot.radiowaves.left.and.right")
            if state.needsYouCount > 0 {
                Label("\(state.needsYouCount)", systemImage: "hand.raised.fill")
                    .foregroundStyle(LivePalette.clay)
            }
        }
        .font(.system(size: 11, weight: .bold))
        .monospacedDigit()
        .foregroundStyle(LivePalette.ink2)
    }
}

private enum LivePalette {
    static let paper = Color(red: 0.94, green: 0.91, blue: 0.84)
    static let ink = Color(red: 0.12, green: 0.10, blue: 0.08)
    static let ink2 = Color(red: 0.34, green: 0.30, blue: 0.25)
    static let ink3 = Color(red: 0.48, green: 0.43, blue: 0.36)
    static let clay = Color(red: 0.78, green: 0.26, blue: 0.05)
}

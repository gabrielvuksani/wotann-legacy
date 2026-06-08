import Foundation

#if canImport(ActivityKit)
import ActivityKit

@MainActor
final class WotannLiveActivityController {
    static let shared = WotannLiveActivityController()

    private init() {}

    func sync(running sessions: [SessionSummary], needsYouCount: Int, macName: String?) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            await endAll()
            return
        }
        guard let lead = sessions.first else {
            await endAll()
            return
        }

        let state = WotannLiveActivityAttributes.ContentState(
            sessionId: lead.id,
            title: Self.activityTitle(lead.title),
            detail: Self.activityDetail(lead.preview),
            macName: Self.cleanMacName(macName),
            runningCount: max(1, sessions.count),
            needsYouCount: max(0, needsYouCount),
            updatedAt: Date()
        )
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(90))

        if let activity = Self.activity(for: lead.id) {
            await activity.update(content)
            return
        }

        await endAll()
        do {
            _ = try Activity<WotannLiveActivityAttributes>.request(
                attributes: WotannLiveActivityAttributes(),
                content: content,
                pushType: nil
            )
        } catch {
            // Live Activities can be disabled per device or unavailable in some debug environments.
        }
    }

    func endAll() async {
        for activity in Activity<WotannLiveActivityAttributes>.activities {
            var state = activity.content.state
            state.detail = "Done"
            state.runningCount = 0
            state.needsYouCount = 0
            state.updatedAt = Date()
            await activity.end(
                ActivityContent(state: state, staleDate: nil),
                dismissalPolicy: .after(Date().addingTimeInterval(60))
            )
        }
    }

    private static func activity(for sessionId: String) -> Activity<WotannLiveActivityAttributes>? {
        Activity<WotannLiveActivityAttributes>.activities.first { $0.content.state.sessionId == sessionId }
    }

    private static func activityTitle(_ raw: String) -> String {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.isEmpty || clean == "Untitled" { return "Working" }
        return clean.count > 54 ? String(clean.prefix(54)) + "..." : clean
    }

    private static func activityDetail(_ raw: String) -> String {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.isEmpty { return "Watching your Mac work" }
        return clean.count > 72 ? String(clean.prefix(72)) + "..." : clean
    }

    private static func cleanMacName(_ raw: String?) -> String {
        let clean = raw?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? "your Mac" : clean
    }
}
#else
@MainActor
final class WotannLiveActivityController {
    static let shared = WotannLiveActivityController()
    private init() {}
    func sync(running sessions: [SessionSummary], needsYouCount: Int, macName: String?) async {}
    func endAll() async {}
}
#endif

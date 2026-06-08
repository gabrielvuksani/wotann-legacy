import ActivityKit
import Foundation

struct WotannLiveActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var sessionId: String
        var title: String
        var detail: String
        var macName: String
        var runningCount: Int
        var needsYouCount: Int
        var updatedAt: Date
    }

    var surface: String = "work"
}

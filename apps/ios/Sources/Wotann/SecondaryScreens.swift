import SwiftUI

enum TabScrollMetrics {
    static let bottomTail: CGFloat = 112
}
// A plain serif screen header in the locked language, for the secondary tabs (which have no pushes,
// so they need no navigation bar).
struct ScreenHeader: View {
    let title: String
    var body: some View {
        HStack {
            Text(title).font(.display(28)).foregroundStyle(Ink.ink)
            Spacer()
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 10)
    }
}

// Activity: the cross-session feed of what the agent has been doing, from activity.recent.
enum BrowserReviewScope: String, CaseIterable, Identifiable {
    case all = "All"
    case actions = "Actions"
    case reads = "Reads"
    case verified = "Verified"
    case rollback = "Rollback"
    case failed = "Failed"

    var id: String { rawValue }

    var kindParam: String? {
        switch self {
        case .actions: return "action"
        case .reads: return "read"
        case .all, .verified, .rollback, .failed: return nil
        }
    }

    var okParam: Bool? {
        self == .failed ? false : nil
    }

    var verifiedParam: Bool? {
        self == .verified ? true : nil
    }

    var rollbackParam: String? {
        self == .rollback ? "attempted" : nil
    }
}

enum MemoryKindFilter: String, CaseIterable, Identifiable {
    case all = "All"
    case profile = "About you"
    case preference = "Prefs"
    case fact = "Facts"
    case episode = "Moments"

    var id: String { rawValue }
    var param: String? { self == .all ? nil : String(describing: self) }
}

enum MemorySourceFilter: String, CaseIterable, Identifiable {
    case all = "Any source"
    case conversation = "Chats"
    case manual = "Manual"
    case agent = "Agent"
    case scheduled = "Scheduled"
    case source = "Other"

    var id: String { rawValue }
    var param: String? { self == .all ? nil : String(describing: self) }
}

enum MemoryEditorMode: Identifiable {
    case create
    case edit(MemoryItem)

    var id: String {
        switch self {
        case .create: return "create"
        case .edit(let item): return item.id
        }
    }

    var title: String {
        switch self {
        case .create: return "Add Memory"
        case .edit: return "Correct Memory"
        }
    }
}

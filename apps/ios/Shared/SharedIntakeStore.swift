import Foundation

struct SharedIntakeItem: Codable, Equatable, Identifiable, Sendable {
    let id: UUID
    let prompt: String
    let source: String
    let createdAt: Date

    init(id: UUID = UUID(), prompt: String, source: String = "Share sheet", createdAt: Date = Date()) {
        self.id = id
        self.prompt = prompt
        self.source = source
        self.createdAt = createdAt
    }
}

enum SharedIntakeSource {
    static let shareSheet = "Share sheet"
    static let shortcuts = "Shortcuts"
    static let recipeShortcut = "Recipe Shortcut"
}

enum SharedIntakeStore {
    static let appGroup = "group.com.wotann.shared"
    private static let key = "wotann.pendingSharedIntake.v1"
    private static let maxItems = 12
    private static let maxPromptCharacters = 20_000

    static func enqueue(_ item: SharedIntakeItem) {
        var items = read()
        let trimmed = item.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        items.append(SharedIntakeItem(
            id: item.id,
            prompt: String(trimmed.prefix(maxPromptCharacters)),
            source: item.source,
            createdAt: item.createdAt
        ))
        write(Array(items.suffix(maxItems)))
    }

    static func drain() -> [SharedIntakeItem] {
        let items = read()
        write([])
        return items
    }

    private static func read() -> [SharedIntakeItem] {
        guard let data = defaults.data(forKey: key),
              let items = try? JSONDecoder().decode([SharedIntakeItem].self, from: data) else {
            return []
        }
        return items
    }

    private static func write(_ items: [SharedIntakeItem]) {
        guard let data = try? JSONEncoder().encode(items) else { return }
        defaults.set(data, forKey: key)
    }

    private static var defaults: UserDefaults {
        UserDefaults(suiteName: appGroup) ?? .standard
    }
}

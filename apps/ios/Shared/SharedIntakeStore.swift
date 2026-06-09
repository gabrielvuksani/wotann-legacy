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
    static let memoryShortcut = "Memory Shortcut"
    static let recipeShortcut = "Recipe Shortcut"
}

enum SharedIntakeStore {
    static let defaultAppGroup = "group.com.gabrielvuksani.wotann.shared"
    private static let key = "wotann.pendingSharedIntake.v1"
    private static let maxItems = 12
    private static let maxPromptCharacters = 20_000

    static var appGroup: String {
        let configured = Bundle.main.object(forInfoDictionaryKey: "WotannAppGroupIdentifier") as? String
        let clean = configured?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? defaultAppGroup : clean
    }

    @discardableResult
    static func enqueue(_ item: SharedIntakeItem) -> Bool {
        guard let defaults = appGroupDefaults else { return false }
        var items = read(from: defaults)
        let trimmed = item.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        items.append(SharedIntakeItem(
            id: item.id,
            prompt: String(trimmed.prefix(maxPromptCharacters)),
            source: item.source,
            createdAt: item.createdAt
        ))
        write(Array(items.suffix(maxItems)), to: defaults)
        return true
    }

    static func drain() -> [SharedIntakeItem] {
        guard let defaults = appGroupDefaults else { return [] }
        let items = read(from: defaults)
        write([], to: defaults)
        return items
    }

    private static func read(from defaults: UserDefaults) -> [SharedIntakeItem] {
        guard let data = defaults.data(forKey: key),
              let items = try? JSONDecoder().decode([SharedIntakeItem].self, from: data) else {
            return []
        }
        return items
    }

    private static func write(_ items: [SharedIntakeItem], to defaults: UserDefaults) {
        guard let data = try? JSONEncoder().encode(items) else { return }
        defaults.set(data, forKey: key)
    }

    private static var appGroupDefaults: UserDefaults? {
        UserDefaults(suiteName: appGroup)
    }
}

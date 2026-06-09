import AppIntents
import Foundation

enum WotannDestination: String, CaseIterable, Codable, Identifiable, Sendable {
    case workspace
    case artifacts
    case memory
    case you

    var id: String { rawValue }
}

enum WotannIntentStore {
    private static let destinationKey = "wotann.intent.destination.v1"

    static func route(to destination: WotannDestination) {
        defaults.set(destination.rawValue, forKey: destinationKey)
    }

    static func takeDestination() -> WotannDestination? {
        guard let raw = defaults.string(forKey: destinationKey),
              let destination = WotannDestination(rawValue: raw) else {
            return nil
        }
        defaults.removeObject(forKey: destinationKey)
        return destination
    }

    private static var defaults: UserDefaults {
        UserDefaults(suiteName: SharedIntakeStore.appGroup) ?? .standard
    }
}

extension WotannDestination: AppEnum {
    static var typeDisplayRepresentation: TypeDisplayRepresentation {
        TypeDisplayRepresentation(name: "Destination")
    }

    static var caseDisplayRepresentations: [WotannDestination: DisplayRepresentation] {
        [
            .workspace: DisplayRepresentation(title: "Workspace"),
            .artifacts: DisplayRepresentation(title: "Artifacts"),
            .memory: DisplayRepresentation(title: "Memory"),
            .you: DisplayRepresentation(title: "You")
        ]
    }
}

struct OpenWotannIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Wotann"
    static var description = IntentDescription("Open Wotann to a specific space.")
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "Destination")
    var destination: WotannDestination

    init() {
        destination = .workspace
    }

    init(destination: WotannDestination) {
        self.destination = destination
    }

    func perform() async throws -> some IntentResult {
        WotannIntentStore.route(to: destination)
        return .result()
    }
}

struct AskWotannIntent: AppIntent {
    static var title: LocalizedStringResource = "Ask Wotann"
    static var description = IntentDescription("Start a new Wotann task from Shortcuts or Siri.")
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "Prompt", requestValueDialog: "What should Wotann do?")
    var prompt: String

    init() {
        prompt = ""
    }

    init(prompt: String) {
        self.prompt = prompt
    }

    func perform() async throws -> some IntentResult {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .result() }
        WotannIntentStore.route(to: .workspace)
        SharedIntakeStore.enqueue(SharedIntakeItem(prompt: trimmed, source: SharedIntakeSource.shortcuts))
        return .result()
    }
}

struct RunWotannRecipeIntent: AppIntent {
    static var title: LocalizedStringResource = "Run Wotann Recipe"
    static var description = IntentDescription("Run a saved Wotann recipe by name.")
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "Recipe", requestValueDialog: "Which Wotann recipe should run?")
    var recipeName: String

    init() {
        recipeName = ""
    }

    init(recipeName: String) {
        self.recipeName = recipeName
    }

    func perform() async throws -> some IntentResult {
        let trimmed = recipeName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .result() }
        WotannIntentStore.route(to: .workspace)
        SharedIntakeStore.enqueue(SharedIntakeItem(prompt: trimmed, source: SharedIntakeSource.recipeShortcut))
        return .result()
    }
}

struct RememberWithWotannIntent: AppIntent {
    static var title: LocalizedStringResource = "Remember with Wotann"
    static var description = IntentDescription("Capture a thought or detail on your phone so Wotann can remember it on your Mac.")
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "Memory", requestValueDialog: "What should Wotann remember?")
    var memory: String

    init() {
        memory = ""
    }

    init(memory: String) {
        self.memory = memory
    }

    func perform() async throws -> some IntentResult {
        let trimmed = memory.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .result() }
        WotannIntentStore.route(to: .workspace)
        SharedIntakeStore.enqueue(SharedIntakeItem(
            prompt: "Remember this for me: \(trimmed)",
            source: SharedIntakeSource.memoryShortcut
        ))
        return .result()
    }
}

struct WotannShortcuts: AppShortcutsProvider {
    static var shortcutTileColor: ShortcutTileColor = .orange

    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenWotannIntent(destination: .workspace),
            phrases: [
                "Open \(.applicationName)",
                "Show \(.applicationName) workspace"
            ],
            shortTitle: "Open Wotann",
            systemImageName: "square.grid.2x2"
        )

        AppShortcut(
            intent: AskWotannIntent(),
            phrases: [
                "Ask \(.applicationName)",
                "Tell \(.applicationName)"
            ],
            shortTitle: "Ask Wotann",
            systemImageName: "sparkles"
        )

        AppShortcut(
            intent: OpenWotannIntent(destination: .memory),
            phrases: [
                "Open \(.applicationName) memory",
                "Show \(.applicationName) memory"
            ],
            shortTitle: "Open Memory",
            systemImageName: "bookmark"
        )

        AppShortcut(
            intent: OpenWotannIntent(destination: .artifacts),
            phrases: [
                "Open \(.applicationName) artifacts",
                "Show \(.applicationName) artifacts"
            ],
            shortTitle: "Open Artifacts",
            systemImageName: "doc.text"
        )

        AppShortcut(
            intent: RunWotannRecipeIntent(),
            phrases: [
                "Run a recipe in \(.applicationName)",
                "Run my \(.applicationName) recipe"
            ],
            shortTitle: "Run Recipe",
            systemImageName: "arrow.triangle.2.circlepath"
        )

        AppShortcut(
            intent: RememberWithWotannIntent(),
            phrases: [
                "Remember with \(.applicationName)",
                "Capture a memory in \(.applicationName)"
            ],
            shortTitle: "Remember",
            systemImageName: "bookmark.badge.plus"
        )
    }
}

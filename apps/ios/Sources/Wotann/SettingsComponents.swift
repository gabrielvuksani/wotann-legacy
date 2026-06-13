import SwiftUI

struct ChatImportPreviewRow: View {
    let preview: ChatImportPreview

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: preview.messageCount > 0 ? "bubble.left.and.bubble.right" : "exclamationmark.triangle")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(preview.messageCount > 0 ? Ink.ok : Ink.clayInk)
                .frame(width: 28, height: 28)
                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 7) {
                    Text(preview.sourceTitle)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                    Text(preview.detailTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(Ink.ink3)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Ink.sunk, in: Capsule())
                }
                Text(preview.firstPromptPreview)
                    .font(.system(size: 12))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(importFooter)
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Ink.paper, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Ink.hair, lineWidth: 0.5))
    }

    private var importFooter: String {
        var parts = [preview.countTitle]
        if let originalId = preview.originalId, !originalId.isEmpty {
            parts.append("source \(String(originalId.prefix(10)))")
        }
        if let last = preview.lastActivity {
            let when = shortRelative(last)
            if !when.isEmpty { parts.append(when) }
        }
        return parts.joined(separator: " · ")
    }
}

struct BrowserAccessNote: View {
    let symbol: String
    let title: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13))
                .foregroundStyle(Ink.ink2)
                .frame(width: 20)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                Text(text)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}

struct BrowserHostRow: View {
    let host: String
    let remove: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "globe")
                .font(.system(size: 13))
                .foregroundStyle(Ink.ink2)
                .frame(width: 20)
            Text(host)
                .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                .foregroundStyle(Ink.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(action: remove) {
                Image(systemName: "trash")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.clayInk)
                    .frame(width: 32, height: 32)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 9))
            }
            .buttonStyle(.plain)
        }
        .padding(10)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.hair, lineWidth: 0.5))
    }
}

struct ApiKeySheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var provider: String
    @Binding var apiKey: String
    @Binding var model: String
    @Binding var baseUrl: String
    let onSave: () -> Void

    private static let providers: [(value: String, title: String)] = [
        ("openai-compatible", "OpenAI"),
        ("gemini", "Google"),
        ("nvidia", "NVIDIA"),
        ("lmstudio", "LM Studio"),
        ("ollama", "Ollama"),
    ]

    private var isLocal: Bool { provider == "lmstudio" || provider == "ollama" }

    private var canSave: Bool {
        isLocal || apiKey.trimmingCharacters(in: .whitespacesAndNewlines).count >= 8
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Picker("Provider", selection: $provider) {
                    ForEach(Self.providers, id: \.value) { choice in
                        Text(choice.title).tag(choice.value)
                    }
                }
                .pickerStyle(.segmented)
                if !isLocal {
                    SecureField("API key", text: $apiKey)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(size: 14, design: .monospaced))
                        .padding(11)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                }
                TextField("Model (optional)", text: $model)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextField("Base URL (optional)", text: $baseUrl)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                Text(isLocal
                    ? "Runs your Mac's engine through \(provider == "lmstudio" ? "LM Studio" : "Ollama") on the Mac itself - keep it open there with a model loaded. Nothing leaves your computer."
                    : "Runs your Mac's engine on your own key instead of a signed-in plan. The key is stored only on your Mac (owner-only file).")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    onSave()
                    dismiss()
                } label: {
                    Label(isLocal ? "Use this server" : "Use this key", systemImage: isLocal ? "desktopcomputer" : "key")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(!canSave)
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Ink.paper)
            .navigationTitle("Use an API key")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}

struct McpAddServerSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var name: String
    @Binding var command: String
    @Binding var url: String
    @Binding var args: String
    @Binding var env: String
    let onSave: (_ checkAfterInstall: Bool) -> Void

    private var canSave: Bool {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasCommand = !command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasUrl = !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return !cleanName.isEmpty && hasCommand != hasUrl
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                TextField("Name, e.g. linear", text: $name)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextField("Command, e.g. npx", text: $command)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextField("URL, e.g. https://example.com/mcp", text: $url)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.system(size: 14, design: .monospaced))
                    .padding(11)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                TextEditor(text: $args)
                    .font(.system(size: 12, design: .monospaced))
                    .frame(minHeight: 62)
                    .padding(7)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
                Text("Args can be one per line, or one shell-style line with quotes.")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                TextEditor(text: $env)
                    .font(.system(size: 12, design: .monospaced))
                    .frame(minHeight: 76)
                    .padding(7)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
                Text("Env lines are KEY=value. Wotann writes only its own MCP config, redacts env values in review, then you can check tools before using it.")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    onSave(true)
                    dismiss()
                } label: {
                    Label("Add & Check", systemImage: "checkmark.shield")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(!canSave)
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Ink.paper)
            .navigationTitle("Add MCP Server")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        onSave(false)
                        dismiss()
                    }
                    .disabled(!canSave)
                }
            }
        }
    }
}

struct McpServerRow: View {
    let server: McpServerInfo
    let probe: McpServerProbe?
    let status: String?
    let checking: Bool
    let onProbe: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: server.disabled ? "pause.circle" : "puzzlepiece.extension")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(server.disabled ? Ink.ink3 : Ink.ink2)
                .frame(width: 20)
            VStack(alignment: .leading, spacing: 4) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(server.name)
                        .font(.system(size: 13.2, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(server.statusTitle.uppercased())
                        .font(.system(size: 8.8, weight: .bold))
                        .foregroundStyle(server.disabled ? Ink.ink3 : Ink.ink2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Ink.paper, in: Capsule())
                }
                Text(server.targetTitle)
                    .font(.system(size: 11.7, weight: .medium, design: .monospaced))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.sourceTitle)
                    .font(.system(size: 10.8, weight: .medium))
                    .foregroundStyle(Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.riskTitle)
                    .font(.system(size: 10.8, weight: .medium))
                    .foregroundStyle(server.riskLevel == "high" ? Ink.clayInk : Ink.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                McpReviewBadges(server: server)
                if !server.envKeys.isEmpty {
                    Text("\(server.envKeys.joined(separator: ", ")) values redacted")
                        .font(.system(size: 10.8, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    Button {
                        onProbe()
                    } label: {
                        Label(checking ? "Checking" : "Check tools", systemImage: checking ? "hourglass" : "checkmark.seal")
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(server.disabled ? Ink.ink3 : Ink.clayInk)
                    .disabled(checking || server.disabled || server.transport == "unknown")
                    if let status {
                        Text(status)
                            .font(.system(size: 10.8, weight: .medium))
                            .foregroundStyle(status.hasPrefix("Could") ? Ink.clayInk : Ink.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let probe {
                    Text(probe.boundary)
                        .font(.system(size: 10.8, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Ink.hair, lineWidth: 0.5))
    }
}

struct McpReviewBadges: View {
    let server: McpServerInfo

    private var badges: [String] {
        var values = [server.transport.uppercased(), server.sourceLabel]
        values.append(contentsOf: server.riskReasons.prefix(4))
        if !server.envKeys.isEmpty { values.append("Env redacted") }
        return values
    }

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 86), spacing: 5, alignment: .leading)], alignment: .leading, spacing: 5) {
            ForEach(badges, id: \.self) { badge in
                Text(badge)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(server.riskLevel == "high" ? Ink.clayInk : Ink.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.76)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 4)
                    .background(Ink.paper, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
        }
        .padding(.top, 2)
    }
}

struct StepperRow: View {
    let symbol: String
    let title: String
    let value: String
    let range: ClosedRange<Int>
    let binding: Binding<Int>

    var body: some View {
        Stepper(value: binding, in: range) {
            SettingTitle(symbol: symbol, title: title, value: value)
        }
        .settingCard()
    }
}

struct SettingTitle: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Ink.ink2).frame(width: 24)
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink2)
            Spacer()
            Text(value).font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
        }
    }
}

struct ModeButton: View {
    let title: String
    let active: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(active ? Ink.onInk : Ink.ink2)
                .frame(maxWidth: .infinity).padding(.vertical, 9)
                .background(active ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }
}

struct ReviewCard: View {
    let symbol: String
    let title: String
    let text: String
    let foot: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: symbol)
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Ink.ink)
                    Text(text).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(4)
                    if !foot.isEmpty {
                        Text(foot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            if let actionTitle, let action {
                Button(action: action) {
                    HStack(spacing: 7) {
                        Image(systemName: "arrow.uturn.backward").font(.system(size: 11, weight: .semibold))
                        Text(actionTitle).font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clayInk)
                    .frame(maxWidth: .infinity).padding(.vertical, 10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
        }
        .settingCard()
    }
}

struct BriefingMetric: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title.uppercased())
                .font(.system(size: 8.5, weight: .bold))
                .foregroundStyle(Ink.ink3)
            Text(value)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Ink.ink)
                .lineLimit(2)
                .minimumScaleFactor(0.82)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }
}

struct BriefingGoalRow: View {
    let symbol: String
    let label: String
    let goal: AutonomyBriefingGoal

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: symbol)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Ink.clay)
                .frame(width: 24, height: 24)
                .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 2) {
                Text(label.uppercased())
                    .font(.system(size: 8.5, weight: .bold))
                    .foregroundStyle(Ink.ink3)
                Text(goal.title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text([goal.queueDetail, goal.reason, goal.modeTitle].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }
}

struct BriefingRunRow: View {
    let run: AutonomyBriefingRun
    let review: () -> Void
    let resume: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 9) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 24, height: 24)
                    .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 8))
                VStack(alignment: .leading, spacing: 2) {
                    Text(run.outcomeTitle.uppercased())
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Ink.ink3)
                    Text(run.goalTitle)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if !run.note.isEmpty {
                        Text(run.note)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Ink.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 7) {
                Button(action: review) {
                    rowAction("Reviewed", symbol: "checkmark")
                }
                .buttonStyle(.plain)
                Button(action: resume) {
                    rowAction("Resume goal", symbol: "arrow.clockwise", filled: true)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(9)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }

    private func rowAction(_ title: String, symbol: String, filled: Bool = false) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol)
                .font(.system(size: 10, weight: .semibold))
            Text(title)
                .font(.system(size: 11.5, weight: .semibold))
        }
        .foregroundStyle(filled ? Ink.onInk : Ink.clayInk)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(filled ? Ink.ink : Ink.card, in: RoundedRectangle(cornerRadius: 9))
    }
}

struct GoalCard: View {
    let goal: AutonomyGoal
    let autonomyMode: String
    let recentAppEvents: [AutonomyBriefingAppEvent]
    let run: () -> Void
    let toggleStatus: () -> Void
    let toggleMode: () -> Void
    let updateCadence: (String) -> Void
    let updateFileTrigger: (String) -> Void
    let updateAppEventTrigger: (String) -> Void
    let makeLocationEvent: (LocationTriggerPhase) async -> String?
    let delete: () -> Void
    @State private var draftTriggerPath = ""
    @State private var draftTriggerKind = "file_change"
    @State private var showsFileTriggerEditor = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: goal.mode == "act" ? "bolt" : "target")
                    .opacity(goal.isActive ? 1 : 0.55)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 7) {
                        Text(goal.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Ink.ink)
                        Text(goal.statusTitle.uppercased())
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(goal.isActive ? Ink.clay : Ink.ink3)
                            .padding(.horizontal, 6).padding(.vertical, 3)
                            .background(goal.isActive ? Ink.clayTint : Ink.sunk, in: Capsule())
                    }
                    Text(goal.prompt).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(3)
                    Text(goalFoot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            Menu {
                ForEach(goalCadenceChoices, id: \.value) { choice in
                    Button(choice.title) {
                        showsFileTriggerEditor = false
                        updateCadence(choice.value)
                    }
                }
                Divider()
                Button("File changes") {
                    draftTriggerKind = "file_change"
                    showsFileTriggerEditor = true
                    if draftTriggerPath.isEmpty {
                        draftTriggerPath = goal.triggerPath ?? ""
                    }
                }
                Button("App event") {
                    draftTriggerKind = "app_event"
                    showsFileTriggerEditor = true
                    if draftTriggerPath.isEmpty {
                        draftTriggerPath = goal.triggerPath ?? ""
                    }
                }
                Button("Calendar meeting") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Calendar: meeting starts"
                    showsFileTriggerEditor = true
                }
                Button("Reminder due") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Reminders: reminder due"
                    showsFileTriggerEditor = true
                }
                Button("Unread mail") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Mail: unread message"
                    showsFileTriggerEditor = true
                }
                Button("Note changed") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Notes: note changed"
                    showsFileTriggerEditor = true
                }
                Button("Music playing") {
                    draftTriggerKind = "app_event"
                    draftTriggerPath = "Music: track playing"
                    showsFileTriggerEditor = true
                }
                if !recentAppEvents.isEmpty {
                    Divider()
                    ForEach(recentAppEvents) { event in
                        Button(event.shortTitle) {
                            draftTriggerKind = "app_event"
                            draftTriggerPath = event.event
                            showsFileTriggerEditor = true
                        }
                    }
                }
                Button("Arrive here") { fillCurrentLocationTrigger(.enter) }
                Button("Leave here") { fillCurrentLocationTrigger(.exit) }
            } label: {
                SettingTitle(symbol: goalTriggerSymbol, title: "Trigger", value: goal.triggerTitle)
                    .padding(10)
                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
            }
            .buttonStyle(.plain)
            if goal.isFileTrigger || goal.isAppEventTrigger || showsFileTriggerEditor {
                HStack(spacing: 6) {
                    TextField(editorPlaceholder, text: $draftTriggerPath)
                        .font(.system(size: 12, design: .monospaced))
                        .padding(10)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button {
                        if editorTriggerKind == "app_event" {
                            updateAppEventTrigger(draftTriggerPath)
                        } else {
                            updateFileTrigger(draftTriggerPath)
                        }
                        showsFileTriggerEditor = false
                    } label: {
                        Image(systemName: "checkmark")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Ink.onInk)
                            .frame(width: 38).padding(.vertical, 9)
                            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                    .disabled(draftTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                              (editorTriggerKind == goal.triggerKind &&
                               draftTriggerPath.trimmingCharacters(in: .whitespacesAndNewlines) == (goal.triggerPath ?? "")))
                }
            }
            HStack(spacing: 6) {
                goalButton("Run", "play.fill", disabled: !goal.isActive || (goal.mode == "act" && !actRunsAllowed), action: run)
                goalButton(goal.isActive ? "Pause" : "Resume", goal.isActive ? "pause.fill" : "play", action: toggleStatus)
                goalButton(goal.mode == "act" ? "Prepare" : "Act", "arrow.triangle.2.circlepath", action: toggleMode)
                Button(action: delete) {
                    Image(systemName: "trash").font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .frame(width: 34).padding(.vertical, 9)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            if goal.mode == "act" && !actRunsAllowed {
                Text("Act goals run when Autonomy is On or Autopilot.")
                    .font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
            }
        }
        .settingCard()
        .task(id: "\(goal.triggerKind)-\(goal.triggerPath ?? "")") {
            draftTriggerPath = goal.triggerPath ?? ""
            draftTriggerKind = goal.isAppEventTrigger ? "app_event" : "file_change"
        }
    }

    private var editorTriggerKind: String {
        showsFileTriggerEditor ? draftTriggerKind : (goal.isAppEventTrigger ? "app_event" : "file_change")
    }

    private var editorPlaceholder: String {
        editorTriggerKind == "app_event" ? "Calendar, Reminders, Mail, Notes, Music, or Location event" : "Workspace path to watch"
    }

    private var goalTriggerSymbol: String {
        if goal.isFileTrigger { return "doc.text" }
        if goal.isAppEventTrigger, let path = goal.triggerPath, LocationTriggerEvent.parse(path) != nil { return "location.circle" }
        if goal.isAppEventTrigger { return "app.badge" }
        return "calendar"
    }

    private var actRunsAllowed: Bool {
        autonomyMode == "on" || autonomyMode == "autopilot"
    }

    private func fillCurrentLocationTrigger(_ phase: LocationTriggerPhase) {
        Task {
            guard let event = await makeLocationEvent(phase) else { return }
            draftTriggerKind = "app_event"
            draftTriggerPath = event
            showsFileTriggerEditor = true
        }
    }

    private func goalButton(_ title: String, _ symbol: String, disabled: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: symbol).font(.system(size: 10, weight: .semibold))
                Text(title).font(.system(size: 11.5, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(disabled ? Ink.ink3 : Ink.clayInk)
            .frame(maxWidth: .infinity).padding(.vertical, 9)
            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
    }

    private var goalFoot: String {
        var parts = [goal.triggerDetailTitle, goal.modeTitle, "\(goal.runCount) run\(goal.runCount == 1 ? "" : "s")"]
        if let last = goal.lastRunAt {
            let rel = shortRelative(last)
            if !rel.isEmpty { parts.append("last \(rel)") }
        }
        return parts.joined(separator: " \u{00B7} ")
    }
}

struct GoalRunCard: View {
    let run: AutonomyGoalRun
    let open: () -> Void
    let resume: () -> Void
    let review: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 11) {
                ClayGlyph(symbol: runIcon)
                VStack(alignment: .leading, spacing: 4) {
                    Text(run.goalTitle)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                    Text(runDetail)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Ink.ink2)
                    if !run.note.isEmpty {
                        Text(run.note)
                            .font(.system(size: 11.5))
                            .foregroundStyle(Ink.ink3)
                            .lineLimit(2)
                    }
                    Text(shortRelative(run.ranAt))
                        .font(.system(size: 10.5))
                        .foregroundStyle(Ink.ink3)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                Button(action: open) {
                    runButtonLabel("Open run", symbol: "arrow.up.forward")
                }
                .buttonStyle(.plain)
                if run.canResume {
                    Button(action: resume) {
                        runButtonLabel("Resume goal", symbol: "arrow.clockwise", filled: true)
                    }
                    .buttonStyle(.plain)
                }
                if run.canReview {
                    Button(action: review) {
                        runButtonLabel("Reviewed", symbol: "checkmark")
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .settingCard()
    }

    private func runButtonLabel(_ title: String, symbol: String, filled: Bool = false) -> some View {
        HStack(spacing: 7) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
        }
        .foregroundStyle(filled ? Ink.onInk : Ink.clayInk)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(filled ? Ink.ink : Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
    }

    private var runDetail: String {
        [run.outcomeTitle, run.sourceTitle, run.cadenceTitle, run.modeTitle, run.accessTitle].joined(separator: " \u{00B7} ")
    }

    private var runIcon: String {
        switch run.source {
        case "scheduler": return "clock.arrow.circlepath"
        case "trigger": return "bolt.fill"
        default: return "play.fill"
        }
    }
}

extension View {
    func settingCard() -> some View {
        self
            .padding(13)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }
}

import SwiftUI

// The message box used on Today and in a Thread. It grows with the text up to a few lines
// (Enter sends, Shift+Enter starts a new line), and while the agent is working the send button
// becomes a stop button. The parent owns the text and decides what send and stop do.
struct Composer: View {
    @Binding var text: String
    var placeholder: String = "Message Wotann"
    var isRunning: Bool = false
    let onSend: () -> Void
    var onStop: (() -> Void)? = nil
    // When provided, a control row appears inside the composer with the conversation's access level.
    var accessLevel: AccessLevel? = nil
    var onAccessChange: ((AccessLevel) -> Void)? = nil
    // When models are provided, a model + reasoning pill joins the control row. The selection is the
    // conversation's chosen model/effort (nil falls back to the default), and onModelChange persists
    // it - the third argument is the provider kind for a pick outside the active group (nil = the
    // active provider), which pins the conversation to that provider.
    var models: [ModelOption] = []
    var modelGroups: [ModelGroup] = []
    var selectedModel: String? = nil
    var selectedEffort: String? = nil
    var selectedProvider: String? = nil
    var defaultModelId: String = ""
    var onModelChange: ((String, String?, String?) -> Void)? = nil
    // When a project handler is provided, a project pill joins the row: file this conversation under
    // a project (or keep it loose). The selection is the conversation's project id (nil = loose).
    var projects: [Project] = []
    var selectedProjectId: String? = nil
    var onProjectChange: ((String?) -> Void)? = nil
    // When provided, a "New project" option joins the project dropdown to create one inline.
    var onNewProject: (() -> Void)? = nil

    @State private var hover = false
    @State private var focused = false
    @State private var fieldHeight: CGFloat = 21
    @State private var voice = VoiceDictation()
    @State private var voiceBaseText = ""

    private var canSend: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            // The message field gets the full width on top; the controls and send share one balanced
            // bottom row (controls left, send right) - the premium composer shape, not a send button
            // floating up next to the first line.
            GrowingComposerField(
                text: $text,
                isFocused: $focused,
                height: $fieldHeight,
                placeholder: placeholder,
                onSubmit: { if !isRunning { submit() } } // while it works you stop it, not send again
            )
            .frame(height: fieldHeight) // an exact height; the field never stretches to fill
            .padding(.horizontal, 15)
            .padding(.top, 12)
            .padding(.bottom, 6)

            if let voiceError = voice.error {
                Text(voiceError)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .lineLimit(1)
                    .padding(.horizontal, 15)
                    .padding(.bottom, 6)
            }

            bottomRow
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.card)
                .strokeBorder(
                    focused ? Theme.accent.opacity(0.5) : (hover ? Theme.ink.opacity(0.22) : Theme.hair2),
                    lineWidth: focused ? 1 : 0.5
                )
        )
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
        .onDisappear { voice.stop() }
    }

    // Provider sections with anything to offer; the menu groups only when there is a real choice.
    private var visibleGroups: [ModelGroup] {
        modelGroups.filter { !$0.models.isEmpty }
    }

    // The model the pill currently reflects: the explicit selection, else the default. A pinned
    // conversation's model may live outside the active menu, so the groups are searched too.
    private var currentModel: ModelOption? {
        let id = selectedModel ?? defaultModelId
        return models.first { $0.id == id } ?? modelGroups.flatMap(\.models).first { $0.id == id }
    }

    // The plain-language label for the chosen effort ("Fast"/"High"/"Max"), or nil when none is set.
    private var currentEffortLabel: String? {
        guard let selectedEffort, let model = currentModel else { return nil }
        return model.efforts.first { $0.value == selectedEffort }?.label
    }

    // The pinned provider's section label ("Ollama"), shown on the pill so a conversation running
    // off the active provider says so at a glance. Nil when the chat follows the active provider.
    private var pinnedProviderLabel: String? {
        guard let selectedProvider else { return nil }
        return visibleGroups.first { $0.kind == selectedProvider && !$0.active }?.label
    }

    private var suggestedModels: [SuggestedModel] {
        guard models.count > 12 || visibleGroups.contains(where: { $0.models.count > 12 }) else { return [] }
        var seen = Set<String>()
        var picks: [SuggestedModel] = []
        func add(_ option: ModelOption?, provider: String?, providerLabel: String?) {
            guard let option else { return }
            let key = "\(provider ?? "active"):\(option.id)"
            guard seen.insert(key).inserted else { return }
            picks.append(SuggestedModel(option: option, provider: provider, providerLabel: providerLabel))
        }

        if let selectedProvider, let currentModel {
            let group = visibleGroups.first { $0.kind == selectedProvider }
            add(currentModel, provider: selectedProvider, providerLabel: group?.label)
        } else {
            add(currentModel, provider: nil, providerLabel: nil)
        }

        if visibleGroups.isEmpty {
            add(models.first(where: { $0.isDefault }), provider: nil, providerLabel: nil)
            add(models.first, provider: nil, providerLabel: nil)
        } else {
            for group in visibleGroups {
                let provider = group.active ? nil : group.kind
                let label = visibleGroups.count > 1 ? group.label : nil
                add(group.models.first(where: { $0.isDefault }), provider: provider, providerLabel: label)
                add(group.models.first, provider: provider, providerLabel: label)
            }
        }
        return Array(picks.prefix(6))
    }

    // The project this conversation is filed under, or nil for a loose chat.
    private var currentProject: Project? {
        guard let selectedProjectId else { return nil }
        return projects.first { $0.id == selectedProjectId }
    }

    // The single balanced bottom row: how much this conversation may do on its own (access) and which
    // project it is filed under on the left, the model + reasoning on the right, and the send button
    // at the far right - aligned, the way a premium composer reads.
    private var bottomRow: some View {
        HStack(spacing: 8) {
            if let accessLevel, let onAccessChange {
                Menu {
                    ForEach(AccessLevel.allCases) { option in
                        Button { onAccessChange(option) } label: { Label(option.label, systemImage: option.symbol) }
                    }
                    Text("Opening a new website or anything on your Mac always asks, even on Full.")
                } label: {
                    AccessPill(level: accessLevel)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }

            if let onProjectChange {
                Menu {
                    Button("No project") { onProjectChange(nil) }
                    if !projects.isEmpty { Divider() }
                    ForEach(projects) { project in
                        Button(project.name) { onProjectChange(project.id) }
                    }
                    if let onNewProject {
                        Divider()
                        Button("New project\u{2026}") { onNewProject() }
                    }
                } label: {
                    ProjectPill(name: currentProject?.name ?? "No project", color: currentProject?.color)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }

            Spacer(minLength: 0)

            // Offered when the active provider has a menu OR any configured provider does - a local
            // server that is down must not hide the pill and strand the user on it.
            if !models.isEmpty || !visibleGroups.isEmpty, let onModelChange {
                Menu {
                    if !suggestedModels.isEmpty {
                        Section("Suggested") {
                            suggestedModelEntries(suggestedModels, change: onModelChange)
                        }
                    }
                    // With more than one configured provider the menu groups by provider; picking
                    // outside the active section pins the conversation to that provider. Groups also
                    // render when the active menu is empty, so the headers explain what remains.
                    if visibleGroups.count > 1 || models.isEmpty {
                        ForEach(visibleGroups) { group in
                            Section(group.label) {
                                modelEntries(group.models, provider: group.active ? nil : group.kind, change: onModelChange)
                            }
                        }
                    } else {
                        modelEntries(models, provider: nil, change: onModelChange)
                    }
                } label: {
                    // One composed string: trailing sibling Texts inside a borderless Menu label
                    // render unreliably on macOS, which silently dropped the provider hint.
                    ModelPill(
                        name: [currentModel?.label ?? selectedModel ?? "Model", pinnedProviderLabel]
                            .compactMap { $0 }
                            .joined(separator: " \u{00B7} "),
                        effort: currentEffortLabel
                    )
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }

            voiceButton
            actionButton
        }
        .padding(.leading, 12)
        .padding(.trailing, 8)
        .padding(.bottom, 8)
        .padding(.top, 2)
    }

    @ViewBuilder private func suggestedModelEntries(
        _ options: [SuggestedModel],
        change: @escaping (String, String?, String?) -> Void
    ) -> some View {
        ForEach(options) { pick in
            if pick.option.efforts.isEmpty {
                Button(pick.label) { change(pick.option.id, nil, pick.provider) }
            } else {
                Menu(pick.label) {
                    ForEach(pick.option.efforts) { effort in
                        Button(effort.label) { change(pick.option.id, effort.value, pick.provider) }
                    }
                }
            }
        }
    }

    // One provider's models as menu entries. A model with an effort ladder opens a submenu of
    // efforts; one without (local models, NVIDIA's hosted ids) is picked directly - an empty
    // submenu used to make those models unselectable.
    @ViewBuilder private func modelEntries(
        _ options: [ModelOption],
        provider: String?,
        change: @escaping (String, String?, String?) -> Void
    ) -> some View {
        ForEach(options) { option in
            if option.efforts.isEmpty {
                Button(option.menuLabel) { change(option.id, nil, provider) }
            } else {
                Menu(option.menuLabel) {
                    ForEach(option.efforts) { effort in
                        Button(effort.label) { change(option.id, effort.value, provider) }
                    }
                }
            }
        }
    }

    @ViewBuilder private var actionButton: some View {
        if isRunning, let onStop {
            Button(action: onStop) {
                sendCircle(active: true) {
                    Image(systemName: "stop.fill").font(.system(size: 11, weight: .semibold))
                }
            }
            .buttonStyle(.plain)
            .help("Stop")
        } else {
            Button(action: submit) {
                sendCircle(active: canSend) {
                    Image(systemName: "arrow.up").font(.system(size: 13, weight: .semibold))
                }
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .help("Send")
        }
    }

    private var voiceButton: some View {
        Button(action: toggleVoice) {
            sendCircle(active: voice.isRecording) {
                Image(systemName: voice.isRecording ? "stop.circle.fill" : "mic")
                    .font(.system(size: voice.isRecording ? 12 : 13, weight: .semibold))
            }
        }
        .buttonStyle(.plain)
        .help(voice.isRecording ? "Stop dictation" : "Dictate")
    }

    private func toggleVoice() {
        if voice.isRecording {
            voice.stop()
            focused = true
            return
        }
        voiceBaseText = text
        Task {
            await voice.start { transcript in
                text = mergedVoiceText(transcript)
            }
            if voice.isRecording { focused = true }
        }
    }

    private func mergedVoiceText(_ transcript: String) -> String {
        let cleanBase = voiceBaseText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanBase.isEmpty else { return transcript }
        return "\(cleanBase) \(transcript)"
    }

    // A round send button that reads as intentional in both states: a quiet idle circle with a hairline,
    // then a solid ink circle with contrast-correct glyph and a soft shadow when ready.
    private func sendCircle<Glyph: View>(active: Bool, @ViewBuilder _ glyph: () -> Glyph) -> some View {
        ZStack {
            Circle().fill(active ? Theme.ink : Theme.ink.opacity(0.05))
            if !active { Circle().strokeBorder(Theme.hair2, lineWidth: 0.5) }
            glyph().foregroundStyle(active ? Theme.onInk : Theme.ink3)
        }
        .frame(width: 28, height: 28)
        .shadow(color: .black.opacity(active ? 0.22 : 0), radius: 4, y: 1.5)
        .animation(.easeOut(duration: 0.16), value: active)
    }

    private func submit() {
        guard canSend else { return }
        onSend()
    }
}

private struct SuggestedModel: Identifiable {
    let option: ModelOption
    let provider: String?
    let providerLabel: String?

    var id: String { "\(provider ?? "active"):\(option.id)" }

    var label: String {
        guard let providerLabel, !providerLabel.isEmpty else { return option.label }
        return "\(option.label) \u{00B7} \(providerLabel)"
    }
}

// The access-level pill in the composer. Full access wears the clay accent, a quiet signal that the
// conversation can act on its own; ask and read stay neutral ink.
private struct AccessPill: View {
    let level: AccessLevel
    private var isFull: Bool { level == .full }

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: level.symbol).font(.system(size: 10, weight: .semibold))
            Text(level.label).font(.system(size: 11.5, weight: .medium))
            Image(systemName: "chevron.down").font(.system(size: 7.5, weight: .bold)).opacity(0.55)
        }
        .foregroundStyle(isFull ? Theme.accent : Theme.ink2)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(isFull ? Theme.accentSoft : Theme.ink.opacity(0.05)))
    }
}

// The project pill in the composer. Shows the project's color dot (tying to the sidebar tiles) and
// name, or a grid mark and "No project" for a loose chat. Quiet neutral ink.
private struct ProjectPill: View {
    let name: String
    let color: Color?

    var body: some View {
        HStack(spacing: 5) {
            if let color {
                Circle().fill(color).frame(width: 8, height: 8)
            } else {
                Image(systemName: "square.grid.2x2").font(.system(size: 10, weight: .semibold))
            }
            Text(name).font(.system(size: 11.5, weight: .medium))
            Image(systemName: "chevron.down").font(.system(size: 7.5, weight: .bold)).opacity(0.55)
        }
        .foregroundStyle(Theme.ink2)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(Theme.ink.opacity(0.05)))
    }
}

// The model + reasoning pill in the composer. Quiet neutral ink (the model is plumbing, not a
// warning): the model's name - with the pinned provider's name composed in when this conversation
// runs off the active provider - and the chosen effort as a trailing detail when one is set.
private struct ModelPill: View {
    let name: String
    let effort: String?

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "cpu").font(.system(size: 10, weight: .semibold))
            Text(name).font(.system(size: 11.5, weight: .medium))
            if let effort {
                Text(effort).font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.ink3)
            }
            Image(systemName: "chevron.down").font(.system(size: 7.5, weight: .bold)).opacity(0.55)
        }
        .foregroundStyle(Theme.ink2)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(Theme.ink.opacity(0.05)))
    }
}

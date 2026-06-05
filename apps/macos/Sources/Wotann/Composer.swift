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
    // conversation's chosen model/effort (nil falls back to the default), and onModelChange persists it.
    var models: [ModelOption] = []
    var selectedModel: String? = nil
    var selectedEffort: String? = nil
    var defaultModelId: String = ""
    var onModelChange: ((String, String?) -> Void)? = nil
    // When a project handler is provided, a project pill joins the row: file this conversation under
    // a project (or keep it loose). The selection is the conversation's project id (nil = loose).
    var projects: [Project] = []
    var selectedProjectId: String? = nil
    var onProjectChange: ((String?) -> Void)? = nil

    @State private var hover = false
    @State private var focused = false
    @State private var fieldHeight: CGFloat = 21

    private var canSend: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .bottom, spacing: 8) {
                GrowingComposerField(
                    text: $text,
                    isFocused: $focused,
                    height: $fieldHeight,
                    placeholder: placeholder,
                    onSubmit: { if !isRunning { submit() } } // while it works you stop it, not send again
                )
                .frame(height: fieldHeight) // an exact height; the field never stretches to fill
                .padding(.vertical, 4)
                actionButton
            }
            .padding(.leading, 14)
            .padding(.trailing, 6)
            .padding(.vertical, 5)

            if hasControls {
                controlRow
            }
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(
                    focused ? Theme.accent.opacity(0.5) : (hover ? Theme.ink.opacity(0.24) : Theme.hair2),
                    lineWidth: focused ? 1 : 0.5
                )
        )
        .shadow(color: .black.opacity(hover ? 0.06 : 0.03), radius: hover ? 9 : 5, y: hover ? 4 : 2)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }

    private var hasControls: Bool {
        (accessLevel != nil && onAccessChange != nil)
            || (!models.isEmpty && onModelChange != nil)
            || onProjectChange != nil
    }

    // The model the pill currently reflects: the explicit selection, else the default.
    private var currentModel: ModelOption? {
        let id = selectedModel ?? defaultModelId
        return models.first { $0.id == id }
    }

    // The plain-language label for the chosen effort ("Fast"/"High"/"Max"), or nil when none is set.
    private var currentEffortLabel: String? {
        guard let selectedEffort, let model = currentModel else { return nil }
        return model.efforts.first { $0.value == selectedEffort }?.label
    }

    // The project this conversation is filed under, or nil for a loose chat.
    private var currentProject: Project? {
        guard let selectedProjectId else { return nil }
        return projects.first { $0.id == selectedProjectId }
    }

    // The controls under the message field: how much this conversation may do on its own (access),
    // which project it is filed under, and the model + reasoning effort it runs on (right-aligned).
    private var controlRow: some View {
        HStack(spacing: 8) {
            if let accessLevel, let onAccessChange {
                Menu {
                    ForEach(AccessLevel.allCases) { option in
                        Button { onAccessChange(option) } label: { Label(option.label, systemImage: option.symbol) }
                    }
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
                } label: {
                    ProjectPill(name: currentProject?.name ?? "No project", color: currentProject?.color)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }

            Spacer(minLength: 0)

            if !models.isEmpty, let onModelChange {
                Menu {
                    ForEach(models) { option in
                        Menu(option.label) {
                            ForEach(option.efforts) { effort in
                                Button(effort.label) { onModelChange(option.id, effort.value) }
                            }
                        }
                    }
                } label: {
                    ModelPill(name: currentModel?.label ?? "Model", effort: currentEffortLabel)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }
        }
        .padding(.leading, 10)
        .padding(.trailing, 8)
        .padding(.bottom, 7)
        .padding(.top, 1)
    }

    @ViewBuilder private var actionButton: some View {
        if isRunning, let onStop {
            Button(action: onStop) {
                buttonShape(filled: true) {
                    Image(systemName: "stop.fill").font(.system(size: 11, weight: .semibold))
                }
            }
            .buttonStyle(.plain)
            .help("Stop")
        } else {
            Button(action: submit) {
                buttonShape(filled: canSend) {
                    Image(systemName: "arrow.up").font(.system(size: 12, weight: .semibold))
                }
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
            .help("Send")
        }
    }

    private func buttonShape<Glyph: View>(filled: Bool, @ViewBuilder _ glyph: () -> Glyph) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8).fill(filled ? Theme.ink : Theme.ink.opacity(0.25))
            glyph().foregroundStyle(.white)
        }
        .frame(width: 27, height: 27)
    }

    private func submit() {
        guard canSend else { return }
        onSend()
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
// warning): the model's name, and the chosen effort as a trailing detail when one is set.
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

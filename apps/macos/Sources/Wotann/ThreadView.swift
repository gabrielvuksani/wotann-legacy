import SwiftUI
import AppKit

// Copy a message to the system clipboard. Right-click any message to use it.
private func copyToClipboard(_ text: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
}

// One conversation. User messages on the right, the agent's live turn on the left with its
// steps, streamed answer, and any consent gate rendered inline.
struct ThreadView: View {
    let model: ThreadViewModel
    let onClose: () -> Void
    @State private var draft = ""

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(model.entries) { entry in
                        EntryView(entry: entry, model: model)
                    }
                    if let error = model.connectionError {
                        Label(error, systemImage: "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(Theme.accent)
                    }
                }
                .padding(.horizontal, 36)
                .padding(.vertical, 24)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .center)
            }
            composer
        }
        .background(Theme.paper)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Button(action: onClose) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                    .frame(width: 26, height: 26)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 7))
                    .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.hair, lineWidth: 0.5))
            }
            .buttonStyle(.plain)
            Text(model.title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.ink)
            Spacer()
        }
        .padding(.horizontal, 22)
        .padding(.top, 14)
        .padding(.bottom, 12)
    }

    private var composer: some View {
        Composer(
            text: $draft,
            isRunning: model.isRunning,
            onSend: submit,
            onStop: { model.cancel() },
            accessLevel: model.accessLevel,
            onAccessChange: { model.setAccess($0) },
            models: model.availableModels,
            selectedModel: model.model,
            selectedEffort: model.effort,
            defaultModelId: model.defaultModelId,
            onModelChange: { model.setModel($0, effort: $1) }
        )
        .frame(maxWidth: 760)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 36)
        .padding(.bottom, 18)
    }

    private func submit() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        model.send(text)
        draft = ""
    }
}

private struct EntryView: View {
    let entry: ThreadEntry
    let model: ThreadViewModel

    var body: some View {
        switch entry {
        case .user(_, let text):
            HStack {
                Spacer(minLength: 60)
                Text(text)
                    .font(.body)
                    .foregroundStyle(Theme.ink)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(Color(hex: 0xEFE9E1), in: RoundedRectangle(cornerRadius: 16))
                    .textSelection(.enabled)
                    .contextMenu { Button("Copy") { copyToClipboard(text) } }
            }
        case .agent(let turn):
            AgentTurnView(turn: turn, model: model)
        }
    }
}

private struct AgentTurnView: View {
    let turn: AgentTurn
    let model: ThreadViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("Wotann")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.ink2)

            if !turn.steps.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(turn.steps) { step in
                        HStack(spacing: 8) {
                            Image(systemName: "circle.fill").font(.system(size: 4)).foregroundStyle(Theme.ink3)
                            Text(step.text).font(.footnote).foregroundStyle(Theme.ink2)
                        }
                    }
                }
            }

            if !turn.answer.isEmpty {
                Text(turn.answer)
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.ink)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .contextMenu { Button("Copy") { copyToClipboard(turn.answer) } }
            } else if turn.failure == nil && !turn.finished {
                ThinkingDots()
            }

            if let approval = turn.approval {
                ConsentCard(approval: approval) { approved in
                    model.respond(to: approval, approved: approved)
                }
            }

            if turn.stopped {
                Text("Stopped")
                    .font(.footnote)
                    .foregroundStyle(Theme.ink3)
            }

            if let failure = turn.failure {
                Text(failure)
                    .font(.footnote)
                    .foregroundStyle(Theme.accent)
            }
        }
    }
}

private struct ConsentCard: View {
    let approval: PendingApproval
    let decide: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7).fill(Theme.accentSoft)
                    Image(systemName: "shield.lefthalf.filled").font(.system(size: 13)).foregroundStyle(Theme.accent)
                }
                .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Needs your ok")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.accent)
                    Text(approval.summary)
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink)
                }
                Spacer()
            }
            .padding(13)
            HStack(spacing: 8) {
                Spacer()
                Button("Not now") { decide(false) }.buttonStyle(GhostButtonStyle())
                Button("Approve") { decide(true) }.buttonStyle(InkButtonStyle())
            }
            .padding(.horizontal, 13)
            .padding(.bottom, 11)
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.accent.opacity(0.4), lineWidth: 1))
    }
}

private struct ThinkingDots: View {
    @State private var phase = 0

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<3) { index in
                Circle()
                    .fill(Theme.ink3)
                    .frame(width: 5, height: 5)
                    .opacity(phase == index ? 1 : 0.3)
            }
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 0.5).repeatForever()) {
                // staggered via a timer below
            }
            startCycle()
        }
    }

    private func startCycle() {
        Task { @MainActor in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                phase = (phase + 1) % 3
            }
        }
    }
}

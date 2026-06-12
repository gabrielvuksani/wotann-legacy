import SwiftUI
import AppKit

// Copy text to the system clipboard. Right-click any message, or use the Canvas Copy button.
func copyToClipboard(_ text: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
}

// One conversation. User messages on the right, the agent's live turn on the left with its
// steps, streamed answer, and any consent gate rendered inline.
struct ThreadView: View {
    let model: ThreadViewModel
    let onClose: () -> Void
    var onNewProject: (() -> Void)? = nil
    var onOpenBranch: ((String) -> Void)? = nil
    @State private var draft = ""

    // A brand-new conversation opens on the first screen (greeting + composer + suggestions); once it
    // has a message it becomes the normal conversation. A reopened chat never shows it (isNew is false).
    private var showFirstScreen: Bool { model.isNew && model.entries.isEmpty }

    var body: some View {
        Group {
            if showFirstScreen {
                firstScreen
            } else if let artifact = model.openArtifact {
                // Canvas open: the conversation stays live in a comfortable left rail, the artifact is
                // worked on at the right. Collapsing it returns the conversation to full width.
                HStack(spacing: 0) {
                    conversationColumn
                        .frame(width: 432)
                    Rectangle().fill(Theme.hair).frame(width: 0.5)
                    CanvasDocument(
                        artifact: artifact,
                        saving: model.artifactSaving,
                        revising: model.artifactRevising,
                        reloadToken: model.canvasReloadToken,
                        projects: model.availableProjects,
                        currentProjectId: artifact.projectId,
                        onSave: { model.saveArtifactEdit($0) },
                        onSaveToProject: { model.saveArtifactToProject($0) },
                        onRestore: { model.restoreArtifactVersion($0) },
                        onClose: { withAnimation(.easeInOut(duration: 0.22)) { model.openArtifact = nil } }
                    )
                    .frame(maxWidth: .infinity)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
                }
            } else {
                conversationColumn
            }
        }
        .background(Theme.paper)
    }

    // The conversation itself - header, transcript, composer. Used full-width normally and in the
    // left rail (constrained to 432pt) while the Canvas is open.
    private var conversationColumn: some View {
        VStack(spacing: 0) {
            header
            conversationScroll
            if let question = model.question {
                QuestionCard(question: question) { model.answer($0) }
                    .frame(maxWidth: 760)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 36)
                    .padding(.bottom, 18)
            } else {
                composer
            }
        }
    }

    private var conversationScroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                ForEach(model.entries) { entry in
                    EntryView(entry: entry, model: model, onOpenBranch: onOpenBranch)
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
    }

    // The new-conversation entry: a warm greeting, the same rich composer (access + model pills), and
    // a few for-everyone suggestions, centered a touch above the middle. Matches DESIGN-LOCKED screen 4.
    private var firstScreen: some View {
        VStack(spacing: 18) {
            Spacer()
            // The same hero as the Today home: when you start a new conversation from the homepage it
            // reads as one continuous experience, not a different-looking screen.
            VStack(spacing: 6) {
                Text(timeOfDayGreeting())
                    .font(.system(size: 33, weight: .bold))
                    .tracking(-0.5)
                    .foregroundStyle(Theme.ink)
                Text("What can I take off your plate?")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.ink2)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            composerView
            StarterSuggestions { draft = $0 }
            Spacer()
            Spacer()
        }
        .frame(maxWidth: 712)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 40)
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
                .lineLimit(nil)
                .fixedSize(horizontal: false, vertical: true)
                .layoutPriority(1)
            Spacer()
            if !model.entries.isEmpty {
                Button(action: { model.scanMemory() }) {
                    Image(systemName: model.memoryScanning ? "hourglass" : "bookmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.ink3)
                        .frame(width: 28, height: 26)
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 7))
                        .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Theme.hair, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
                .disabled(model.memoryScanning)
                .help("Scan conversation for memories")
            }
            if let status = model.memoryScanStatus {
                Text(status)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 22)
        .padding(.top, 14)
        .padding(.bottom, 12)
    }

    // The composer itself (message field + access/model control row). Reused as-is on the first
    // screen (centered) and at the bottom of an active conversation (framed wider, with padding).
    private var composerView: some View {
        Composer(
            text: $draft,
            isRunning: model.isRunning,
            onSend: submit,
            onStop: { model.cancel() },
            accessLevel: model.accessLevel,
            onAccessChange: { model.setAccess($0) },
            models: model.availableModels,
            modelGroups: model.modelGroups,
            selectedModel: model.model,
            selectedEffort: model.effort,
            selectedProvider: model.provider,
            defaultModelId: model.defaultModelId,
            onModelChange: { model.setModel($0, effort: $1, provider: $2) },
            projects: model.availableProjects,
            selectedProjectId: model.projectId,
            onProjectChange: { model.setProject($0) },
            onNewProject: onNewProject
        )
    }

    private var composer: some View {
        composerView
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
    let onOpenBranch: ((String) -> Void)?
    @State private var editing = false
    @State private var editDraft = ""

    var body: some View {
        switch entry {
        case .user(_, let seq, let text):
            userBubble(text: text, seq: seq)
        case .agent(let turn):
            AgentTurnView(turn: turn, model: model)
        }
    }

    private func userBubble(text: String, seq: Int?) -> some View {
        HStack {
            Spacer(minLength: 60)
            Text(text)
                .font(.body)
                // Fixed dark ink on the fixed cream bubble: dark-mode Theme.ink is near-white,
                // which made the message invisible here.
                .foregroundStyle(Color(hex: 0x1C1916))
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Color(hex: 0xEFE9E1), in: RoundedRectangle(cornerRadius: 16))
                .textSelection(.enabled)
                .contextMenu {
                    Button("Copy") { copyToClipboard(text) }
                    if let seq {
                        Divider()
                        Button("Fork from here") { Task { await openFork(seq) } }
                        Button("Edit and resend...") {
                            editDraft = text
                            editing = true
                        }
                    }
                }
                .sheet(isPresented: $editing) {
                    if let seq {
                        EditMessageSheet(text: $editDraft, original: text) {
                            Task { await openEdited(seq) }
                        }
                    }
                }
        }
    }

    private func openFork(_ seq: Int) async {
        guard let id = await model.forkFrom(seq: seq) else { return }
        onOpenBranch?(id)
    }

    private func openEdited(_ seq: Int) async {
        guard let id = await model.editFrom(seq: seq, text: editDraft) else { return }
        editing = false
        onOpenBranch?(id)
    }
}

private struct EditMessageSheet: View {
    @Binding var text: String
    let original: String
    let submit: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Edit and resend")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.ink)
            TextEditor(text: $text)
                .font(.body)
                .scrollContentBackground(.hidden)
                .frame(width: 520, height: 180)
                .padding(8)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair, lineWidth: 0.5))
            HStack {
                Button("Cancel") {
                    text = original
                    dismiss()
                }
                Spacer()
                Button("Create branch") {
                    submit()
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(20)
        .background(Theme.paper)
    }
}

private struct AgentTurnView: View {
    let turn: AgentTurn
    let model: ThreadViewModel

    // The turn is still working until it finishes, fails, or is stopped - drives the live receipt.
    private var isWorking: Bool { !turn.finished && turn.failure == nil && !turn.stopped }
    // The agent built a structured artifact directly (a comparison): it already exists, so the card opens
    // it rather than promoting the answer.
    private var hasStructuredArtifact: Bool { turn.finished && turn.artifactId != nil && turn.artifactType != nil }
    // A substantial PLAIN answer is promoted to a document Canvas; a short reply never is.
    private var showsDocumentArtifact: Bool { turn.finished && turn.artifactType == nil && isDocumentLike(turn.answer) }
    private var isOpenInCanvas: Bool { turn.artifactId != nil && model.openArtifact?.id == turn.artifactId }
    // Only a DOCUMENT is hidden in the rail when open (the document is the answer). A comparison's answer
    // is a short summary, not the table, so it always shows.
    private var isDocumentOpenInCanvas: Bool { turn.artifactType == nil && isOpenInCanvas }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("Wotann")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.ink2)

            // Layer 0: the live Work Stage - a semantic re-render of what the agent perceives while it
            // operates a page or app, the acted-on element ringed with the clay cursor on it. Shown only
            // while the turn is working and a perception frame is present, so you literally watch your
            // computer being operated; it clears when the turn settles, leaving the work-receipt below.
            if isWorking, let stage = turn.stage {
                WorkStage(frame: stage)
                    .transition(.opacity)
            }

            // Layer 1: the collapsible work-receipt (only when the agent actually used tools).
            if !turn.steps.isEmpty {
                WorkReceipt(steps: turn.steps, elapsed: turn.elapsed, isRunning: isWorking, hasAnswer: !turn.answer.isEmpty)
            }

            // Layer 2: the clean answer. Hidden in the rail while this turn is open in the Canvas - the
            // document is the answer, so showing it in both places just duplicates it; the receipt and
            // the open chip carry the turn.
            if !turn.answer.isEmpty {
                if !isDocumentOpenInCanvas {
                    AnswerView(text: turn.answer)
                        .contextMenu { Button("Copy") { copyToClipboard(turn.answer) } }
                }
            } else if turn.failure == nil && !turn.finished {
                ThinkingDots()
            }

            // Layer 3: the artifact card. A structured artifact the agent built (a comparison) opens the
            // existing artifact; a long plain answer promotes into a document.
            if hasStructuredArtifact {
                if isOpenInCanvas {
                    CanvasOpenChip(label: "Open in the Canvas") { openStructured() }
                } else {
                    ArtifactCard(kind: structuredKind, title: artifactTitle, detail: structuredDetail) { openStructured() }
                }
            } else if showsDocumentArtifact {
                if isOpenInCanvas {
                    CanvasOpenChip(label: "Open in the Canvas") { open() }
                } else {
                    ArtifactCard(kind: "Document", title: artifactTitle,
                                 detail: "A draft you can open, read, and copy") { open() }
                }
            }

            if let approval = turn.approval {
                ConsentCard(approval: approval) { approved in
                    model.respond(to: approval, approved: approved)
                }
            }

            if turn.stopped {
                Text("Stopped").font(.footnote).foregroundStyle(Theme.ink3)
            }

            if let failure = turn.failure {
                Text(failure).font(.footnote).foregroundStyle(Theme.accent)
            }
        }
    }

    private var artifactTitle: String {
        let t = model.title.trimmingCharacters(in: .whitespaces)
        return (t.isEmpty || t == "New conversation") ? "Document" : t
    }

    private var structuredKind: String {
        switch turn.artifactType {
        case "comparison": return "Comparison"
        case "admin_case": return "Admin case"
        default: return "Document"
        }
    }
    private var structuredDetail: String {
        switch turn.artifactType {
        case "comparison": return "A side-by-side table you can open"
        case "admin_case": return "Facts, evidence, escalation, and next actions"
        default: return "Open it in the Canvas"
        }
    }

    private func open() {
        model.promoteToCanvas(turn)
    }

    // Open the artifact the agent already built (a comparison), rather than promoting the answer.
    private func openStructured() {
        if let id = turn.artifactId { model.loadArtifact(id: id) }
    }
}

// A turn's answer is "document-like" (worth promoting to the Canvas) when it is long-form: several
// hundred characters, or three or more paragraphs. A short reply never opens the Canvas.
func isDocumentLike(_ answer: String) -> Bool {
    if answer.count > 480 { return true }
    let paragraphs = answer
        .components(separatedBy: "\n\n")
        .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    return paragraphs.count >= 3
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
                    Text("Wotann needs your OK")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.accent)
                    Text(approval.summary)
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink)
                    if let reason = approval.humanLoopReason {
                        Text("Extra check: \(humanLoopReasonLabel(reason))")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(Theme.accent)
                            .padding(.top, 3)
                    }
                    if let detail = approval.detail {
                        // The exact thing being approved (e.g. the shell command), shown verbatim so the
                        // user sees "what" under the agent's "why".
                        Text(detail)
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(Theme.ink2)
                            .textSelection(.enabled)
                            .padding(.top, 3)
                    }
                    if approval.name == "run_command" {
                        // A standing primer for the most powerful verb: a shell command is not confined,
                        // so a non-technical person knows what they are being asked to allow.
                        Text("A command can read or change files and reach the internet. Approve only what you understand.")
                            .font(.system(size: 10.5))
                            .foregroundStyle(Theme.ink3)
                            .padding(.top, 4)
                    }
                }
                Spacer()
            }
            .padding(13)
            HStack(spacing: 8) {
                Spacer()
                Button("Don't allow") { decide(false) }.buttonStyle(GhostButtonStyle())
                Button("Allow") { decide(true) }.buttonStyle(InkButtonStyle())
            }
            .padding(.horizontal, 13)
            .padding(.bottom, 11)
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.accent.opacity(0.4), lineWidth: 1))
    }
}

private struct QuestionCard: View {
    let question: PendingQuestion
    let answer: (String) -> Void
    @State private var draft = ""

    private var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7).fill(Theme.accentSoft)
                    Image(systemName: "questionmark.bubble.fill").font(.system(size: 13)).foregroundStyle(Theme.accent)
                }
                .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Waiting for your answer")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.accent)
                    Text(question.question)
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }

            if !question.options.isEmpty {
                VStack(spacing: 8) {
                    ForEach(question.options, id: \.self) { option in
                        Button { answer(option) } label: {
                            HStack(spacing: 8) {
                                Text(option)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(Theme.ink)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(Theme.accent)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .background(Theme.accentSoft.opacity(0.55), in: RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            HStack(spacing: 8) {
                TextField(question.options.isEmpty ? "Type your answer" : "Or type your own", text: $draft)
                    .textFieldStyle(.plain)
                    .font(.body)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
                    .onSubmit { submit() }
                Button("Send") { submit() }
                    .buttonStyle(InkButtonStyle())
                    .disabled(!canSend)
            }
        }
        .padding(13)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.accent.opacity(0.4), lineWidth: 1))
    }

    private func submit() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        answer(text)
        draft = ""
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

import SwiftUI

// The thread: conversation first, live work directly above the composer while a turn is running. That puts
// the Watch card next to the place you steer from, without leaving a large idle panel between the header
// and the dialogue.
struct ThreadView: View {
    let model: ThreadModel
    var openSession: ((String, String) -> Void)? = nil
    var close: (() -> Void)? = nil
    @Environment(AppModel.self) private var app
    @State private var composerDraft: String?
    @State private var reportedVisible = false

    var body: some View {
        ZStack(alignment: .bottom) {
            Ink.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                ThreadHeader(model: model, close: close)
                ThreadConversation(model: model, openSession: openSession, composerDraft: $composerDraft)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                ThreadFooter(model: model, composerDraft: $composerDraft)
                    .padding(.bottom, 4)
                    .background(Ink.paper)
                    .ignoresSafeArea(edges: .bottom)
            }
            ThreadApprovalOverlay(model: model)
        }
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            if !reportedVisible {
                reportedVisible = true
                app.threadCoverDidAppear()
            }
            model.start()
        }
        .onDisappear {
            model.stop()
            if reportedVisible {
                reportedVisible = false
                app.threadCoverDidDisappear()
            }
        }
        .modifier(ThreadCanvasCover(model: model))
    }
}

private struct ThreadCanvasCover: ViewModifier {
    @Bindable var model: ThreadModel

    func body(content: Content) -> some View {
        // The Canvas opens over the thread when an artifact is opened (a turn's card, or a promoted answer).
        // Driven by item: so the open state is a tracked binding - a get-closure read is not observed and
        // would never present the cover.
        content.fullScreenCover(item: $model.openArtifact) { _ in
            CanvasView(model: model)
        }
    }
}

private struct ThreadApprovalOverlay: View {
    let model: ThreadModel

    var body: some View {
        if let approval = model.approval {
            ConsentGate(
                approval: approval,
                allow: { model.respond(approved: true) },
                deny: { model.respond(approved: false) }
            )
        }
    }
}

private struct ThreadFooter: View {
    let model: ThreadModel
    @Binding var composerDraft: String?

    var body: some View {
        VStack(spacing: 0) {
            ThreadLiveStage(model: model, composerDraft: $composerDraft)
            ThreadQuestionOrComposer(model: model, composerDraft: $composerDraft)
        }
        .background(Ink.paper)
    }
}

private struct ThreadLiveStage: View {
    let model: ThreadModel
    @Binding var composerDraft: String?

    var body: some View {
        if let latest = model.latest, latest.running {
            StagePane(
                snapshot: LiveStageSnapshot(turn: latest),
                onSteer: { composerDraft = "" },
                onStop: { model.cancelTurn() }
            )
            .equatable()
        }
    }
}

private struct ThreadQuestionOrComposer: View {
    let model: ThreadModel
    @Binding var composerDraft: String?

    var body: some View {
        if let question = model.question {
            // The agent asked something: the question card takes the composer's place so it is unmissable,
            // and the answer resumes the turn rather than starting a new one.
            QuestionCard(question: question) { model.answer($0) }
        } else {
            ConsoleComposer(
                running: model.running,
                accessLevel: model.accessLevel,
                modelLabel: model.modelLabel,
                models: model.models,
                modelGroups: model.modelGroups,
                modelId: model.modelId,
                effort: model.effort,
                providerKind: model.providerKind,
                seedText: model.seedText,
                draft: $composerDraft,
                autoFocus: model.isNew && !model.seedText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                setAccess: { model.setAccess($0) },
                setModel: { id, effort, provider in model.setModel(id, effort: effort, provider: provider) },
                onStop: { model.cancelTurn() },
                onSend: { text, images, attachments in model.send(text, images: images, attachments: attachments) }
            )
        }
    }
}

private struct ThreadHeader: View {
    let model: ThreadModel
    let close: (() -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var app

    private var headerTitle: String {
        if model.isNew, model.turns.isEmpty { return "New" }
        return model.title.isEmpty ? "New" : model.title
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .top, spacing: 11) {
                Button {
                    if let close { close() } else { dismiss() }
                } label: {
                    Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.ink2)
                        .frame(width: 28, height: 30)
                }
                .buttonStyle(.plain)
                Text(headerTitle)
                    .font(.display(19))
                    .foregroundStyle(Ink.ink)
                    .lineLimit(nil)
                    .minimumScaleFactor(0.82)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .layoutPriority(1)
            }
            HStack(alignment: .center, spacing: 9) {
                ConversationProjectMenu(
                    current: app.projects.first { $0.id == model.projectId },
                    projects: app.projects,
                    setProject: { projectId in
                        Task {
                            await model.assignProject(projectId)
                            await app.refresh()
                        }
                    }
                )
                if !model.turns.isEmpty {
                    Button { model.scanMemory() } label: {
                        Image(systemName: model.memoryScanning ? "hourglass" : "bookmark")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                            .frame(width: 30, height: 28)
                            .background(Ink.card, in: Capsule())
                            .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                    .disabled(model.memoryScanning)
                    .accessibilityLabel("Scan conversation for memories")
                }
                if let status = model.memoryScanStatus {
                    Text(status)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                ConnPill()
            }
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 9)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }
}

private struct ThreadConversation: View {
    let model: ThreadModel
    let openSession: ((String, String) -> Void)?
    @Binding var composerDraft: String?
    @Environment(AppModel.self) private var app

    // The conversation: your messages, the agent's answers, and a trust receipt per finished turn. The
    // live work sits below this scroll view, right above the composer, while a turn is running.
    @ViewBuilder var body: some View {
        if model.turns.isEmpty {
            let emptyState = emptyConversationState
            EmptyConversation(
                macName: emptyState.macName,
                projectName: emptyState.projectName,
                needCount: emptyState.needCount,
                runningCount: emptyState.runningCount,
                recentCount: emptyState.recentCount,
                accessLabel: model.accessLabel,
                modelLabel: model.modelLabel,
                recent: emptyState.recent,
                pick: { text in composerDraft = text },
                openSession: { session in openSession?(session.id, session.title) }
            )
        } else {
            ScrollViewReader { proxy in
                GeometryReader { geo in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 14) {
                            ForEach(model.turns) { turn in
                                TurnBubbles(
                                    turn: turn,
                                    openCanvas: { artifactId in model.openCanvas(artifactId) },
                                    promote: { turn in model.promote(turn) },
                                    forkFrom: { seq in await openFork(seq) },
                                    editFrom: { seq, text in await openEdited(seq, text) },
                                    followUp: turn.id == model.latest?.id ? { text in composerDraft = text } : nil
                                )
                                .id(turn.id)
                            }
                            Color.clear.frame(height: 4).id("bottom")
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 14)
                        .padding(.bottom, conversationBottomPadding)
                        .frame(maxWidth: .infinity, minHeight: max(geo.size.height, 0), alignment: conversationAlignment)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .background {
                        ConversationScrollFollower(model: model) { animated in
                            guard !compactSettledThread else { return }
                            scrollDown(proxy, animated: animated)
                        }
                    }
                    .onAppear {
                        if !compactSettledThread { scrollDown(proxy, animated: false) }
                    }
                }
            }
        }
    }

    private var conversationAlignment: Alignment {
        compactSettledThread ? .top : .bottom
    }

    private var conversationBottomPadding: CGFloat {
        compactSettledThread ? 12 : 4
    }

    private var compactSettledThread: Bool {
        model.turns.count <= 2 && !model.running && model.question == nil
    }

    private var emptyConversationState: EmptyConversationState {
        let sessions = app.sessions
        var runningCount = 0
        var recentCount = 0
        var recent: [SessionSummary] = []
        for session in sessions {
            if session.running {
                runningCount += 1
            } else if session.id != model.sessionId {
                recentCount += 1
                if recent.count < 3 { recent.append(session) }
            }
        }
        return EmptyConversationState(
            macName: app.macName ?? "your Mac",
            projectName: app.selectedProject?.name ?? "All work",
            needCount: app.approvals.count + app.questions.count,
            runningCount: runningCount,
            recentCount: recentCount,
            recent: recent
        )
    }

    private func scrollDown(_ proxy: ScrollViewProxy, animated: Bool = true) {
        if animated {
            withAnimation(.easeOut(duration: 0.22)) { proxy.scrollTo("bottom", anchor: .bottom) }
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
    }

    private func openFork(_ seq: Int) async {
        guard let id = await model.forkFrom(seq: seq) else { return }
        openSession?(id, model.title.isEmpty ? "Conversation" : model.title)
    }

    private func openEdited(_ seq: Int, _ text: String) async {
        guard let id = await model.editFrom(seq: seq, text: text) else { return }
        openSession?(id, "Edited")
    }
}

struct QuestionCard: View {
    let question: PendingQuestion
    let answer: (String) -> Void
    @State private var custom = ""
    @FocusState private var focused: Bool

    private var canSend: Bool { !custom.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 7) {
                Image(systemName: "questionmark.bubble").font(.system(size: 12)).foregroundStyle(Ink.clay)
                Text("Wotann is asking").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink3)
                Spacer()
            }
            Text(question.question).font(.display(17)).foregroundStyle(Ink.ink)
                .fixedSize(horizontal: false, vertical: true)

            if !question.options.isEmpty {
                VStack(spacing: 8) {
                    ForEach(question.options, id: \.self) { option in
                        Button {
                            Tactile.selection()
                            answer(option)
                        } label: {
                            HStack(spacing: 8) {
                                Text(option).font(.system(size: 14, weight: .medium)).foregroundStyle(Ink.ink)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Ink.clay)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 12)
                            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.clayLine, lineWidth: 0.5))
                        }
                        .buttonStyle(TouchButton())
                    }
                }
            }

            HStack(alignment: .bottom, spacing: 10) {
                TextField(question.options.isEmpty ? "Type your answer" : "Or type your own", text: $custom, axis: .vertical)
                    .font(.system(size: 15)).foregroundStyle(Ink.ink).lineLimit(1...4)
                    .focused($focused)
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
                    .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
                Button {
                    Tactile.tap(.medium)
                    answer(custom)
                } label: {
                    Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold)).foregroundStyle(Ink.onInk)
                        .frame(width: 38, height: 38)
                        .background(canSend ? Ink.ink : Ink.ink3, in: Circle())
                }
                .buttonStyle(TouchButton()).disabled(!canSend)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.clayLine).frame(height: 0.5), alignment: .top)
        // Do NOT auto-raise the keyboard: it used to cover the whole card (the question and the tappable
        // choices) the instant it appeared, with no way to dismiss it. The card now shows fully; tapping
        // the field is what brings up the keyboard, and a Done key puts it away so the choices are always
        // reachable. (#141)
        .toolbar {
            if focused {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { focused = false }.font(.system(size: 14, weight: .semibold))
                }
            }
        }
    }
}

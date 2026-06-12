import SwiftUI
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import PDFKit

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

private struct EmptyConversationState {
    let macName: String
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let recent: [SessionSummary]
}

private struct ConversationScrollFollower: View {
    let model: ThreadModel
    let scroll: (Bool) -> Void

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            // Follow conversation-level changes from a tiny observer, not from the scroll container that
            // owns every turn row. Streaming text stays on a coarse bucket so token cadence does not
            // rebuild the LazyVStack just to keep the bottom pinned.
            .onChange(of: settledSignal) { _, _ in scroll(!model.running) }
            .onChange(of: liveSignal) { _, _ in scroll(false) }
    }

    private var settledSignal: String {
        let t = model.latest
        return "\(model.turns.count).\(t?.finished ?? false).\(model.running).\(model.question?.callId ?? "")"
    }

    private var liveSignal: String {
        guard let turn = model.latest, turn.running else { return "idle" }
        return "\(turn.id).\(turn.answerScrollBucket).\(turn.liveStageRevision)"
    }
}

private struct ConversationProjectMenu: View {
    let current: Project?
    let projects: [Project]
    let setProject: (String?) -> Void

    var body: some View {
        Menu {
            Button { setProject(nil) } label: {
                if current == nil { Label("No project", systemImage: "checkmark") }
                else { Text("No project") }
            }
            if !projects.isEmpty { Divider() }
            ForEach(projects) { project in
                Button { setProject(project.id) } label: {
                    if current?.id == project.id { Label(project.name, systemImage: "checkmark") }
                    else { Text(project.name) }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Circle()
                    .fill(current.map { Color(hexString: $0.colorHex) } ?? Ink.ink3)
                    .frame(width: 7, height: 7)
                Text(current?.name ?? "No project")
                    .font(.system(size: 11.5, weight: .semibold))
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 128, alignment: .leading)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8, weight: .bold))
            }
            .foregroundStyle(Ink.ink2)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Ink.sunk, in: Capsule())
            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

private struct EmptyConversation: View {
    let macName: String
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let accessLabel: String
    let modelLabel: String
    let recent: [SessionSummary]
    let pick: (String) -> Void
    let openSession: (SessionSummary) -> Void

    var body: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    NewThreadPrimer(
                        macName: macName,
                        projectName: projectName,
                        needCount: needCount,
                        runningCount: runningCount,
                        recentCount: recentCount,
                        accessLabel: accessLabel,
                        modelLabel: modelLabel,
                        pick: pick
                    )
                    if !recent.isEmpty {
                        RecentConversationPickups(sessions: recent, open: openSession)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: max(geo.size.height - 24, 320), alignment: .top)
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 132)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
    }
}

private struct NewThreadPrimer: View {
    let macName: String
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let accessLabel: String
    let modelLabel: String
    let pick: (String) -> Void

    private let starters = [
        "Summarize what changed today",
        "Find the files I touched last",
        "Plan the next product slice",
        "Review my Downloads",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 12).fill(Ink.clayTint)
                    DeskCursor(scale: 0.9)
                }
                .frame(width: 46, height: 46)
                VStack(alignment: .leading, spacing: 5) {
                    MacReadyTitle(macName: macName)
                    Text("Your Mac is connected and ready.")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                }
                .layoutPriority(1)
                Spacer(minLength: 0)
            }

            NewThreadStatusGrid(accessLabel: accessLabel, modelLabel: modelLabel)
            NewThreadDeskMetrics(
                projectName: projectName,
                needCount: needCount,
                runningCount: runningCount,
                recentCount: recentCount
            )

            VStack(spacing: 7) {
                ForEach(starters, id: \.self) { starter in
                    Button { pick(starter) } label: {
                        HStack(spacing: 9) {
                            Image(systemName: symbol(for: starter))
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(Ink.clay)
                                .frame(width: 16)
                            Text(starter)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Ink.ink)
                                .lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                            Image(systemName: "plus")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(Ink.ink3)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 10)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair2, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
        .liftSmall()
    }

    private func symbol(for starter: String) -> String {
        if starter.hasPrefix("Summarize") { return "sparkle.magnifyingglass" }
        if starter.hasPrefix("Find") { return "folder" }
        if starter.hasPrefix("Plan") { return "checklist" }
        return "arrow.down.doc"
    }
}

private struct NewThreadStatusGrid: View {
    let accessLabel: String
    let modelLabel: String

    var body: some View {
        Grid(horizontalSpacing: 7, verticalSpacing: 7) {
            GridRow {
                NewThreadStatus(symbol: "macwindow", title: "Local Mac", value: "Online")
                NewThreadStatus(symbol: "shield", title: "Access", value: accessLabel)
            }
            GridRow {
                NewThreadStatus(symbol: "dot.radiowaves.left.and.right", title: "Watch", value: "Live")
                NewThreadStatus(symbol: "cpu", title: "Model", value: modelLabel)
            }
        }
    }
}

private struct NewThreadDeskMetrics: View {
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int

    var body: some View {
        HStack(spacing: 7) {
            NewThreadMetric(symbol: "folder", title: "Context", value: projectName, tint: Ink.ink2)
            NewThreadMetric(symbol: "hand.raised", title: "Needs", value: "\(needCount)", tint: needCount > 0 ? Ink.clay : Ink.ink3)
            NewThreadMetric(symbol: "bolt.horizontal", title: "Live", value: "\(runningCount)", tint: runningCount > 0 ? Ink.warm : Ink.ink3)
            NewThreadMetric(symbol: "clock.arrow.circlepath", title: "Recent", value: "\(recentCount)", tint: Ink.ink3)
        }
    }
}

private struct NewThreadMetric: View {
    let symbol: String
    let title: String
    let value: String
    let tint: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 5) {
                Image(systemName: symbol)
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(tint)
                Text(title.uppercased())
                    .font(.system(size: 8.5, weight: .heavy))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            Text(value)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .lineLimit(2)
                .minimumScaleFactor(0.75)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct NewThreadStatus: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Ink.clay)
                .frame(width: 20, height: 20)
                .background(Ink.clayTint, in: Circle())
                .overlay(Circle().stroke(Ink.clayLine, lineWidth: 0.5))
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(1)
                Text(value)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(2)
                    .minimumScaleFactor(0.82)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair2, lineWidth: 0.5))
    }
}

private struct RecentConversationPickups: View {
    let sessions: [SessionSummary]
    let open: (SessionSummary) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: "clock.arrow.circlepath")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                Text("Pick up")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 3)

            ForEach(sessions) { session in
                Button { open(session) } label: {
                    HStack(alignment: .center, spacing: 10) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Ink.clay)
                            .frame(width: 28, height: 28)
                            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 9))
                            .overlay(RoundedRectangle(cornerRadius: 9).stroke(Ink.clayLine, lineWidth: 0.5))
                        VStack(alignment: .leading, spacing: 3) {
                            Text(session.title)
                                .font(.display(14.5))
                                .foregroundStyle(Ink.ink)
                                .lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                            if let origin = session.lastClient?.pickupLabel {
                                Text(origin.uppercased())
                                    .font(.system(size: 9.5, weight: .semibold))
                                    .foregroundStyle(Ink.clayInk)
                                    .lineLimit(1)
                            }
                            if !session.preview.isEmpty {
                                Text(session.preview)
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(Ink.ink3)
                                    .lineLimit(2)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .layoutPriority(1)
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .padding(11)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// The Stage pane: the live window onto your Mac, shown directly above the input only while the agent works.
// The window's chrome carries where the agent is and the live clock; the compact strip below it is the
// pocket control surface for steering or stopping the running turn.
private struct LiveStageSnapshot: Equatable {
    let frame: StageFrame?
    let thinking: String
    let steps: [TurnStep]
    let startedAt: Date
    let pocketStep: String?
    let pocketSymbol: String
    let pocketPlace: String?
    let actionStepCount: Int

    @MainActor
    init(turn: Turn) {
        // Observe the coarse revision, then read the ignored cached projection. This keeps the live Watch
        // card off the full mutable receipt array while preserving complete work history below the answer.
        _ = turn.liveStageRevision
        let state = turn.liveStageState
        self.frame = turn.frame
        self.thinking = state.thinking
        self.steps = state.steps
        self.startedAt = turn.startedAt
        self.pocketStep = state.pocketStep
        self.pocketSymbol = state.pocketSymbol
        self.pocketPlace = Self.pocketPlace(frame: turn.frame)
        self.actionStepCount = state.actionStepCount
    }

    private static func pocketPlace(frame: StageFrame?) -> String? {
        guard let frame else { return nil }
        let candidates = [frame.host, frame.title, frame.url]
        for raw in candidates {
            let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if clean.isEmpty { continue }
            return clean
        }
        return nil
    }
}

private struct StagePane: View, Equatable {
    let snapshot: LiveStageSnapshot
    let onSteer: () -> Void
    let onStop: () -> Void
    // The strip is the default; the full Stage is an opt-in window. Persisted so someone who loves
    // watching keeps the window across turns, and someone who wants a calm composer keeps the strip.
    @AppStorage("thread.watchStageExpanded") private var stageExpanded = false

    static func == (lhs: StagePane, rhs: StagePane) -> Bool {
        lhs.snapshot == rhs.snapshot
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 5) {
                if stageExpanded {
                    WorkStage(
                        frame: snapshot.frame,
                        thinking: snapshot.thinking,
                        steps: snapshot.steps,
                        running: true,
                        elapsed: 0,
                        compact: true
                    )
                    .transition(.asymmetric(
                        insertion: .opacity.combined(with: .move(edge: .bottom)),
                        removal: .opacity
                    ))
                }
                TimelineView(.periodic(from: snapshot.startedAt, by: 1)) { context in
                    WatchControlStrip(
                        onSteer: onSteer,
                        onStop: onStop,
                        elapsed: max(0, context.date.timeIntervalSince(snapshot.startedAt)),
                        currentStep: snapshot.pocketStep,
                        currentSymbol: snapshot.pocketSymbol,
                        placeText: snapshot.pocketPlace,
                        stepCount: snapshot.actionStepCount,
                        expanded: stageExpanded,
                        onToggle: {
                            withAnimation(.spring(duration: 0.32)) { stageExpanded.toggle() }
                        }
                    )
                    .transaction { transaction in
                        transaction.animation = nil
                    }
                }
            }
            .lift()
        }
        .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 5)
        .frame(maxWidth: .infinity)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
    }
}

// One turn in the conversation: your message, the agent's answer, and a collapsible trust receipt. The
// live work for the active turn is shown above the composer; here a finished turn reads as clean dialogue
// with the receipt one tap away.
struct TurnBubbles: View {
    let turn: Turn
    let openCanvas: (String) -> Void
    let promote: (Turn) -> Void
    let forkFrom: (Int) async -> Void
    let editFrom: (Int, String) async -> Void
    var followUp: ((String) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let user = turn.userText {
                UserBubble(
                    text: user,
                    imageCount: turn.userImageCount,
                    attachmentCount: turn.userAttachmentCount,
                    seq: turn.userSeq,
                    forkFrom: forkFrom,
                    editFrom: editFrom
                )
            }
            if turn.running, turn.answer.isEmpty, turn.userText != nil { workingNote }
            if !turn.answer.isEmpty { ThreadAnswer(text: turn.answer, live: turn.running && !turn.finished) }
            // The work record (thinking + actions), differentiated and collapsed, once the turn settles.
            // While the turn runs this same work is the live Stage above; here it becomes the tucked
            // receipt under the answer, so the result leads and the detail is one tap away. (#142)
            if turn.finished, turn.hasVisibleWorkReceipt { TurnWork(turn: turn) }
            // The turn's tangible output: a document it built (a comparison) opens straight into the Canvas;
            // a plain answer can be promoted into an editable document. Either way the Canvas is one tap away.
            if turn.finished, let artifactId = turn.artifactId {
                ArtifactCard(type: turn.artifactType ?? "doc") { openCanvas(artifactId) }
            } else if turn.finished, turn.answerIsCanvasWorthy {
                OpenInCanvasButton { promote(turn) }
            }
            if turn.finished, !turn.answer.isEmpty, let followUp {
                FollowUpStrip(pick: followUp)
            }
            if let failure = turn.failure { FailureNote(text: failure) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // A quiet "working" line under your message while the answer has not started (the detail is in the
    // Stage pane above).
    private var workingNote: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.mini).tint(Ink.clay)
            Text("Working on it\u{2026}").font(.system(size: 12.5)).foregroundStyle(Ink.ink3)
        }
        .padding(.leading, 2)
    }
}

private extension Turn {
    var hasVisibleWorkReceipt: Bool {
        !ledger.isEmpty || steps.contains { $0.kind == .action || $0.browserPlan != nil }
    }

    var answerIsCanvasWorthy: Bool {
        let clean = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if clean.count >= 180 { return true }
        if clean.contains("\n") { return true }
        return userImageCount > 0 || userAttachmentCount > 0
    }
}

// Your message: a warm right-aligned bubble, so the conversation reads as a dialogue.
struct UserBubble: View {
    let text: String
    var imageCount: Int = 0
    var attachmentCount: Int = 0
    var seq: Int?
    let forkFrom: (Int) async -> Void
    let editFrom: (Int, String) async -> Void
    @State private var editing = false
    @State private var editDraft = ""

    var body: some View {
        HStack {
            Spacer(minLength: 36)
            VStack(alignment: .leading, spacing: 7) {
                if imageCount > 0 {
                    HStack(spacing: 6) {
                        Image(systemName: "photo")
                            .font(.system(size: 11, weight: .semibold))
                        Text("\(imageCount) image\(imageCount == 1 ? "" : "s")")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clay)
                }
                if attachmentCount > 0 {
                    HStack(spacing: 6) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 11, weight: .semibold))
                        Text("\(attachmentCount) file\(attachmentCount == 1 ? "" : "s")")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clay)
                }
                Text(text)
                    .font(.system(size: 15))
                    .foregroundStyle(Ink.ink)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair, lineWidth: 0.5))
            .contextMenu {
                Button { UIPasteboard.general.string = text } label: {
                    Label("Copy", systemImage: "doc.on.doc")
                }
                if let seq {
                    Divider()
                    Button { Task { await forkFrom(seq) } } label: {
                        Label("Fork from here", systemImage: "arrow.triangle.branch")
                    }
                    Button {
                        editDraft = text
                        editing = true
                    } label: {
                        Label("Edit and resend", systemImage: "square.and.pencil")
                    }
                }
            }
            .sheet(isPresented: $editing) {
                if let seq {
                    EditMessageSheet(text: $editDraft, original: text) {
                        Task {
                            await editFrom(seq, editDraft)
                            editing = false
                        }
                    }
                }
            }
        }
    }
}

private struct FollowUpStrip: View {
    let pick: (String) -> Void

    private let actions: [(title: String, symbol: String, prompt: String)] = [
        ("Keep going", "arrow.forward", "Keep going."),
        ("Make a plan", "checklist", "Turn this into a concrete plan."),
        ("Use my Mac", "desktopcomputer", "Use my Mac to take the next step."),
    ]

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 7) {
                ForEach(actions, id: \.title) { action in
                    Button {
                        Tactile.selection()
                        pick(action.prompt)
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: action.symbol)
                                .font(.system(size: 10.5, weight: .semibold))
                            Text(action.title)
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(Ink.ink2)
                        .padding(.horizontal, 11)
                        .frame(height: 31)
                        .background(Ink.sunk, in: Capsule())
                        .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(TouchButton())
                }
            }
            .padding(.trailing, 16)
        }
        .scrollIndicators(.hidden)
        .padding(.top, 2)
    }
}

private struct EditMessageSheet: View {
    @Binding var text: String
    let original: String
    let onSend: () -> Void
    @Environment(\.dismiss) private var dismiss

    private var canSend: Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && trimmed != original
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Ink.paper.ignoresSafeArea()
                VStack(alignment: .leading, spacing: 12) {
                    TextEditor(text: $text)
                        .font(.system(size: 16))
                        .foregroundStyle(Ink.ink)
                        .scrollContentBackground(.hidden)
                        .padding(10)
                        .frame(minHeight: 180)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
                    Text("Creates a new branch from this message.")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                    Spacer(minLength: 0)
                }
                .padding(16)
            }
            .navigationTitle("Edit message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") {
                        onSend()
                        dismiss()
                    }
                    .disabled(!canSend)
                }
            }
        }
    }
}

// One line of the work feed, drawn by kind so thinking, doing, and remembering read differently: a
// thought is the agent's quiet narration (a speech glyph, italic, no check); an action is something it
// did (its own glyph, a done check or a live spinner); a note is a thing it chose to remember. This is
// the "differentiate tool answers, thinking, results" ask, made visible per line. (#142)
struct WorkStepRow: View {
    let step: TurnStep

    private var textTint: Color {
        switch step.kind {
        case .thought: return Ink.ink3
        case .note: return Ink.ink2
        case .action: return step.running ? Ink.ink : Ink.ink2
        }
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Image(systemName: step.symbol)
                .font(.system(size: 11))
                .foregroundStyle(step.kind == .thought ? Ink.ink3 : Ink.clay.opacity(0.85))
                .frame(width: 15)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.text)
                    .font(.system(size: 12.5, weight: step.kind == .thought ? .regular : .medium))
                    .italic(step.kind == .thought)
                    .foregroundStyle(textTint)
                    .lineLimit(2)
                if let browserPlan = step.browserPlan {
                    BrowserPlanReceiptView(receipt: browserPlan)
                        .padding(.top, 4)
                } else if let detail = step.detail {
                    Text(detail)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                        .truncationMode(.middle)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if step.kind == .action {
                if step.running { ProgressView().controlSize(.mini).tint(Ink.clay) }
                else { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Ink.ok.opacity(0.7)) }
            }
        }
    }
}

// The agent's answer in the editorial serif. While the reply is still streaming we render PLAIN text:
// parsing the whole answer to markdown on every token is O(n^2) on the main thread and is what froze the
// view mid-reply. Markdown is parsed once, when the turn settles.
struct ThreadAnswer: View {
    let text: String
    var live: Bool = false
    // The parsed markdown is CACHED in state, computed only when the turn settles (or its text changes),
    // never in the view body. Without this, typing in the composer re-renders the thread and re-parsed
    // every finished answer on every keystroke - the input-box lag.
    @State private var parsed = AttributedString("")

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            selectableAnswer
                // The answer is body text, so it is a clean sans at a comfortable reading size, not the big
                // editorial serif - serif is reserved for headlines and the Ledger. Professional, not shouty.
                .font(answerFont)
                .foregroundStyle(Ink.ink)
                .lineSpacing(prominentShortAnswer ? 3 : 5)
            if !live { AnswerActions(text: text) }
        }
        .padding(prominentShortAnswer ? EdgeInsets(top: 14, leading: 14, bottom: 12, trailing: 14) : EdgeInsets())
        .background {
            if prominentShortAnswer {
                RoundedRectangle(cornerRadius: 16).fill(Ink.raised)
            }
        }
        .overlay {
            if prominentShortAnswer {
                RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(minWidth: prominentShortAnswer ? 112 : nil, minHeight: prominentShortAnswer ? 76 : nil, alignment: .leading)
        .padding(.horizontal, prominentShortAnswer ? 0 : 2)
        .transaction { transaction in
            if live { transaction.animation = nil }
        }
        .onAppear { if !live { parsed = Self.render(text) } }
        .onChange(of: live) { _, nowLive in if !nowLive { parsed = Self.render(text) } }
        .onChange(of: text) { _, newText in if !live { parsed = Self.render(newText) } }
    }

    @ViewBuilder private var selectableAnswer: some View {
        if live {
            Text(text).textSelection(.disabled)
        } else {
            Text(parsed).textSelection(.enabled)
        }
    }

    private var prominentShortAnswer: Bool {
        guard !live else { return false }
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return !clean.isEmpty && clean.count <= 80 && !clean.contains("\n")
    }

    private var answerFont: Font {
        prominentShortAnswer ? .system(size: 19, weight: .semibold) : .system(size: 15)
    }

    @MainActor
    static func render(_ text: String) -> AttributedString {
        AnswerRenderCache.shared.render(text)
    }
}

@MainActor
private final class AnswerRenderCache {
    static let shared = AnswerRenderCache()
    private let maxEntries = 48
    private let markdownCharacterLimit = 24_000
    private var values: [String: AttributedString] = [:]
    private var order: [String] = []

    func render(_ text: String) -> AttributedString {
        if let cached = values[text] { return cached }
        let rendered = parse(text)
        values[text] = rendered
        order.append(text)
        while order.count > maxEntries {
            let oldest = order.removeFirst()
            values[oldest] = nil
        }
        return rendered
    }

    private func parse(_ text: String) -> AttributedString {
        guard text.count <= markdownCharacterLimit else { return AttributedString(text) }
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

private struct AnswerActions: View {
    let text: String
    @State private var voice = VoicePlayback.shared

    var body: some View {
        HStack(spacing: 8) {
            Button {
                Tactile.selection()
                voice.toggle(text)
            } label: {
                Image(systemName: voice.isSpeaking(text) ? "stop.circle.fill" : "speaker.wave.2.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(voice.isSpeaking(text) ? Ink.clay : Ink.ink3)
                    .frame(width: 28, height: 25)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
            .buttonStyle(TouchButton())
            .accessibilityLabel(voice.isSpeaking(text) ? "Stop speaking" : "Read aloud")
            Button {
                UIPasteboard.general.string = text
                Tactile.notify(.success)
            } label: {
                Image(systemName: "doc.on.doc")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                    .frame(width: 28, height: 25)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
            .buttonStyle(TouchButton())
            .accessibilityLabel("Copy answer")
        }
    }
}

// The work record for a finished turn: the agent's thinking and the actions it took, collapsed to a
// one-line receipt by default and expandable to the full, differentiated feed. The trust surface, tucked
// under the answer so the result leads and the detail is one tap away. (#142)
struct TurnWork: View {
    let turn: Turn
    @State private var open = false
    @State private var rowLimit = 14

    private var visibleSteps: [TurnStep] { Array(turn.steps.prefix(rowLimit)) }
    private var hiddenCount: Int { max(0, turn.steps.count - visibleSteps.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                Tactile.selection()
                withAnimation(.easeOut(duration: 0.18)) { open.toggle() }
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "checkmark.seal").font(.system(size: 11.5)).foregroundStyle(Ink.clay.opacity(0.85))
                    Text(open ? "What it did" : receiptText).font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
                    Spacer(minLength: 4)
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Ink.ink3)
                }
            }
            .buttonStyle(TouchButton())

            if open {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(visibleSteps) { WorkStepRow(step: $0) }
                    if hiddenCount > 0 {
                        Button { rowLimit += 14 } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "ellipsis").font(.system(size: 10, weight: .semibold))
                                Text("Show \(min(hiddenCount, 14)) more")
                                    .font(.system(size: 11.5, weight: .semibold))
                            }
                            .foregroundStyle(Ink.ink3)
                            .padding(.top, 2)
                        }
                        .buttonStyle(TouchButton())
                    }
                    Text(receiptText).font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.ink3).padding(.top, 2)
                }
                .padding(.top, 11)
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 10)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }

    // A plain, honest one-line summary of what the turn actually did - the chevron expands the full feed.
    // No vague reassurances ("nothing sent / charged"): a pure-read turn says how many pages it read,
    // anything else is counted as steps, so the line is always true. Counts the ACTIONS (the ledger), so
    // a turn that only thought reads as exactly that, not a misleading "0 steps".
    private var receiptText: String {
        let steps = turn.ledger.count
        let reads = turn.ledger.filter { $0.verb == "Read" || $0.verb == "Opened" }.count
        if steps == 0 { return "Thought it through" }
        if reads > 0 && reads == steps { return "Read \(reads) \(reads == 1 ? "page" : "pages")" }
        return "\(steps) \(steps == 1 ? "step" : "steps")"
    }
}

// A failed turn, in clay so it reads as a problem without alarm.
struct FailureNote: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.system(size: 13))
            .foregroundStyle(Ink.clayInk)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 12))
    }
}

// The composer: the locked "Console" layout (Gabriel's pick). One integrated card - the field on top, then
// a single control row: add, the access shield, then on the right the model+effort in a PILL, a mic, and a
// clay send. Access and the model set the conversation on the daemon (mid-thread or before the first
// message), so the phone is never stuck on the Mac's defaults. Attach (+) carries files/photos; the mic
// writes live dictation into the same draft so voice is just another way to steer.
struct ConsoleComposer: View {
    let running: Bool
    let accessLevel: String
    let modelLabel: String
    let models: [ModelChoice]
    // Every configured provider's menu; with more than one, the picker shows provider sections and
    // a pick outside the active section pins the conversation to that provider.
    var modelGroups: [ModelGroupChoice] = []
    let modelId: String?
    let effort: String?
    let providerKind: String?
    let seedText: String
    @Binding var draft: String?
    let autoFocus: Bool
    let setAccess: (String) -> Void
    let setModel: (String, String?, String?) -> Void
    let onStop: () -> Void
    let onSend: (String, [ChatImageAttachment], [ChatFileAttachment]) -> Void
    @State private var text = ""
    @State private var images: [ChatImageAttachment] = []
    @State private var files: [ChatFileAttachment] = []
    @State private var photoItem: PhotosPickerItem?
    @State private var attachmentError: String?
    @State private var attachmentImportsInFlight = 0
    @State private var showPhotoPicker = false
    @State private var showCamera = false
    @State private var showFileImporter = false
    @State private var seeded = false
    @State private var showModelBrowser = false
    @State private var voice = VoiceDictation()
    @State private var voiceBaseText = ""
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !isImportingAttachments && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty || !files.isEmpty)
    }
    private var isImportingAttachments: Bool { attachmentImportsInFlight > 0 }
    private var accessTint: Color {
        switch accessLevel {
        case "read": return Ink.ok
        case "full": return Ink.clay
        default: return Ink.clay
        }
    }
    private var visibleGroups: [ModelGroupChoice] {
        modelGroups.filter { !$0.models.isEmpty }
    }
    private var currentModel: ModelChoice? {
        if let modelId {
            // A pinned conversation's model may live outside the active menu - search the groups too.
            return models.first { $0.id == modelId } ?? modelGroups.flatMap(\.models).first { $0.id == modelId }
        }
        return models.first(where: { $0.isDefault }) ?? models.first
    }
    private var currentModelId: String? {
        modelId ?? currentModel?.id
    }
    private var currentEffort: String? {
        effort ?? currentModel?.efforts.first?.value
    }
    private var suggestedModels: [SuggestedModelChoice] {
        guard models.count > 12 || visibleGroups.contains(where: { $0.models.count > 12 }) else { return [] }
        var seen = Set<String>()
        var picks: [SuggestedModelChoice] = []
        func add(_ choice: ModelChoice?, provider: String?, providerLabel: String?) {
            guard let choice else { return }
            let key = "\(provider ?? "active"):\(choice.id)"
            guard seen.insert(key).inserted else { return }
            picks.append(SuggestedModelChoice(choice: choice, provider: provider, providerLabel: providerLabel))
        }

        if let currentModel {
            let group = providerKind.flatMap { provider in visibleGroups.first { $0.kind == provider } }
            add(currentModel, provider: providerKind, providerLabel: group?.label)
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

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            TextField(running ? "Add a note, or steer it" : "Ask Wotann to do anything", text: $text, axis: .vertical)
                .font(.system(size: 15)).foregroundStyle(Ink.ink).lineLimit(1...6)
                .focused($focused)
                .padding(.horizontal, 4).padding(.top, 2)

            if !images.isEmpty || !files.isEmpty || attachmentError != nil || voice.error != nil || isImportingAttachments {
                attachmentStrip
            }

            HStack(spacing: 10) {
                Menu {
                    Button {
                        showFileImporter = true
                    } label: {
                        Label("Files", systemImage: "doc.text")
                    }
                    Button {
                        showPhotoPicker = true
                    } label: {
                        Label("Photo Library", systemImage: "photo")
                    }
                    Button {
                        openCamera()
                    } label: {
                        Label("Take Photo", systemImage: "camera")
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 19, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .layoutPriority(2)
                .onChange(of: photoItem) { _, item in
                    guard let item else { return }
                    Task {
                        await addPhoto(item)
                        photoItem = nil
                    }
                }
                .photosPicker(isPresented: $showPhotoPicker, selection: $photoItem, matching: .images)
                .sheet(isPresented: $showCamera) {
                    CameraAttachmentPicker { image in
                        addCameraImage(image)
                    }
                }
                .fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                    addFiles(result)
                }
                Menu {
                    accessItem("Ask first", "ask")
                    accessItem("Read only", "read")
                    accessItem("Full access", "full")
                    Text("Opening a new website or anything on your Mac always asks, even on Full.")
                } label: {
                    AccessShieldIcon(level: accessLevel, tint: accessTint)
                        .frame(width: 30, height: 30)
                }
                .layoutPriority(2)
                Spacer(minLength: 2)
                // The model + effort, in a pill (the locked detail). Tapping picks the model and
                // reasoning; with more than one configured provider the picker groups by provider,
                // and a pick outside the active section pins the conversation to that provider.
                modelPicker
                .layoutPriority(1)
                voiceButton
                    .layoutPriority(2)
                ComposerRunButton(running: running, canSend: canSend, send: send, stop: onStop)
                    .layoutPriority(2)
            }
        }
        .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 22)
        .background(Ink.paper)
        .onAppear(perform: seedIfNeeded)
        .onDisappear {
            voice.stop()
            let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !clean.isEmpty { draft = text }
        }
        .onChange(of: draft) { _, value in
            guard let value else { return }
            // Steer passes "" just to focus the field; only real draft text replaces what's typed.
            if !value.isEmpty { text = value }
            draft = nil
            focused = true
        }
    }

    // A native menu reads well up to a dozen-and-some rows; a 121-model provider catalog needs
    // search. Large catalogs open the browser sheet, small ones keep the familiar quick menu.
    private var totalModelRows: Int {
        visibleGroups.isEmpty ? models.count : visibleGroups.reduce(0) { $0 + $1.models.count }
    }

    @ViewBuilder private var modelPicker: some View {
        if totalModelRows > 14 {
            Button {
                Tactile.selection()
                showModelBrowser = true
            } label: {
                pillLabel
            }
            .buttonStyle(.plain)
            .sheet(isPresented: $showModelBrowser) {
                ModelBrowserSheet(
                    groups: visibleGroups,
                    fallbackModels: models,
                    currentModelId: currentModelId,
                    currentEffort: currentEffort,
                    currentProviderKind: providerKind,
                    pick: { id, effort, provider in setModel(id, effort, provider) }
                )
            }
        } else {
            Menu {
                if !suggestedModels.isEmpty {
                    Section("Suggested") {
                        suggestedModelEntries(suggestedModels)
                    }
                }
                if visibleGroups.count > 1 {
                    ForEach(visibleGroups) { group in
                        Section(group.label) {
                            modelEntries(group.models, provider: group.active ? nil : group.kind)
                        }
                    }
                } else {
                    modelEntries(models, provider: nil)
                }
            } label: {
                pillLabel
            }
        }
    }

    private var pillLabel: some View {
        ViewThatFits(in: .horizontal) {
            modelPill(maxWidth: 124, showsText: true)
            modelPill(maxWidth: 88, showsText: true)
            modelPill(maxWidth: nil, showsText: false)
        }
    }

    @ViewBuilder private func suggestedModelEntries(_ picks: [SuggestedModelChoice]) -> some View {
        ForEach(picks) { pick in
            if pick.choice.efforts.isEmpty {
                modelItem(pick.label, pick.choice.id, nil, provider: pick.provider,
                          on: currentModelId == pick.choice.id && currentEffort == nil)
            } else {
                ForEach(pick.choice.efforts) { effort in
                    modelItem("\(pick.label) \u{00B7} \(effort.label)", pick.choice.id, effort.value,
                              provider: pick.provider,
                              on: currentModelId == pick.choice.id && currentEffort == effort.value)
                }
            }
        }
    }

    private func modelPill(maxWidth: CGFloat?, showsText: Bool) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "cpu").font(.system(size: 10.5))
            if showsText {
                Text(modelLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.78)
                    .allowsTightening(true)
                    .frame(maxWidth: maxWidth, alignment: .leading)
            }
            Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
        }
        .foregroundStyle(Ink.ink2)
        .padding(.leading, 11).padding(.trailing, 10).padding(.vertical, 7)
        .background(Ink.sunk, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
    }

    private func seedIfNeeded() {
        guard !seeded else { return }
        seeded = true
        if text.isEmpty {
            if let draft, !draft.isEmpty {
                text = draft
            } else if !seedText.isEmpty {
                text = seedText
            }
        }
        if autoFocus {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { focused = true }
        }
    }

    private func send() {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !isImportingAttachments, !clean.isEmpty || !images.isEmpty || !files.isEmpty else { return }
        Tactile.tap(.medium)
        let outboundImages = images
        let outboundFiles = files
        let outbound: String
        if clean.isEmpty, !outboundFiles.isEmpty, outboundImages.isEmpty {
            outbound = "Please use the attached file\(outboundFiles.count == 1 ? "" : "s")."
        } else if clean.isEmpty {
            outbound = "Please look at the attached image\(outboundImages.count == 1 ? "" : "s")."
        } else {
            outbound = clean
        }
        text = ""
        images = []
        files = []
        attachmentError = nil
        draft = nil
        onSend(outbound, outboundImages, outboundFiles)
    }

    private var attachmentStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                ForEach(images) { image in
                    HStack(spacing: 6) {
                        Image(systemName: "photo")
                            .font(.system(size: 11, weight: .semibold))
                        Text(image.label)
                            .font(.system(size: 11.5, weight: .semibold))
                            .lineLimit(1)
                        Button {
                            images.removeAll { $0.id == image.id }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(Ink.ink3)
                        }
                        .buttonStyle(.plain)
                    }
                    .foregroundStyle(Ink.ink2)
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                }
                ForEach(files) { file in
                    HStack(spacing: 6) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 11, weight: .semibold))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(file.label)
                                .font(.system(size: 11.5, weight: .semibold))
                                .lineLimit(1)
                            Text(file.detail)
                                .font(.system(size: 9.5, weight: .medium))
                                .foregroundStyle(Ink.ink3)
                                .lineLimit(1)
                        }
                        Button {
                            files.removeAll { $0.id == file.id }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(Ink.ink3)
                        }
                        .buttonStyle(.plain)
                    }
                    .foregroundStyle(Ink.ink2)
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                }
                if let attachmentError {
                    Text(attachmentError)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(Ink.clayTint, in: Capsule())
                }
                if isImportingAttachments {
                    HStack(spacing: 7) {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(Ink.clay)
                        Text(attachmentImportsInFlight == 1 ? "Attaching" : "Attaching \(attachmentImportsInFlight)")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(Ink.ink2)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                }
                if let voiceError = voice.error {
                    Text(voiceError)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                        .lineLimit(1)
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(Ink.clayTint, in: Capsule())
                }
            }
            .padding(.horizontal, 2)
        }
    }

    private var voiceButton: some View {
        Button(action: toggleVoice) {
            Image(systemName: voice.isRecording ? "stop.circle.fill" : "mic")
                .font(.system(size: voice.isRecording ? 18 : 16, weight: voice.isRecording ? .semibold : .regular))
                .foregroundStyle(voice.isRecording ? Ink.clay : Ink.ink3)
                .frame(width: 28, height: 28)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(voice.isRecording ? "Stop dictation" : "Dictate")
    }

    private func toggleVoice() {
        if voice.isRecording {
            Tactile.tap(.light)
            voice.stop()
            focused = true
            return
        }
        Tactile.selection()
        voiceBaseText = text
        Task {
            await voice.start { transcript in
                text = mergedVoiceText(transcript)
                draft = text
            }
            if voice.isRecording { focused = true }
        }
    }

    private func mergedVoiceText(_ transcript: String) -> String {
        let cleanBase = voiceBaseText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanBase.isEmpty else { return transcript }
        return "\(cleanBase) \(transcript)"
    }

    private func addFiles(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result else {
            attachmentError = "Couldn't attach files"
            return
        }
        guard !urls.isEmpty else { return }

        beginAttachmentImport()
        Task {
            let result = await Task.detached(priority: .userInitiated) {
                FileAttachmentEncoder.attachments(from: urls)
            }.value
            applyImportedAttachments(result)
            endAttachmentImport()
        }
    }

    private func addPhoto(_ item: PhotosPickerItem) async {
        guard images.count < 4 else {
            attachmentError = "Up to 4 images"
            return
        }
        beginAttachmentImport()
        defer { endAttachmentImport() }

        guard let data = try? await item.loadTransferable(type: Data.self) else {
            attachmentError = "Couldn't attach image"
            return
        }
        guard let attachment = await Task.detached(priority: .userInitiated, operation: {
            ImageAttachmentEncoder.attachment(from: data)
        }).value else {
            attachmentError = "Couldn't attach image"
            return
        }
        guard images.count < 4 else {
            attachmentError = "Up to 4 images"
            return
        }
        images.append(attachment)
        attachmentError = nil
    }

    private func openCamera() {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            attachmentError = "Camera unavailable"
            return
        }
        showCamera = true
    }

    private func addCameraImage(_ image: UIImage) {
        guard images.count < 4 else {
            attachmentError = "Up to 4 images"
            return
        }
        guard let data = image.jpegData(compressionQuality: 0.95) else {
            attachmentError = "Couldn't attach photo"
            return
        }
        beginAttachmentImport()
        Task {
            let attachment = await Task.detached(priority: .userInitiated) {
                ImageAttachmentEncoder.attachment(from: data)
            }.value
            guard let attachment else {
                attachmentError = "Couldn't attach photo"
                endAttachmentImport()
                return
            }
            if images.count >= 4 {
                attachmentError = "Up to 4 images"
            } else {
                images.append(attachment)
                attachmentError = nil
            }
            endAttachmentImport()
        }
    }

    private func beginAttachmentImport() {
        attachmentImportsInFlight += 1
        attachmentError = nil
    }

    private func endAttachmentImport() {
        attachmentImportsInFlight = max(0, attachmentImportsInFlight - 1)
    }

    private func applyImportedAttachments(_ result: AttachmentBatchResult) {
        var addedFiles: [ChatFileAttachment] = []
        var addedImages: [ChatImageAttachment] = []
        var limitHit = false

        for attachment in result.attachments {
            switch attachment {
            case .file(let file):
                if files.count + addedFiles.count >= FileAttachmentEncoder.maxFiles {
                    limitHit = true
                } else {
                    let used = files.reduce(0) { $0 + $1.text.count } + addedFiles.reduce(0) { $0 + $1.text.count }
                    let remaining = FileAttachmentEncoder.maxTotalTextChars - used
                    if remaining <= 0 {
                        limitHit = true
                    } else if file.text.count > remaining {
                        addedFiles.append(ChatFileAttachment(name: file.name, mimeType: file.mimeType, text: String(file.text.prefix(remaining))))
                        limitHit = true
                    } else {
                        addedFiles.append(file)
                    }
                }
            case .image(let image):
                if images.count + addedImages.count >= 4 {
                    limitHit = true
                } else {
                    addedImages.append(image)
                }
            }
        }

        files.append(contentsOf: addedFiles)
        images.append(contentsOf: addedImages)
        if limitHit {
            attachmentError = "Up to 6 files and 4 images"
        } else if result.skipped > 0 {
            attachmentError = "Some files couldn't be read"
        } else {
            attachmentError = nil
        }
    }

    private func accessItem(_ title: String, _ level: String) -> some View {
        Button {
            Tactile.selection()
            setAccess(level)
        } label: {
            if accessLevel == level { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }

    // One provider's models as picker rows; provider is the kind to pin (nil = the active provider).
    @ViewBuilder private func modelEntries(_ options: [ModelChoice], provider: String?) -> some View {
        ForEach(options) { choice in
            if choice.efforts.isEmpty {
                modelItem(choice.menuLabel, choice.id, nil, provider: provider,
                          on: currentModelId == choice.id && currentEffort == nil)
            } else {
                ForEach(choice.efforts) { effort in
                    modelItem("\(choice.menuLabel) \u{00B7} \(effort.label)", choice.id, effort.value, provider: provider,
                              on: currentModelId == choice.id && currentEffort == effort.value)
                }
            }
        }
    }

    private func modelItem(_ title: String, _ id: String, _ effort: String?, provider: String?, on: Bool) -> some View {
        Button {
            Tactile.selection()
            setModel(id, effort, provider)
        } label: {
            if on { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }
}

private struct SuggestedModelChoice: Identifiable {
    let choice: ModelChoice
    let provider: String?
    let providerLabel: String?

    var id: String { "\(provider ?? "active"):\(choice.id)" }

    var label: String {
        guard let providerLabel, !providerLabel.isEmpty else { return choice.label }
        return "\(choice.label) \u{00B7} \(providerLabel)"
    }
}

private struct AccessShieldIcon: View {
    let level: String
    let tint: Color

    var body: some View {
        ZStack {
            switch level {
            case "read":
                Image(systemName: "eye")
                    .font(.system(size: 16, weight: .medium))
            case "full":
                Image(systemName: "checkmark.shield.fill")
                    .font(.system(size: 16, weight: .medium))
            default:
                Image(systemName: "exclamationmark.shield.fill")
                    .font(.system(size: 17, weight: .medium))
            }
        }
        .foregroundStyle(tint)
        .frame(width: 30, height: 30)
        .background(level == "ask" ? Ink.clayTint : Ink.sunk, in: Circle())
        .overlay(Circle().stroke(level == "ask" ? Ink.clayLine : Ink.hair2, lineWidth: 0.5))
        .accessibilityLabel(level == "read" ? "Read only" : (level == "full" ? "Full access" : "Ask first"))
    }
}

private enum ImageAttachmentEncoder {
    private static let maxPixel: CGFloat = 1600

    static func attachment(from data: Data) -> ChatImageAttachment? {
        guard let image = UIImage(data: data) else { return nil }
        return attachment(from: image)
    }

    static func attachment(from image: UIImage) -> ChatImageAttachment? {
        let prepared = resize(image)
        guard let jpeg = prepared.jpegData(compressionQuality: 0.82) else { return nil }
        let url = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
        return ChatImageAttachment(imageUrl: url, byteCount: jpeg.count)
    }

    private static func resize(_ image: UIImage) -> UIImage {
        let longest = max(image.size.width, image.size.height)
        let scale = longest > maxPixel ? maxPixel / longest : 1
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }
}

private struct AttachmentBatchResult: Sendable {
    let attachments: [ImportedAttachment]
    let skipped: Int
}

private enum ImportedAttachment: Sendable {
    case file(ChatFileAttachment)
    case image(ChatImageAttachment)
}

private enum FileAttachmentEncoder {
    static let maxFiles = 6
    static let maxTotalTextChars = 120_000
    private static let maxTextChars = 40_000
    private static let maxBytes = 12 * 1024 * 1024

    static func attachments(from urls: [URL]) -> AttachmentBatchResult {
        var attachments: [ImportedAttachment] = []
        var skipped = 0
        for url in urls {
            do {
                attachments.append(try attachment(from: url))
            } catch {
                skipped += 1
            }
        }
        return AttachmentBatchResult(attachments: attachments, skipped: skipped)
    }

    static func attachment(from url: URL) throws -> ImportedAttachment {
        let didAccess = url.startAccessingSecurityScopedResource()
        defer {
            if didAccess { url.stopAccessingSecurityScopedResource() }
        }

        let values = try url.resourceValues(forKeys: [.contentTypeKey, .fileSizeKey])
        if let size = values.fileSize, size > maxBytes {
            throw AttachmentImportError.tooLarge
        }
        let type = values.contentType ?? UTType(filenameExtension: url.pathExtension)
        let data = try Data(contentsOf: url)
        if let type, type.conforms(to: .image), let image = ImageAttachmentEncoder.attachment(from: data) {
            return .image(image)
        }

        let text: String?
        if let type, type.conforms(to: .pdf) {
            text = pdfText(from: url)
        } else {
            text = decodedText(from: data)
        }
        guard let clean = text?.trimmingCharacters(in: .whitespacesAndNewlines), !clean.isEmpty else {
            throw AttachmentImportError.unreadable
        }
        let clipped = String(clean.prefix(maxTextChars))
        let mimeType = type?.preferredMIMEType
        return .file(ChatFileAttachment(name: url.lastPathComponent, mimeType: mimeType, text: clipped))
    }

    private static func decodedText(from data: Data) -> String? {
        for encoding in [String.Encoding.utf8, .utf16, .utf16LittleEndian, .utf16BigEndian, .isoLatin1, .ascii] {
            if let text = String(data: data, encoding: encoding), mostlyText(text) {
                return text
            }
        }
        return nil
    }

    private static func pdfText(from url: URL) -> String? {
        guard let document = PDFDocument(url: url) else { return nil }
        var parts: [String] = []
        for index in 0..<document.pageCount {
            guard let page = document.page(at: index), let text = page.string, !text.isEmpty else { continue }
            parts.append(text)
            if parts.joined(separator: "\n\n").count >= maxTextChars { break }
        }
        return parts.joined(separator: "\n\n")
    }

    private static func mostlyText(_ text: String) -> Bool {
        let sample = text.prefix(512)
        guard !sample.isEmpty else { return false }
        let bad = sample.filter { scalar in
            scalar.unicodeScalars.contains { $0.value < 9 || ($0.value > 13 && $0.value < 32) }
        }
        return Double(bad.count) / Double(sample.count) < 0.08
    }
}

private enum AttachmentImportError: Error {
    case tooLarge
    case unreadable
}

private struct CameraAttachmentPicker: UIViewControllerRepresentable {
    let onImage: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onImage: onImage, dismiss: { dismiss() })
    }

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let onImage: (UIImage) -> Void
        let dismiss: () -> Void

        init(onImage: @escaping (UIImage) -> Void, dismiss: @escaping () -> Void) {
            self.onImage = onImage
            self.dismiss = dismiss
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage {
                onImage(image)
            }
            dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            dismiss()
        }
    }
}

// The agent's question, inline at the foot of the thread in place of the composer. Tappable choices for a
// quick answer, plus a field to type your own. Answering resumes the parked turn (chat.answer) rather than
// starting a new one. A clay top rule marks it as the one thing that needs you right now, the calm sibling
// of the consent gate (a question is part of the dialogue, not a modal that blocks the screen).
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

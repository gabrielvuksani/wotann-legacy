import SwiftUI

// Home = the Live Desk (locked 2026-06-06, apps/macos/design/IOS-HOME-1PLUS.html). An immersive live hero
// leads when the agent is working (the Work Stage surface + the clay cursor on the target), or a calm
// ready-desk ring when idle. Right beneath, in one glance: needs-you in clay, anything else running, and
// recent work as wax-sealed pages. A masthead context bar tops it, with the project chip that switches
// context; a pinned ask/steer bar is always at the bottom. There is no chat thread here - you operate on
// work, and start or steer it from the ask bar. Dark by default, both themes (the tokens adapt).
//
// The four things this home must always do (the locked acceptance criteria): BREADTH (every running task
// plus deep recent history visible at a glance, not buried), GLANCEABILITY (status across everything in one
// look), CONTEXTS (the project chip scopes the whole home), and STARTING+STEERING (the pinned ask bar).
struct MissionControlView: View {
    @Environment(AppModel.self) private var app
    @Binding var activeThread: ThreadModel?
    @State private var menuOpen = false
    @State private var showNewProject = false
    @State private var loadedProactiveSnapshot = false
    @State private var lastProactiveRefresh = Date.distantPast

    // The home is scoped to the selected context; "All" shows everything. This is what the chip switches.
    private var visible: [SessionSummary] {
        guard let pid = app.selectedProjectId else { return app.sessions }
        return app.sessions.filter { $0.projectId == pid }
    }
    private var running: [SessionSummary] { visible.filter { $0.running } }
    private var recent: [SessionSummary] { visible.filter { !$0.running } }
    private var handoffCandidate: SessionSummary? {
        recent.first { session in
            guard let origin = session.lastClient else { return false }
            return !origin.isFrom(surface: "ios")
        }
    }
    private var isWorking: Bool { !running.isEmpty }

    private let grid = [GridItem(.flexible(), spacing: 9), GridItem(.flexible(), spacing: 9)]
    private let bottomScrollTail: CGFloat = 124

    var body: some View {
        ZStack(alignment: .topTrailing) {
            VStack(spacing: 0) {
                ContextBar(isWorking: isWorking, menuOpen: $menuOpen, onNew: { openNew() }, onNewProject: { showNewProject = true })

                // The scrolling work, then the pinned ask bar below it (the ask bar never scrolls away, so
                // starting or steering is always one tap from anywhere on the home).
                VStack(spacing: 0) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            MissionSnapshot(
                                needCount: app.approvals.count + app.questions.count,
                                runningCount: running.count,
                                recentCount: recent.count,
                                contextName: app.selectedProject?.name ?? "All"
                            )
                            .padding(.top, 2)
                            .padding(.bottom, 13)

                            IPhoneAccessRepairCard()
                                .padding(.bottom, 13)

                            if ProactiveDesk.shouldShow(briefing: app.autonomyBriefing, journal: app.latestJournal) {
                                ProactiveDesk(
                                    briefing: app.autonomyBriefing,
                                    journal: app.latestJournal,
                                    runGoal: { runBriefingGoal($0) },
                                    openRun: { openBriefingRun($0) }
                                )
                                .padding(.bottom, 13)
                            }

                            if !app.approvals.isEmpty || !app.questions.isEmpty {
                                SectionLabel("Needs you")
                                ForEach(app.approvals) { approval in
                                    NeedsYouCard(approval: approval) { approved in
                                        Task { await app.respond(to: approval, approved: approved) }
                                    }
                                }
                                ForEach(app.questions) { question in
                                    QuestionNeedsCard(
                                        question: question,
                                        open: { openQuestion(question) },
                                        answer: { answer in Task { await app.answer(question, with: answer) } }
                                    )
                                }
                            }

                            if let first = running.first {
                                WorkingHero(
                                    session: first,
                                    link: app.link,
                                    onOpen: { openExisting(first) },
                                    onStop: { Task { await app.cancelSession(first.id) } }
                                )
                                // Fresh identity when the lead session changes, so the hero's live
                                // stream re-subscribes instead of keeping the old session's state.
                                .id(first.id)
                            } else {
                                ReadyDeskHero { openNew() }
                            }

                            if running.count > 1 {
                                SectionLabel("Also running", count: running.count - 1)
                                ForEach(running.dropFirst()) { session in
                                    RunningTile(session: session, link: app.link) { openExisting(session) }
                                }
                            }

                            if let handoffCandidate {
                                CrossDevicePickupCard(session: handoffCandidate) {
                                    openExisting(handoffCandidate)
                                }
                                .padding(.top, 14)
                                .padding(.bottom, 2)
                            }

                            if !recent.isEmpty {
                                SectionLabel(isWorking ? "Recent" : "Pick up where you left off")
                                LazyVGrid(columns: grid, spacing: 9) {
                                    ForEach(recent.prefix(12)) { session in
                                        Button { openExisting(session) } label: {
                                            LedgerPageCard(session: session)
                                        }
                                        .buttonStyle(.plain)
                                        .accessibilityLabel(recentCardLabel(session))
                                    }
                                }
                            }
                            Color.clear.frame(height: bottomScrollTail)
                        }
                        .padding(.horizontal, 16)
                    }
                    AskBar(isWorking: isWorking) {
                        if isWorking, let first = running.first { openExisting(first) } else { openNew() }
                    }
                }
            }

            // The project switcher, anchored under the chip. A clear tap-catcher behind it closes on an
            // outside tap, the way the locked dropdown behaves.
            if menuOpen {
                Color.clear.contentShape(Rectangle()).ignoresSafeArea()
                    .onTapGesture { menuOpen = false }
                ProjectMenu { menuOpen = false }
                    .padding(.trailing, 18).padding(.top, 46)
            }
        }
        .background(
            ZStack {
                Ink.paper
                // A soft warm glow at the top, the locked home backdrop, subtle in both themes.
                RadialGradient(colors: [Ink.raised.opacity(0.55), .clear], center: .top, startRadius: 0, endRadius: 320)
            }
            .ignoresSafeArea()
        )
        .accessibilityHidden(activeThread != nil)
        .refreshable { await refreshHome(forceProactive: true) }
        // Keep the home live: refresh running/recent on a gentle cadence while on screen and no thread is
        // open, so the live hero appears and clears on its own.
        .task {
            openPendingShareIfNeeded()
            while !Task.isCancelled {
                if activeThread == nil {
                    await refreshHome(forceProactive: !loadedProactiveSnapshot)
                }
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
        .onChange(of: app.nextSharedIntake?.id) { _, _ in
            openPendingShareIfNeeded()
        }
        .sheet(isPresented: $showNewProject) { NewProjectSheet() }
    }

    private func refreshHome(forceProactive: Bool = false) async {
        await app.refresh()
        let now = Date()
        guard forceProactive || now.timeIntervalSince(lastProactiveRefresh) > 60 else { return }
        await app.loadHomeProactiveSnapshot()
        loadedProactiveSnapshot = true
        lastProactiveRefresh = now
    }

    private func openNew(seed: String = "") {
        activeThread = ThreadModel(
            sessionId: app.newSessionID(),
            title: "New",
            link: app.link,
            seedText: seed,
            // The configured provider's default (loaded on connect), so the pill is honest out of the box.
            modelId: app.defaultModelId ?? "gpt-5.5",
            effort: app.defaultModelId == nil ? "low" : app.defaultEffort,
            projectId: app.selectedProjectId,
            isNew: true
        )
    }

    private func openPendingShareIfNeeded() {
        guard activeThread == nil, let item = app.nextSharedIntake else { return }
        guard let shared = app.consumeSharedIntake(id: item.id) else { return }
        if shared.source == SharedIntakeSource.recipeShortcut {
            Task { await openShortcutRecipe(named: shared.prompt) }
            return
        }
        activeThread = ThreadModel(
            sessionId: app.newSessionID(),
            title: "New",
            link: app.link,
            initialText: shared.prompt,
            modelId: app.defaultModelId ?? "gpt-5.5",
            effort: app.defaultModelId == nil ? "low" : app.defaultEffort,
            projectId: app.selectedProjectId,
            isNew: true
        )
    }

    private func openShortcutRecipe(named name: String) async {
        let target = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard activeThread == nil, !target.isEmpty else { return }
        await app.loadRecipes()
        guard activeThread == nil else { return }
        let normalized = target.lowercased()
        let match = app.recipes.first { recipe in
            recipe.isActive && recipe.name.lowercased() == normalized
        } ?? app.recipes.first { recipe in
            recipe.isActive && recipe.name.lowercased().contains(normalized)
        }
        guard let recipe = match,
              let sessionId = await app.runRecipe(recipe) else {
            openNew(seed: "Run my saved Wotann recipe named \(target)")
            return
        }
        activeThread = ThreadModel(
            sessionId: sessionId,
            title: recipe.name,
            link: app.link,
            projectId: app.selectedProjectId,
            isNew: false
        )
    }

    private func openExisting(_ session: SessionSummary) {
        activeThread = ThreadModel(
            sessionId: session.id,
            title: session.title,
            link: app.link,
            accessLevel: session.accessLevel,
            modelId: session.model,
            effort: session.effort,
            providerKind: session.provider,
            projectId: session.projectId,
            pendingQuestion: app.questions.first { $0.sessionId == session.id },
            isNew: false
        )
    }

    private func openQuestion(_ question: PendingQuestion) {
        let summary = app.sessions.first { $0.id == question.sessionId }
        activeThread = ThreadModel(
            sessionId: question.sessionId,
            title: summary?.title ?? "Conversation",
            link: app.link,
            accessLevel: summary?.accessLevel ?? "ask",
            modelId: summary?.model,
            effort: summary?.effort,
            providerKind: summary?.provider,
            projectId: summary?.projectId,
            pendingQuestion: question,
            isNew: false
        )
    }

    private func runBriefingGoal(_ goal: AutonomyBriefingGoal) {
        Task {
            guard let sessionId = await app.runAutonomyGoal(id: goal.id) else { return }
            activeThread = ThreadModel(sessionId: sessionId, title: goal.title, link: app.link, projectId: app.selectedProjectId, isNew: false)
        }
    }

    private func openBriefingRun(_ run: AutonomyBriefingRun) {
        activeThread = ThreadModel(sessionId: run.sessionId, title: run.goalTitle, link: app.link, projectId: app.selectedProjectId, isNew: false)
    }

    private func recentCardLabel(_ session: SessionSummary) -> String {
        if session.preview.isEmpty { return session.title }
        return "\(session.title), \(session.preview)"
    }
}

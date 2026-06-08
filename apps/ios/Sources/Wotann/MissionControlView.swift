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
    @State private var activeThread: ThreadModel?
    @State private var menuOpen = false
    @State private var showNewProject = false

    // The home is scoped to the selected context; "All" shows everything. This is what the chip switches.
    private var visible: [SessionSummary] {
        guard let pid = app.selectedProjectId else { return app.sessions }
        return app.sessions.filter { $0.projectId == pid }
    }
    private var running: [SessionSummary] { visible.filter { $0.running } }
    private var recent: [SessionSummary] { visible.filter { !$0.running } }
    private var isWorking: Bool { !running.isEmpty }

    private let grid = [GridItem(.flexible(), spacing: 9), GridItem(.flexible(), spacing: 9)]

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
                            } else {
                                ReadyDeskHero { openNew() }
                            }

                            if running.count > 1 {
                                SectionLabel("Also running", count: running.count - 1)
                                ForEach(running.dropFirst()) { session in
                                    RunningTile(session: session, link: app.link) { openExisting(session) }
                                }
                            }

                            if !recent.isEmpty {
                                SectionLabel(isWorking ? "Recent" : "Pick up where you left off")
                                LazyVGrid(columns: grid, spacing: 9) {
                                    ForEach(recent.prefix(12)) { session in
                                        LedgerPageCard(session: session).onTapGesture { openExisting(session) }
                                    }
                                }
                            }
                            Color.clear.frame(height: 12)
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
        .refreshable { await app.refresh() }
        // Keep the home live: refresh running/recent on a gentle cadence while on screen and no thread is
        // open, so the live hero appears and clears on its own.
        .task {
            openPendingShareIfNeeded()
            while !Task.isCancelled {
                if activeThread == nil { await app.refresh() }
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
        .onChange(of: app.nextSharedIntake?.id) { _, _ in
            openPendingShareIfNeeded()
        }
        .fullScreenCover(item: $activeThread, onDismiss: { Task { await app.refresh() } }) { model in
            ThreadView(model: model) { sessionId, title in
                activeThread = ThreadModel(sessionId: sessionId, title: title, link: app.link, isNew: false)
            }
        }
        .sheet(isPresented: $showNewProject) { NewProjectSheet() }
    }

    private func openNew(seed: String = "") {
        activeThread = ThreadModel(
            sessionId: app.newSessionID(),
            title: "New",
            link: app.link,
            seedText: seed,
            modelId: "gpt-5.5",
            effort: "low", // the default the daemon also runs; the pill shows GPT-5.5 / Low out of the box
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
            modelId: "gpt-5.5",
            effort: "low",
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
            projectId: summary?.projectId,
            pendingQuestion: question,
            isNew: false
        )
    }
}

// The dashboard strip that makes the home read as mission control: real counts from the daemon, scoped by
// the project chip, with clay only spent on live or waiting-for-you state.
struct MissionSnapshot: View {
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let contextName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Kicker("Mission Control")
                Spacer(minLength: 8)
                Text(contextName)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(1)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
            HStack(spacing: 8) {
                MissionMetric(symbol: "hand.raised.fill", value: "\(needCount)", label: "Needs", highlighted: needCount > 0)
                MissionMetric(symbol: "dot.radiowaves.left.and.right", value: "\(runningCount)", label: "Live", highlighted: runningCount > 0)
                MissionMetric(symbol: "tray.full.fill", value: "\(recentCount)", label: "Recent", highlighted: false)
            }
        }
        .padding(11)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
    }
}

struct MissionMetric: View {
    let symbol: String
    let value: String
    let label: String
    let highlighted: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 0) {
                Image(systemName: symbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(highlighted ? Ink.clay : Ink.ink3)
                Spacer(minLength: 4)
                if highlighted { PulseDot() }
            }
            Text(value)
                .font(.serif(22))
                .foregroundStyle(highlighted ? Ink.clayInk : Ink.ink)
                .monospacedDigit()
            Text(label)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Ink.ink3)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .background(highlighted ? Ink.clayTint : Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(highlighted ? Ink.clayLine : Ink.hair, lineWidth: 0.5))
    }
}

// The masthead context bar. Idle leads with the serif wordmark; working leads with a calm "on your Mac"
// presence (the work itself is the hero below, so the bar stays quiet). On the right: the project chip
// (switch context) and a clay "+" to start. No greeting, no chat composer.
struct ContextBar: View {
    @Environment(AppModel.self) private var app
    let isWorking: Bool
    @Binding var menuOpen: Bool
    let onNew: () -> Void
    let onNewProject: () -> Void

    var body: some View {
        HStack(spacing: 9) {
            if isWorking {
                HStack(spacing: 6) {
                    PulseDot()
                    Text("on \(app.macName ?? "your Mac")")
                        .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
            } else {
                Text("Wotann").font(.serif(21)).foregroundStyle(Ink.ink)
            }
            Spacer(minLength: 8)
            ProjectChip(menuOpen: $menuOpen)
            // The + is the create hub: a new chat, or a new project (the first way to make a context from
            // the phone, which was not exposed before).
            Menu {
                Button { onNew() } label: { Label("New chat", systemImage: "plus.bubble") }
                Button { onNewProject() } label: { Label("New project", systemImage: "folder.badge.plus") }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 16, weight: .bold)).foregroundStyle(Ink.onInk)
                    .frame(width: 32, height: 32).background(Ink.clay, in: Circle()).liftSmall()
            }
        }
        .padding(.horizontal, 17).padding(.top, 6).padding(.bottom, 10)
    }
}

// The project chip: the active context as a sunk pill (its color dot + name + a chevron). Tapping it opens
// the switcher. "All" when nothing is selected. This is the home's one piece of navigation.
struct ProjectChip: View {
    @Environment(AppModel.self) private var app
    @Binding var menuOpen: Bool

    var body: some View {
        Button { menuOpen.toggle() } label: {
            HStack(spacing: 7) {
                Circle().fill(app.selectedProject.map { Color(hexString: $0.colorHex) } ?? Ink.ink3)
                    .frame(width: 9, height: 9)
                Text(app.selectedProject?.name ?? "All")
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink).lineLimit(1)
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Ink.ink3)
            }
            .padding(.leading, 11).padding(.trailing, 10).padding(.vertical, 6)
            .background(Ink.sunk, in: Capsule())
            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

// The context switcher dropdown: All work, then each project with its color dot. Picking one scopes the
// whole home to that context. The full list of projects (and their editing) lives on the Mac.
struct ProjectMenu: View {
    @Environment(AppModel.self) private var app
    let onPick: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            row(color: Ink.ink3, name: "All work", selected: app.selectedProjectId == nil) {
                app.selectedProjectId = nil
            }
            ForEach(app.projects) { project in
                row(color: Color(hexString: project.colorHex), name: project.name, selected: app.selectedProjectId == project.id) {
                    app.selectedProjectId = project.id
                }
            }
        }
        .padding(6)
        // A FIXED width so the menu is a compact dropdown: the Spacer-filled rows with no max width
        // expand to the full width the ZStack offers, which made it a full-bleed bar across the top.
        .frame(width: 224, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
    }

    private func row(color: Color, name: String, selected: Bool, set: @escaping () -> Void) -> some View {
        Button { set(); onPick() } label: {
            HStack(spacing: 9) {
                Circle().fill(color).frame(width: 9, height: 9)
                Text(name).font(.system(size: 13, weight: selected ? .semibold : .regular)).foregroundStyle(Ink.ink).lineLimit(1)
                Spacer(minLength: 12)
                if selected { Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Ink.clay) }
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(selected ? Ink.sunk : Color.clear, in: RoundedRectangle(cornerRadius: 9))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// Create a new project (context) from the + menu: a name and a color. This is the first way to make a
// context from the phone (project creation was Mac-only). On create the home switches to the new project.
struct NewProjectSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var colorHex = "#CD6B3D"
    @FocusState private var focused: Bool

    private let palette = ["#CD6B3D", "#4F86C6", "#6FAE80", "#C2823A", "#9B7BD4", "#C95C7A"]
    private var canCreate: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 9) {
                    Kicker("Name")
                    TextField("Lisbon trip", text: $name)
                        .font(.system(size: 16)).foregroundStyle(Ink.ink).focused($focused)
                        .padding(.horizontal, 14).padding(.vertical, 12)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
                        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair2, lineWidth: 0.5))
                }
                VStack(alignment: .leading, spacing: 11) {
                    Kicker("Color")
                    HStack(spacing: 13) {
                        ForEach(palette, id: \.self) { hex in
                            Circle().fill(Color(hexString: hex)).frame(width: 30, height: 30)
                                .overlay(Circle().stroke(Ink.ink, lineWidth: colorHex == hex ? 2.5 : 0).padding(-3))
                                .onTapGesture { colorHex = hex }
                        }
                        Spacer(minLength: 0)
                    }
                }
                Text("A project is a context: a color and a name now, with standing instructions and a folder editable on your Mac.")
                    .font(.system(size: 12.5)).foregroundStyle(Ink.ink3).lineSpacing(2)
                Spacer(minLength: 0)
            }
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Ink.paper)
            .navigationTitle("New project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                        Task { await app.createProject(name: trimmed, colorHex: colorHex) }
                        dismiss()
                    }
                    .disabled(!canCreate).fontWeight(.semibold)
                }
            }
            .onAppear { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { focused = true } }
        }
    }
}

// A section kicker (the design's .sec): an uppercase label, with an optional live count on the right (a clay
// pulse + number, for "Also running").
struct SectionLabel: View {
    let title: String
    var count: Int?
    init(_ title: String, count: Int? = nil) { self.title = title; self.count = count }

    var body: some View {
        HStack(spacing: 7) {
            Kicker(title)
            Spacer()
            if let count {
                HStack(spacing: 4) {
                    PulseDot()
                    Text("\(count)").font(.system(size: 8.5, weight: .heavy)).foregroundStyle(Ink.clay)
                }
            }
        }
        .padding(.top, 16).padding(.bottom, 9).padding(.horizontal, 4)
    }
}

// The working hero: the immersive lead. An editorial eyebrow + serif title name the task, the Work Stage
// surface shows the agent operating your Mac (the right display chosen for the task), a live "doing" line
// reads its current move, and the pocket controls let you watch or stop it.
struct WorkingHero: View {
    let session: SessionSummary
    let link: HomeLink
    let onOpen: () -> Void
    let onStop: () -> Void
    @State private var live = LiveWork()

    private var liveStep: [TurnStep] {
        [TurnStep(id: "now", symbol: live.symbol, text: live.action, running: true)]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                PulseDot()
                Text("WORKING NOW").font(.system(size: 10, weight: .heavy)).tracking(1.2).foregroundStyle(Ink.clay)
                Spacer()
                WatchElapsedChip(elapsed: live.elapsed)
            }
            .padding(.horizontal, 4).padding(.top, 2).padding(.bottom, 8)

            Text(session.title).font(.serif(22)).foregroundStyle(Ink.ink)
                .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 2).padding(.bottom, 13)

            WorkStage(frame: live.frame, thinking: "", steps: liveStep, running: true, elapsed: live.elapsed)
                .lift()

            HStack(spacing: 8) {
                PulseDot()
                Text(live.action).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Ink.ink2).lineLimit(1)
            }
            .padding(.horizontal, 4).padding(.top, 13)

            HStack(spacing: 8) {
                Button(action: onOpen) {
                    HStack(spacing: 6) {
                        Image(systemName: "rectangle.on.rectangle.angled")
                            .font(.system(size: 11, weight: .semibold))
                        Text("Watch")
                            .font(.system(size: 12, weight: .bold))
                    }
                    .foregroundStyle(Ink.onInk)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .background(Ink.ink, in: RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                Button(action: onStop) {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Ink.clay)
                        .frame(width: 42, height: 38)
                        .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.clayLine, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Stop Wotann")
            }
            .padding(.top, 11)
        }
        .padding(.top, 6)
        .task { await live.run(session: session.id, link: link) }
    }
}

// The idle hero: a calm ready desk. The breathing clay cursor rests in a soft ring (your Mac, present and
// ready), with an invitation. Tapping anywhere starts a new task. Never an empty launcher.
struct ReadyDeskHero: View {
    @Environment(AppModel.self) private var app
    let onNew: () -> Void

    var body: some View {
        Button(action: onNew) {
            HStack(spacing: 15) {
                readyRing
                VStack(alignment: .leading, spacing: 5) {
                    MacReadyTitle(macName: app.macName ?? "your Mac")
                    Text("Awaiting next task")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(1)
                }
                .layoutPriority(1)
                Spacer(minLength: 4)
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 32, height: 32)
                    .background(Ink.clayTint, in: Circle())
                    .overlay(Circle().stroke(Ink.clayLine, lineWidth: 0.5))
            }
            .padding(15)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
            .liftSmall()
        }
        .buttonStyle(.plain)
        .padding(.top, 2)
        .padding(.bottom, 2)
    }

    private var readyRing: some View {
        ZStack {
            ZStack {
                Circle()
                    .fill(RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.5, y: 0.45), startRadius: 2, endRadius: 62))
                    .overlay(Circle().stroke(Ink.hair2, lineWidth: 0.5))
                    .frame(width: 58, height: 58)
                DeskCursor(scale: 1.05)
            }
        }
    }
}

// A secondary running task as a compact tile (the design's .tile): a warm dot, the title with its live
// action under it, and a LIVE tag. Tap to watch it.
struct RunningTile: View {
    let session: SessionSummary
    let link: HomeLink
    let onOpen: () -> Void
    @State private var live = LiveWork()

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 10) {
                Circle().fill(Ink.warm).frame(width: 9, height: 9)
                VStack(alignment: .leading, spacing: 2) {
                    Text(session.title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                        .lineLimit(nil)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(live.action).font(.system(size: 10)).foregroundStyle(Ink.ink3).lineLimit(2)
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 5) {
                    HStack(spacing: 4) {
                        PulseDot()
                        Text("LIVE").font(.system(size: 8.5, weight: .heavy)).tracking(0.5).foregroundStyle(Ink.clay)
                    }
                    WatchElapsedChip(elapsed: live.elapsed, compact: true)
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.clayLine, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
        .padding(.bottom, 7)
        .task { await live.run(session: session.id, link: link) }
    }
}

// A parked consent request (the design's .needs). A clay warning, the plain-language intent, and Allow,
// with a quiet "Not now". This is the egress / irreversible gate, so the summary states exactly what will
// happen and the card carries the clay tint that means "you decide".
struct NeedsYouCard: View {
    let approval: ApprovalRequest
    let respond: (Bool) -> Void

    var body: some View {
        HStack(spacing: 11) {
            Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 17)).foregroundStyle(Ink.clay)
            VStack(alignment: .leading, spacing: 2) {
                Text(approval.summary).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Ink.clayInk).lineLimit(2)
                if let reason = approval.humanLoopReason {
                    Text("Extra check: \(humanLoopReasonLabel(reason))")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                        .lineLimit(1)
                }
                Text("needs your ok").font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 8)
            VStack(spacing: 5) {
                Button { respond(true) } label: {
                    Text("Allow").font(.system(size: 11, weight: .bold)).foregroundStyle(Ink.onInk)
                        .padding(.horizontal, 13).padding(.vertical, 7)
                        .background(Ink.clay, in: RoundedRectangle(cornerRadius: 9))
                }.buttonStyle(.plain)
                Button { respond(false) } label: {
                    Text("Not now").font(.system(size: 10.5, weight: .medium)).foregroundStyle(Ink.ink3)
                }.buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 11)
        .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.clayLine, lineWidth: 0.5))
        .padding(.bottom, 8)
    }
}

// A parked question from ask_question. It is the dialogue sibling of the consent card: options can be
// answered immediately, while free-text questions open the thread where the full question card replaces
// the composer. Either path resumes the existing turn with chat.answer.
struct QuestionNeedsCard: View {
    let question: PendingQuestion
    let open: () -> Void
    let answer: (String) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            Image(systemName: "questionmark.bubble.fill").font(.system(size: 17)).foregroundStyle(Ink.clay)
            VStack(alignment: .leading, spacing: 7) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(question.question).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Ink.clayInk).lineLimit(3)
                    Text("needs your answer").font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
                }
                if !question.options.isEmpty {
                    FlowButtons(options: question.options) { answer($0) }
                }
            }
            Spacer(minLength: 8)
            Button { open() } label: {
                Text("Answer").font(.system(size: 11, weight: .bold)).foregroundStyle(Ink.onInk)
                    .padding(.horizontal, 13).padding(.vertical, 7)
                    .background(Ink.clay, in: RoundedRectangle(cornerRadius: 9))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 13).padding(.vertical, 11)
        .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.clayLine, lineWidth: 0.5))
        .padding(.bottom, 8)
    }
}

private struct FlowButtons: View {
    let options: [String]
    let pick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(options, id: \.self) { option in
                Button { pick(option) } label: {
                    Text(option)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                        .lineLimit(1)
                        .padding(.horizontal, 9).padding(.vertical, 6)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Ink.clayLine, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// A finished piece of work as a ledger page (the design's .pg): the serif title, a quiet line of what it
// amounted to, and a small clay wax seal. Tap to reopen its thread.
struct LedgerPageCard: View {
    let session: SessionSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // No fixedSize: with a fixed-height card it fights the frame and pushes a 2-line title past the
            // card. lineLimit(2) alone truncates cleanly, and the whole card is clipped to its shape below,
            // so text can never spill outside it (the in-card overflow + the card-into-card bleed).
            Text(session.title).font(.serif(13.5)).foregroundStyle(Ink.ink).lineLimit(2)
            Spacer(minLength: 6)
            Text(subline).font(.system(size: 10)).foregroundStyle(Ink.ink3).lineLimit(1).padding(.trailing, 18)
        }
        // Fixed height so every grid cell is uniform (no card-into-card overrun, since LazyVGrid cells do
        // not clip), with room for a 2-line serif title on-device.
        .frame(maxWidth: .infinity, minHeight: 96, maxHeight: 96, alignment: .topLeading)
        .padding(11)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
        .overlay(alignment: .bottomTrailing) {
            Circle().fill(Ink.clayTint)
                .overlay(Circle().stroke(Ink.clayLine, lineWidth: 1))
                .frame(width: 15, height: 15).padding(10)
        }
        .clipShape(RoundedRectangle(cornerRadius: 13))
        .contentShape(Rectangle())
    }

    // "the preview, then how long ago" - what the page amounted to, kept to one quiet line.
    private var subline: String {
        let rel = shortRelative(session.lastActivity)
        if !session.preview.isEmpty { return rel.isEmpty ? session.preview : "\(session.preview) \u{00B7} \(rel)" }
        return rel
    }
}

// The pinned ask / steer bar (the design's .ask): always at the foot of the home. Idle invites a new task;
// while working it steers the running one. Tapping opens the thread where you actually type or talk.
struct AskBar: View {
    let isWorking: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 10) {
                Text(isWorking ? "Add a note, or steer it\u{2026}" : "Hand me anything\u{2026}")
                    .font(.system(size: 13.5)).foregroundStyle(Ink.ink3)
                Spacer(minLength: 6)
                Image(systemName: "mic").font(.system(size: 17)).foregroundStyle(Ink.ink3)
                Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold)).foregroundStyle(Ink.onInk)
                    .frame(width: 32, height: 32).background(Ink.clay, in: Circle())
            }
            .padding(.horizontal, 13).padding(.vertical, 11)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
            .lift()
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 13).padding(.top, 8).padding(.bottom, 32)
    }
}

// The "connected to your Mac" pill: a calm dot the Mac surface does not have, because the phone is a remote
// and the trust point is that the work runs on your own machine. Shows the Mac's real name once the link
// reports it. (Used by the thread's header.)
struct ConnPill: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(app.connection == .connected ? Ink.ok : Ink.ink3).frame(width: 6, height: 6)
            Text(app.macName ?? "your Mac")
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .lineLimit(2)
                .minimumScaleFactor(0.72)
                .allowsTightening(true)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.leading, 9).padding(.trailing, 11).padding(.vertical, 5)
        .background(Ink.card, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
    }
}

// A live read of a running session, fed by the SAME event stream the thread uses, so the home can show the
// agent actually working - its current action, where it is, the semantic perception, the elapsed clock -
// instead of a static dot. The card's .task owns it; it tears down off screen.
@MainActor
@Observable
final class LiveWork {
    var action = "Starting"
    var symbol = "circle.dotted"
    var place: String?            // the page or app it is operating, when it has perception
    var frame: StageFrame?        // the semantic perception, for the hero's mini Work Stage
    var elapsed: TimeInterval = 0
    private var startedAt = Date()
    private var started = false

    func run(session: String, link: HomeLink) async {
        guard !started else { return }
        started = true
        startedAt = Date()
        let ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self else { return }
                self.elapsed = Date().timeIntervalSince(self.startedAt)
            }
        }
        defer { ticker.cancel() }
        while !Task.isCancelled {
            do {
                for try await frame in link.events(session: session) { fold(frame) }
            } catch { }
            if Task.isCancelled { break }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
        }
    }

    private func fold(_ frame: SSEFrame) {
        let data = frame.data
        switch frame.event {
        case "event":
            // Every live frame (a tool call, the model's narration, the Stage perception) arrives wrapped
            // as an `event` with an inner kind - so the perception is read here, not at a top-level "stage".
            let kind = data["kind"] as? String ?? ""
            let payload = data["data"] as? [String: Any] ?? [:]
            if kind == "stage" {
                if let f = StageFrame(json: payload) {
                    self.frame = f
                    place = f.host
                    if !f.intent.isEmpty { action = f.intent }
                }
            } else if kind == "tool_call", let name = payload["name"] as? String {
                symbol = symbolFor(name)
                action = stepCaption(name, payload["arguments"] as? [String: Any] ?? [:])
            } else if kind == "model_response" {
                let content = (payload["content"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let hasCalls = (payload["toolCalls"] as? [[String: Any]])?.isEmpty == false
                if !content.isEmpty, hasCalls { action = content.count > 64 ? String(content.prefix(64)) + "\u{2026}" : content }
            }
        case "done":
            action = "Finishing"
        default:
            break
        }
    }
}

// The clay cursor that breathes in a soft halo: the product's signature presence, used in the idle ready
// ring. Its inner core tracks the surface (via Ink.glint) so it reads as a ring, not a filled dot.
struct DeskCursor: View {
    var scale: CGFloat = 1
    @State private var breathing = false

    var body: some View {
        Circle().fill(Ink.clay).frame(width: 13, height: 13)
            .overlay(Circle().fill(Ink.glint).frame(width: 5, height: 5))
            .background(Circle().fill(Ink.clayTint).frame(width: 23, height: 23))
            .scaleEffect(scale)
            .opacity(breathing ? 0.7 : 1)
            .onAppear { withAnimation(.easeInOut(duration: 2).repeatForever(autoreverses: true)) { breathing = true } }
    }
}

// A small clay dot that breathes, the home's one bit of life: a section's live count, a running tile, the
// working presence and eyebrow.
struct PulseDot: View {
    @State private var on = false
    var body: some View {
        Circle().fill(Ink.clay).frame(width: 6, height: 6)
            .opacity(on ? 1 : 0.32)
            .onAppear { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { on = true } }
    }
}

// The clay-tinted square icon used on cards (the design's .gly). Kept here because the secondary screens
// and the consent gate compose it too.
struct ClayGlyph: View {
    let symbol: String
    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 16, weight: .regular))
            .foregroundStyle(Ink.clay)
            .frame(width: 36, height: 36)
            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 10))
    }
}

// A very short title from a task ("Find a quiet hotel in Alfama..." -> "Find quiet hotel"), once the
// first message is sent. The thread header gets a full row, but the home cards are dense, so keep this
// closer to a label than a sentence.
func shortTitle(_ text: String) -> String {
    let normalized = text
        .replacingOccurrences(of: "\n", with: " ")
        .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    var sentence = normalized.split(whereSeparator: { ".!?".contains($0) }).first.map(String.init) ?? normalized
    for prefix in [
        "hey wotann ", "wotann ", "can you please ", "could you please ", "would you please ",
        "can you ", "could you ", "would you ", "please ", "i need you to ", "help me ",
        "help me with ", "handle this: ", "handle this ", "take care of ", "look into "
    ] {
        if sentence.lowercased().hasPrefix(prefix) {
            sentence = String(sentence.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
            break
        }
    }
    for prefix in ["can you please ", "could you please ", "would you please ", "can you ", "could you ", "would you ", "please "] {
        if sentence.lowercased().hasPrefix(prefix) {
            sentence = String(sentence.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
            break
        }
    }
    let cleanWords = sentence
        .split(separator: " ")
        .map { String($0).trimmingCharacters(in: CharacterSet.alphanumerics.inverted) }
        .filter { !$0.isEmpty }
    var words = Array(cleanWords.prefix(3))
    while words.count > 1 && words.joined(separator: " ").count > 28 {
        words.removeLast()
    }
    let trailing = Set(["a", "an", "and", "at", "for", "from", "in", "my", "of", "on", "or", "the", "to", "with"])
    while words.count > 1, let last = words.last, trailing.contains(last.lowercased()) {
        words.removeLast()
    }
    let title = words.joined(separator: " ")
    guard !title.isEmpty else { return "New" }
    return title.prefix(1).uppercased() + String(title.dropFirst())
}

// A m:ss elapsed clock for the live rows.
func clockText(_ elapsed: TimeInterval) -> String {
    let total = Int(elapsed)
    return String(format: "%d:%02d", total / 60, total % 60)
}

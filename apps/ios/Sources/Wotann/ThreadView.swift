import SwiftUI

// The thread: a live view of your Mac on top, the conversation underneath. The Stage pane is the hero and
// the default - you watch the agent work (its perception when it operates an app, its steps otherwise) in
// a window pinned to the top, and the dialogue (what you asked, what it answered, what it touched) scrolls
// below it. A composer with permission + model controls sits at the bottom. This is the watch-from-pocket
// idea made the center of the app, not a card you go find.
struct ThreadView: View {
    @Bindable var model: ThreadModel
    @Environment(\.dismiss) private var dismiss
    @State private var composer = ""
    @FocusState private var composerFocused: Bool

    var body: some View {
        ZStack(alignment: .bottom) {
            Ink.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                header
                StagePane(model: model)
                conversation
                if let question = model.question {
                    // The agent asked something: the question card takes the composer's place so it is
                    // unmissable, and the answer resumes the turn rather than starting a new one.
                    QuestionCard(question: question) { model.answer($0) }
                } else {
                    ComposerControls(model: model)
                    Composer(text: $composer, focused: $composerFocused, running: model.running, onSend: send)
                }
            }
            if let approval = model.approval {
                ConsentGate(
                    approval: approval,
                    allow: { model.respond(approved: true) },
                    deny: { model.respond(approved: false) }
                )
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            model.start()
            if composer.isEmpty, !model.seedText.isEmpty { composer = model.seedText }
            if model.isNew {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { composerFocused = true }
            }
        }
        .onDisappear { model.stop() }
        // The Canvas opens over the thread when an artifact is opened (a turn's card, or a promoted answer).
        // Driven by item: so the open state is a tracked binding - a get-closure read is not observed and
        // would never present the cover.
        .fullScreenCover(item: $model.openArtifact) { _ in
            CanvasView(model: model)
        }
    }

    private func send() {
        let text = composer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        composer = ""
        model.send(text)
    }

    private var header: some View {
        HStack(spacing: 11) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            .buttonStyle(.plain)
            Text(model.title).font(.serif(17)).foregroundStyle(Ink.ink).lineLimit(1)
            Spacer(minLength: 8)
            ConnPill()
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 9)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    // The conversation underneath the Stage: your messages, the agent's answers, and a trust receipt per
    // finished turn. The live work (steps, perception) lives in the Stage pane above, not inline here.
    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    ForEach(model.turns) { turn in
                        TurnBubbles(turn: turn, model: model).id(turn.id)
                    }
                    Color.clear.frame(height: 4).id("bottom")
                }
                .padding(.horizontal, 16).padding(.top, 14)
            }
            .scrollDismissesKeyboard(.interactively)
            // Follow the latest message. One combined signal (turns, the streaming answer, new steps, the
            // running state, a pending question) keeps the newest content in view, in a single onChange so
            // the modifier chain stays short enough for the type-checker.
            .onChange(of: scrollSignal) { _, _ in scrollDown(proxy) }
            .onAppear { scrollDown(proxy, animated: false) }
        }
    }

    // A compact value that changes whenever the conversation grows, so one onChange follows it all.
    private var scrollSignal: String {
        let t = model.latest
        return "\(model.turns.count).\(t?.answer.count ?? 0).\(t?.steps.count ?? 0).\(model.running).\(model.question?.callId ?? "")"
    }

    private func scrollDown(_ proxy: ScrollViewProxy, animated: Bool = true) {
        if animated {
            withAnimation(.easeOut(duration: 0.22)) { proxy.scrollTo("bottom", anchor: .bottom) }
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
    }
}

// The Stage pane: the live window onto your Mac, the hero of the thread while the agent works. When a turn
// is running or being watched it shows the WorkWindow (the semantic perception, or the per-action
// animation); when nothing is active it collapses to one calm resting line so the conversation has the
// room. No trust bar above it and no caption under it - the window's own chrome carries where the agent
// is and the live clock, and the current action animates inside the window.
struct StagePane: View {
    let model: ThreadModel

    private var turn: Turn? { model.latest }
    // The Stage is the LIVE window: show the WorkWindow only while the latest turn is actually running,
    // then collapse to the resting strip. It used to stay open whenever a turn had ever produced a
    // perception frame, so a finished computer-use turn left a stale window pinned at the top, on top of
    // the answer below it - the overlap Gabriel saw. (#143)
    private var active: Bool { turn?.running ?? false }

    var body: some View {
        VStack(spacing: 0) {
            if let turn, active {
                WorkStage(
                    frame: turn.frame,
                    thinking: turn.thinking,
                    steps: turn.steps,
                    running: turn.running,
                    elapsed: turn.elapsed
                )
                .lift()
            } else {
                restingStrip
            }
        }
        .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 12)
        .frame(maxWidth: .infinity)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
        .animation(.easeOut(duration: 0.28), value: active)
    }

    // When nothing is running, a quiet single line (the cursor resting on your Mac) instead of a big empty
    // card, so the conversation leads and the pane does not shout.
    private var restingStrip: some View {
        HStack(spacing: 10) {
            InkTrailCursor().scaleEffect(0.7)
            Text(turn == nil ? "Ask me to do something on your Mac" : "Ready on your Mac")
                .font(.system(size: 12.5, weight: .medium)).foregroundStyle(Ink.ink3)
            Spacer()
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

// One turn in the conversation: your message, the agent's answer, and a collapsible trust receipt. The
// live work for the active turn is shown in the Stage pane above; here a finished turn reads as clean
// dialogue with the receipt one tap away.
struct TurnBubbles: View {
    let turn: Turn
    let model: ThreadModel

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let user = turn.userText { UserBubble(text: user) }
            if turn.running, turn.answer.isEmpty, turn.userText != nil { workingNote }
            if !turn.answer.isEmpty { ThreadAnswer(text: turn.answer, live: turn.running && !turn.finished) }
            // The work record (thinking + actions), differentiated and collapsed, once the turn settles.
            // While the turn runs this same work is the live Stage above; here it becomes the tucked
            // receipt under the answer, so the result leads and the detail is one tap away. (#142)
            if turn.finished, !turn.steps.isEmpty { TurnWork(turn: turn) }
            // The turn's tangible output: a document it built (a comparison) opens straight into the Canvas;
            // a plain answer can be promoted into an editable document. Either way the Canvas is one tap away.
            if turn.finished, let artifactId = turn.artifactId {
                ArtifactCard(type: turn.artifactType ?? "doc") { model.openCanvas(artifactId) }
            } else if turn.finished, !turn.answer.isEmpty {
                OpenInCanvasButton { model.promote(turn) }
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

// Your message: a warm right-aligned bubble, so the conversation reads as a dialogue.
struct UserBubble: View {
    let text: String
    var body: some View {
        HStack {
            Spacer(minLength: 36)
            Text(text)
                .font(.system(size: 15))
                .foregroundStyle(Ink.ink)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair, lineWidth: 0.5))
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
            Text(step.text)
                .font(.system(size: 12.5, weight: step.kind == .thought ? .regular : .medium))
                .italic(step.kind == .thought)
                .foregroundStyle(textTint)
                .lineLimit(2)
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
        Group {
            if live { Text(text) } else { Text(parsed) }
        }
        // The answer is body text, so it is a clean sans at a comfortable reading size, not the big
        // editorial serif - serif is reserved for headlines and the Ledger. Professional, not shouty.
        .font(.system(size: 15))
        .foregroundStyle(Ink.ink)
        .lineSpacing(5)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 2)
        .onAppear { if !live { parsed = Self.render(text) } }
        .onChange(of: live) { _, nowLive in if !nowLive { parsed = Self.render(text) } }
        .onChange(of: text) { _, newText in if !live { parsed = Self.render(newText) } }
    }

    static func render(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

// The work record for a finished turn: the agent's thinking and the actions it took, collapsed to a
// one-line receipt by default and expandable to the full, differentiated feed. The trust surface, tucked
// under the answer so the result leads and the detail is one tap away. (#142)
struct TurnWork: View {
    let turn: Turn
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.easeOut(duration: 0.18)) { open.toggle() } } label: {
                HStack(spacing: 7) {
                    Image(systemName: "checkmark.seal").font(.system(size: 11.5)).foregroundStyle(Ink.clay.opacity(0.85))
                    Text(open ? "What it did" : receiptText).font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
                    Spacer(minLength: 4)
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Ink.ink3)
                }
            }
            .buttonStyle(.plain)

            if open {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(turn.steps) { WorkStepRow(step: $0) }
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

// The composer's controls: permissions (Ask first / Read only / Full access) and the model + effort. Both
// set the conversation on the daemon, mid-thread or before the first message, so the phone is not stuck on
// whatever defaults the Mac had. Flat native menus (no submenus) so a tap is instant and always registers.
struct ComposerControls: View {
    let model: ThreadModel

    var body: some View {
        HStack(spacing: 8) {
            Menu {
                picked("Ask first", on: model.accessLevel == "ask") { model.setAccess("ask") }
                picked("Read only", on: model.accessLevel == "read") { model.setAccess("read") }
                picked("Full access", on: model.accessLevel == "full") { model.setAccess("full") }
                Text("Opening a website or app, email, and the shell always ask, even on Full.")
            } label: {
                pill("checkmark.shield", model.accessLabel)
            }
            Menu {
                ForEach(model.models) { choice in
                    if choice.efforts.isEmpty {
                        picked(choice.label, on: model.modelId == choice.id) { model.setModel(choice.id, effort: nil) }
                    } else {
                        ForEach(choice.efforts) { effort in
                            picked("\(choice.label) \u{00B7} \(effort.label)",
                                   on: model.modelId == choice.id && model.effort == effort.value) {
                                model.setModel(choice.id, effort: effort.value)
                            }
                        }
                    }
                }
            } label: {
                pill("cpu", model.modelLabel)
            }
            Spacer()
        }
        .padding(.horizontal, 14).padding(.top, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
    }

    private func picked(_ title: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            if on { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }

    private func pill(_ icon: String, _ text: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon).font(.system(size: 11))
            Text(text).font(.system(size: 12, weight: .medium)).lineLimit(1)
            Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
        }
        .foregroundStyle(Ink.ink2)
        .padding(.horizontal, 11).padding(.vertical, 7)
        .background(Ink.sunk, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
    }
}

// The composer: a growing field and a send. The placeholder adapts so steering a running task reads
// naturally. Pinned to the bottom, paper background, safe-area aware.
struct Composer: View {
    @Binding var text: String
    var focused: FocusState<Bool>.Binding
    let running: Bool
    let onSend: () -> Void

    private var canSend: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        HStack(alignment: .bottom, spacing: 10) {
            TextField(running ? "Add a note, or steer it" : "Ask Wotann to do anything", text: $text, axis: .vertical)
                .font(.system(size: 15))
                .foregroundStyle(Ink.ink)
                .lineLimit(1...5)
                .focused(focused)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Ink.card, in: RoundedRectangle(cornerRadius: 20))
                .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.hair2, lineWidth: 0.5))
            Button { onSend() } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Ink.onInk)
                    .frame(width: 38, height: 38)
                    .background(canSend ? Ink.ink : Ink.ink3, in: Circle())
            }
            .buttonStyle(.plain)
            .disabled(!canSend)
        }
        .padding(.horizontal, 14).padding(.top, 6).padding(.bottom, 8)
        .background(Ink.paper)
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
            Text(question.question).font(.serif(17)).foregroundStyle(Ink.ink)
                .fixedSize(horizontal: false, vertical: true)

            if !question.options.isEmpty {
                VStack(spacing: 8) {
                    ForEach(question.options, id: \.self) { option in
                        Button { answer(option) } label: {
                            HStack(spacing: 8) {
                                Text(option).font(.system(size: 14, weight: .medium)).foregroundStyle(Ink.ink)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Ink.clay)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 12)
                            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.clayLine, lineWidth: 0.5))
                        }
                        .buttonStyle(.plain)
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
                Button { answer(custom) } label: {
                    Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold)).foregroundStyle(Ink.onInk)
                        .frame(width: 38, height: 38)
                        .background(canSend ? Ink.ink : Ink.ink3, in: Circle())
                }
                .buttonStyle(.plain).disabled(!canSend)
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

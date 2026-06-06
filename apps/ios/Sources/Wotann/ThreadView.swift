import SwiftUI

// The thread: a live view of your Mac on top, the conversation underneath. The Stage pane is the hero and
// the default - you watch the agent work (its perception when it operates an app, its steps otherwise) in
// a window pinned to the top, and the dialogue (what you asked, what it answered, what it touched) scrolls
// below it. A composer with permission + model controls sits at the bottom. This is the watch-from-pocket
// idea made the center of the app, not a card you go find.
struct ThreadView: View {
    let model: ThreadModel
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
                        TurnBubbles(turn: turn).id(turn.id)
                    }
                    Color.clear.frame(height: 4).id("bottom")
                }
                .padding(.horizontal, 16).padding(.top, 14)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: model.turns.count) { _, _ in scrollDown(proxy) }
            .onChange(of: model.running) { _, _ in scrollDown(proxy) }
        }
    }

    private func scrollDown(_ proxy: ScrollViewProxy) {
        withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("bottom", anchor: .bottom) }
    }
}

// The Stage pane: the live window onto your Mac, the default hero of the thread. It adapts to what the
// latest turn is doing - the semantic perception when the agent operates an app or the web, the live
// see-everything step feed while it works, and a calm resting state when nothing is running. Always
// present, so the watch-it-work view is the center of the surface rather than something to uncover.
struct StagePane: View {
    let model: ThreadModel

    private var turn: Turn? { model.latest }
    private var running: Bool { turn?.running ?? false }
    private var watching: Bool { turn?.watching ?? false }

    var body: some View {
        VStack(spacing: 12) {
            trustStrip
            window
            if running, !nowText.isEmpty { nowLine }
        }
        .padding(.top, 11).padding(.bottom, 13)
        .frame(maxWidth: .infinity)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
        .animation(.easeOut(duration: 0.25), value: running)
        .animation(.easeOut(duration: 0.25), value: watching)
    }

    // The trust line from the design: this runs on your own Mac, for free, with a live clock + heartbeat.
    private var trustStrip: some View {
        HStack(spacing: 7) {
            Image(systemName: "house").font(.system(size: 11)).foregroundStyle(Ink.ink3)
            Text("on your Mac").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink)
            Circle().fill(Ink.ink3).frame(width: 3, height: 3)
            Text("$0 \u{00B7} free").font(.system(size: 12, weight: .bold)).foregroundStyle(Ink.ok)
            Spacer()
            if let turn, turn.elapsed >= 1 {
                Text(clock(turn.elapsed)).font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink2).monospacedDigit()
            }
            if running { Heartbeat() }
        }
        .padding(.horizontal, 16)
    }

    // The persistent hero window. When the agent operates an app or the web it is the semantic re-render
    // (the watch-it-work card); otherwise it is a clean lifted card that is working or at rest. Always
    // present and prominent, so watching the work is the default, not something to uncover.
    @ViewBuilder private var window: some View {
        if watching, let frame = turn?.frame {
            StageCanvas(frame: frame, running: running)
                .lift()
                .padding(.horizontal, 16)
        } else if running, let turn {
            workingCard(turn)
        } else {
            restingCard
        }
    }

    private func workingCard(_ turn: Turn) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            if !turn.thinking.isEmpty {
                Text(turn.thinking).font(.serif(15)).foregroundStyle(Ink.ink).lineLimit(3).transition(.opacity)
            }
            ForEach(turn.steps.suffix(5)) { step in
                StepRow(step: step)
                    .transition(.asymmetric(insertion: .opacity.combined(with: .move(edge: .bottom)), removal: .opacity))
            }
            if turn.steps.isEmpty, turn.thinking.isEmpty {
                HStack(spacing: 9) {
                    ProgressView().controlSize(.small).tint(Ink.clay)
                    Text("Thinking\u{2026}").font(.system(size: 14)).foregroundStyle(Ink.ink3)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 150, alignment: .topLeading)
        .padding(16)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
        .padding(.horizontal, 16)
        .animation(.easeOut(duration: 0.22), value: turn.steps.count)
    }

    private var restingCard: some View {
        VStack(spacing: 11) {
            Image(systemName: "sparkles").font(.system(size: 24)).foregroundStyle(Ink.clay.opacity(0.85))
            Text(restingText).font(.serif(15)).foregroundStyle(Ink.ink2)
                .multilineTextAlignment(.center).lineLimit(3).frame(maxWidth: 280)
        }
        .frame(maxWidth: .infinity, minHeight: 160)
        .padding(20)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair, lineWidth: 0.5))
        .lift()
        .padding(.horizontal, 16)
    }

    // The current step as ledger marginalia under the window (a clay margin rule + the line), the way the
    // locked design shows "Starting".
    private var nowLine: some View {
        HStack(spacing: 11) {
            Text(nowText).font(.serif(14)).foregroundStyle(Ink.ink).lineLimit(1)
            Spacer()
        }
        .padding(.leading, 11)
        .overlay(Rectangle().fill(Ink.clay).frame(width: 2), alignment: .leading)
        .padding(.horizontal, 16)
    }

    private var nowText: String {
        if let thinking = turn?.thinking, !thinking.isEmpty { return thinking }
        if let last = turn?.steps.last { return last.text }
        return running ? "Starting" : ""
    }

    private var restingText: String {
        if let last = turn?.steps.last { return "Last: \(last.text)" }
        if turn == nil { return "Ask me to do something on your Mac. You will watch it happen here." }
        return "Done. Ask for the next thing below."
    }

    private func clock(_ elapsed: TimeInterval) -> String {
        let total = Int(elapsed)
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

// One turn in the conversation: your message, the agent's answer, and a collapsible trust receipt. The
// live work for the active turn is shown in the Stage pane above; here a finished turn reads as clean
// dialogue with the receipt one tap away.
struct TurnBubbles: View {
    let turn: Turn

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let user = turn.userText { UserBubble(text: user) }
            if !turn.answer.isEmpty { ThreadAnswer(text: turn.answer, live: turn.running && !turn.finished) }
            if turn.running, turn.answer.isEmpty, turn.userText != nil { workingNote }
            if turn.finished, !turn.ledger.isEmpty { LedgerDisclosure(turn: turn) }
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

// One line of the see-everything feed: a glyph, the plain-language step, and a running/done state.
struct StepRow: View {
    let step: TurnStep
    var body: some View {
        HStack(spacing: 9) {
            Image(systemName: step.symbol).font(.system(size: 12)).foregroundStyle(step.running ? Ink.clay : Ink.ink3).frame(width: 16)
            Text(step.text).font(.system(size: 12.5)).foregroundStyle(step.running ? Ink.ink : Ink.ink2).lineLimit(1)
            Spacer(minLength: 4)
            if step.running { ProgressView().controlSize(.mini).tint(Ink.clay) }
            else { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Ink.ok.opacity(0.7)) }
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
        .font(.serif(16))
        .foregroundStyle(Ink.ink)
        .lineSpacing(4)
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

// The trust receipt for a finished turn: what it touched, typeset, collapsed by default. Tap to read it.
struct LedgerDisclosure: View {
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
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(turn.ledger) { line in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(line.verb).font(.serif(13)).foregroundStyle(Ink.ink).frame(width: 64, alignment: .leading)
                            Text(line.target.isEmpty ? "\u{2014}" : line.target).font(.monoUI(11)).foregroundStyle(Ink.ink2).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                    }
                    Text(receiptText).font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.ink3).padding(.top, 4)
                }
                .padding(.top, 10)
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 10)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }

    private var receiptText: String {
        let reads = turn.ledger.filter { $0.verb == "Read" || $0.verb == "Opened" }.count
        let prefix = reads > 0 ? "\(reads) read \u{00B7} " : ""
        return prefix + "nothing sent \u{00B7} nothing charged"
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
        .onAppear { if question.options.isEmpty { focused = true } }
    }
}

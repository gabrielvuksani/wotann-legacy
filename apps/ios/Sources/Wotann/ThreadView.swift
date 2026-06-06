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
                ComposerControls(model: model)
                Composer(text: $composer, focused: $composerFocused, running: model.running, onSend: send)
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
        VStack(spacing: 0) {
            statusStrip
            content
        }
        .frame(maxWidth: .infinity)
        .background(Ink.card)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
        .animation(.easeOut(duration: 0.25), value: running)
        .animation(.easeOut(duration: 0.25), value: watching)
    }

    // A thin strip naming the live state: Watching live / Working / Ready, with the host and a heartbeat.
    private var statusStrip: some View {
        HStack(spacing: 7) {
            Circle().fill(running ? Ink.clay : Ink.ink3).frame(width: 6, height: 6)
            Text(statusText).font(.system(size: 10.5, weight: .heavy)).tracking(0.7).foregroundStyle(running ? Ink.clay : Ink.ink3)
            if let host = turn?.frame?.host, !host.isEmpty {
                Text("\u{00B7} \(host)").font(.system(size: 10.5, weight: .semibold)).foregroundStyle(Ink.ink3).lineLimit(1)
            }
            Spacer()
            Text("on your Mac").font(.system(size: 10, weight: .medium)).foregroundStyle(Ink.ink3)
            if running { Heartbeat() }
        }
        .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 8)
    }

    @ViewBuilder private var content: some View {
        if watching, let frame = turn?.frame {
            // The agent is operating an app or the web: the semantic re-render, the watch-it-work hero.
            StageCanvas(frame: frame, running: running)
                .padding(.horizontal, 14).padding(.bottom, 13)
        } else if running, let turn {
            // Working without a visual surface (files, reminders, the shell): the live step feed.
            workingFeed(turn)
        } else {
            restingState
        }
    }

    private func workingFeed(_ turn: Turn) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !turn.thinking.isEmpty {
                Text(turn.thinking).font(.serif(14)).foregroundStyle(Ink.ink).lineLimit(2).transition(.opacity)
            }
            ForEach(turn.steps.suffix(5)) { step in
                StepRow(step: step)
                    .transition(.asymmetric(insertion: .opacity.combined(with: .move(edge: .bottom)), removal: .opacity))
            }
            if turn.steps.isEmpty, turn.thinking.isEmpty {
                HStack(spacing: 9) {
                    ProgressView().controlSize(.small).tint(Ink.clay)
                    Text("Thinking\u{2026}").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading)
        .padding(.horizontal, 16).padding(.bottom, 14)
        .animation(.easeOut(duration: 0.22), value: turn.steps.count)
        .animation(.easeOut(duration: 0.22), value: turn.thinking)
    }

    // Nothing running: a calm, centered window so the hero is never an empty box. Shows the last thing it
    // did, or an invitation on a fresh thread.
    private var restingState: some View {
        VStack(spacing: 10) {
            Image(systemName: "sparkles").font(.system(size: 22)).foregroundStyle(Ink.clay.opacity(0.8))
            Text(restingText).font(.serif(15)).foregroundStyle(Ink.ink2)
                .multilineTextAlignment(.center).lineLimit(3).frame(maxWidth: 280)
        }
        .frame(maxWidth: .infinity, minHeight: 150)
        .padding(.horizontal, 20).padding(.vertical, 18)
    }

    private var statusText: String {
        if watching { return running ? "Watching live" : "Watched" }
        if running { return "Working" }
        return "Ready"
    }

    private var restingText: String {
        if let last = turn?.steps.last { return "Last: \(last.text)" }
        if turn == nil { return "Ask me to do something on your Mac. You will watch it happen here." }
        return "Done. Ask for the next thing below."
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
            if !turn.answer.isEmpty { ThreadAnswer(text: turn.answer) }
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

// The agent's answer, rendered inline as markdown in the editorial serif, tuned for the thread's width.
struct ThreadAnswer: View {
    let text: String
    var body: some View {
        Text(rendered)
            .font(.serif(16))
            .foregroundStyle(Ink.ink)
            .lineSpacing(4)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 2)
    }

    private var rendered: AttributedString {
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
            .disabled(model.models.isEmpty)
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

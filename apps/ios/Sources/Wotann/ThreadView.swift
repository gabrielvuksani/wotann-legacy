import SwiftUI

// The thread: one conversation with your Mac that holds everything. You type a task, watch the agent work
// inline (its thinking, every step, and the Work Stage when it operates your computer), read the answer,
// and reply, all in one continuous flow. The hand-off sheet, the separate watch screen, and the standalone
// ledger are gone: each is now a layer of a turn here. A composer at the bottom, because a phone needs to
// talk back; steering is just sending another message.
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
                thread
                ComposerControls(model: model)
                Composer(
                    text: $composer,
                    focused: $composerFocused,
                    running: model.running,
                    onSend: send
                )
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
            // Focus a fresh thread so it is ready to type into, after the cover settles (focusing during
            // the presentation transition is unreliable, which was part of the old "buggy input" feel).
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
            VStack(alignment: .leading, spacing: 1) {
                Text(model.title).font(.serif(17)).foregroundStyle(Ink.ink).lineLimit(1)
                TrustLine()
            }
            Spacer(minLength: 8)
            ConnPill()
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 9)
        .background(Ink.paper)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    private var thread: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if model.turns.isEmpty, !model.loadingHistory { EmptyThreadHint() }
                    ForEach(model.turns) { turn in
                        TurnView(turn: turn, onStop: { model.cancelTurn() }).id(turn.id)
                    }
                    Color.clear.frame(height: 4).id("bottom")
                }
                .padding(.horizontal, 16).padding(.top, 14)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: model.turns.count) { _, _ in scrollDown(proxy) }
            .onChange(of: model.running) { _, _ in scrollDown(proxy) }
            .onAppear { scrollDown(proxy) }
        }
    }

    private func scrollDown(_ proxy: ScrollViewProxy) {
        withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo("bottom", anchor: .bottom) }
    }
}

// One turn: your message, then the agent's response built in layers (the work it does, the inline Stage
// while it operates your computer, the answer, and the trust receipt once it finishes).
struct TurnView: View {
    let turn: Turn
    let onStop: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let user = turn.userText { UserBubble(text: user) }
            if showsWork { WorkCard(turn: turn, onStop: onStop) }
            if !turn.answer.isEmpty { ThreadAnswer(text: turn.answer) }
            if turn.finished, !turn.ledger.isEmpty { LedgerDisclosure(turn: turn) }
            if let failure = turn.failure { FailureNote(text: failure) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // The work card shows when the agent is operating, has taken steps, or is still thinking before its
    // first answer. A pure conversational turn (a plain answer) skips it entirely.
    private var showsWork: Bool {
        turn.watching || !turn.steps.isEmpty || (turn.running && turn.answer.isEmpty)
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

// The agent's live work for a turn: the current step (its thinking or the latest action), the inline Work
// Stage when it operates your computer, the full see-everything feed, and a stop while it runs. Collapses
// to a one-line summary once finished, expandable to review every step.
struct WorkCard: View {
    let turn: Turn
    let onStop: () -> Void
    // The work feed is shown by DEFAULT (watch-as-you-work is a staple, not something to go find): you
    // see every step as it happens and it stays visible when the turn settles. The chevron collapses it.
    @State private var expanded = true

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            headerRow
            if turn.watching {
                watchStrip
                StageCanvas(frame: turn.frame, running: turn.running)
            }
            if showSteps {
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(turn.steps) { step in StepRow(step: step) }
                }
            }
            if turn.running { stopRow }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 15))
        .overlay(RoundedRectangle(cornerRadius: 15).stroke(Ink.hair, lineWidth: 0.5))
    }

    private var headerRow: some View {
        Button {
            if turn.finished, !turn.steps.isEmpty { withAnimation(.easeOut(duration: 0.18)) { expanded.toggle() } }
        } label: {
            HStack(spacing: 10) {
                if turn.running { Heartbeat() } else { Image(systemName: "checkmark.seal.fill").font(.system(size: 13)).foregroundStyle(Ink.clay.opacity(0.85)) }
                Text(caption).font(.serif(14)).foregroundStyle(Ink.ink).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 6)
                if turn.elapsed >= 1 { Text(clock).font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.ink3).monospacedDigit() }
                if turn.finished, !turn.steps.isEmpty {
                    Image(systemName: expanded ? "chevron.up" : "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.ink3)
                }
            }
        }
        .buttonStyle(.plain)
        .disabled(!(turn.finished && !turn.steps.isEmpty))
    }

    private var stopRow: some View {
        Button { onStop() } label: {
            HStack(spacing: 6) {
                Image(systemName: "stop.fill").font(.system(size: 10))
                Text("Stop").font(.system(size: 12, weight: .semibold))
            }
            .foregroundStyle(Ink.ink2)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Ink.sunk, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    // The "watching live" header on the inline Stage: this is the watch-from-pocket moment, so it reads as
    // a live window into your Mac rather than a passive log. The differentiation, made a staple of a turn.
    private var watchStrip: some View {
        HStack(spacing: 6) {
            Circle().fill(Ink.clay).frame(width: 5, height: 5)
            Text(turn.running ? "Watching live" : "Watched")
                .font(.system(size: 10, weight: .heavy)).tracking(0.7).foregroundStyle(Ink.clay)
            if let host = turn.frame?.host, !host.isEmpty {
                Text("\u{00B7} \(host)").font(.system(size: 10, weight: .semibold)).foregroundStyle(Ink.ink3).lineLimit(1)
            }
            Spacer()
        }
    }

    // While running: the live caption (its thinking, the latest step, or "Working"). Finished: a summary.
    private var caption: String {
        if turn.finished {
            let n = turn.steps.count
            return n == 0 ? "Done" : "Worked \u{00B7} \(n) step\(n == 1 ? "" : "s")"
        }
        if !turn.thinking.isEmpty { return turn.thinking }
        if let last = turn.steps.last { return last.text }
        return "Working"
    }

    // Show the step feed while running (so you see everything), or when a finished card is expanded.
    private var showSteps: Bool {
        !turn.steps.isEmpty && (turn.running || expanded)
    }

    private var clock: String {
        let total = Int(turn.elapsed)
        return String(format: "%d:%02d", total / 60, total % 60)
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

// The trust receipt for a finished turn: what it touched, typeset, with the wax seal and a "nothing sent,
// nothing charged" line. Collapsed by default (the answer is the point); tap to read what it did.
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

// The composer: a growing field and a send. The placeholder adapts so steering a running task reads
// naturally. Pinned to the bottom with a hairline, paper background, safe-area aware.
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

// The composer's controls: permissions (Ask first / Read only / Full access) and the model + effort. Both
// set the conversation on the daemon, mid-thread or before the first message, so the phone is not stuck on
// whatever defaults the Mac had. Native menus, on paper, carrying the top hairline of the composer area.
struct ComposerControls: View {
    let model: ThreadModel

    var body: some View {
        HStack(spacing: 8) {
            Menu {
                accessButton("ask", "Ask first", "hand.raised")
                accessButton("read", "Read only", "eye")
                accessButton("full", "Full access", "bolt")
            } label: {
                pill("checkmark.shield", model.accessLabel)
            }
            Menu {
                ForEach(model.models) { choice in
                    if choice.efforts.isEmpty {
                        Button { model.setModel(choice.id, effort: nil) } label: { Text(choice.label) }
                    } else {
                        Menu(choice.label) {
                            ForEach(choice.efforts) { effort in
                                Button { model.setModel(choice.id, effort: effort.value) } label: { Text(effort.label) }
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

    private func accessButton(_ level: String, _ label: String, _ icon: String) -> some View {
        Button { model.setAccess(level) } label: {
            Label(label, systemImage: model.accessLevel == level ? "checkmark" : icon)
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

// The slim trust line under the thread title: the work runs on your own Mac, free, the product's pitch.
struct TrustLine: View {
    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: "house").font(.system(size: 9)).foregroundStyle(Ink.ink3)
            Text("on your Mac").font(.system(size: 10.5, weight: .medium)).foregroundStyle(Ink.ink3)
            Circle().fill(Ink.ink3).frame(width: 2.5, height: 2.5)
            Text("$0").font(.system(size: 10.5, weight: .bold)).foregroundStyle(Ink.ok)
        }
    }
}

// The empty state for a brand-new thread: a calm invitation, so the first thing is not a blank page.
struct EmptyThreadHint: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("What should I take off your plate?").font(.serif(20)).foregroundStyle(Ink.ink)
            Text("Ask me to plan something, dig through your files, fill out a form, or operate an app on your Mac. You will see every step, and I will ask before anything risky.")
                .font(.system(size: 14)).foregroundStyle(Ink.ink2).lineSpacing(3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 24).padding(.bottom, 8)
    }
}

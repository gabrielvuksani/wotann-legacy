import SwiftUI

// The Work Stage: watch the agent operate your Mac and direct it. The page it is on is re-rendered
// natively from the same accessibility tree the agent reads (a semantic re-render, never a screenshot):
// real rows, the acted-on one ringed, the clay cursor with its ink trail resting on it, and a one-line
// intent. A trust HUD says what has control and "on your Mac, $0". The hero of the locked design.
struct StageView: View {
    let model: StageModel
    @Environment(\.dismiss) private var dismiss
    @State private var steering = false
    @State private var steerText = ""
    @State private var replyText = ""
    @State private var showLedger = false

    // Watch mode (the agent is operating a page/app, so there is perception to render) vs a plain
    // conversational turn (it answered or asked, no browser). The surface adapts to the shape of the turn.
    private var watching: Bool { model.frame != nil }

    var body: some View {
        ZStack(alignment: .bottom) {
            Ink.paper.ignoresSafeArea()

            VStack(spacing: 0) {
                header
                TrustHUD(host: model.frame?.host, elapsed: model.elapsed, running: model.running)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        // The "watch it work" canvas only when the agent is actually operating a page or app
                        // (a real perception frame). A conversational turn has none, so it never hangs here.
                        if watching {
                            StageCanvas(frame: model.frame, running: model.running)
                                .padding(.horizontal, 16)
                        }
                        // The agent's answer, inline (rendered markdown), so a reply or a question is read
                        // right here rather than buried behind "See what it did".
                        if !model.answer.isEmpty {
                            AnswerBlock(text: model.answer)
                        }
                        // A calm thinking state before the first answer, so a conversational turn reads as
                        // working rather than stuck.
                        if model.answer.isEmpty, !watching, model.running {
                            ThinkingState()
                        }
                        // The browser step caption belongs only to watch mode; never show a stale "Starting"
                        // now-line on a conversational turn.
                        if watching, model.running { NowLine(text: model.nowLine, running: true) }
                        if let failure = model.failure { failureNote(failure) }
                        Color.clear.frame(height: 12)
                    }
                }
                controls
            }

            if let approval = model.approval {
                ConsentGate(approval: approval,
                            allow: { model.respond(approved: true) },
                            deny: { model.respond(approved: false) })
            }
        }
        .onAppear { model.start(initialText: model.initialText) }
        .onDisappear { model.stop() }
        .fullScreenCover(isPresented: $showLedger) { LedgerView(live: model) }
    }

    private var header: some View {
        HStack(spacing: 10) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            Text(model.title).font(.serif(17)).foregroundStyle(Ink.ink)
                .lineLimit(2).minimumScaleFactor(0.85).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 9)
    }

    @ViewBuilder private var controls: some View {
        if model.finished {
            // The agent often answers in text or asks a clarifying question, so the finished state leads
            // with a reply (the back-and-forth), and keeps the Ledger one tap away underneath. The Ledger
            // opens as a cover (not a push) so there is a single back button, not two.
            VStack(spacing: 9) {
                replyBox
                Button { showLedger = true } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "checkmark.seal").font(.system(size: 11.5))
                        Text("See what it did").font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.ink2)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 12)
        } else if watching {
            // Watch mode: take the wheel or pause, with quick steer chips.
            VStack(spacing: 0) {
                HStack(spacing: 10) {
                    Button { steering.toggle() } label: {
                        controlLabel("hand.raised", "Take the wheel", primary: true)
                    }.buttonStyle(.plain)
                    Button { model.cancelTurn() } label: {
                        controlLabel("pause.fill", "Pause", primary: false)
                    }.buttonStyle(.plain)
                }
                .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 8)

                if steering { steerBox } else { steerChips }
            }
        } else {
            // A conversational turn still thinking: a single calm Stop, none of the watch chrome.
            Button { model.cancelTurn() } label: {
                controlLabel("pause.fill", "Stop", primary: false)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 12)
        }
    }

    private var steerChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(["Only nonstops", "Cheapest", "Skip the ads", "Summarize"], id: \.self) { chip in
                    Button { model.steer(chip) } label: {
                        Text(chip).font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.ink)
                            .padding(.horizontal, 13).padding(.vertical, 8)
                            .background(Ink.card, in: Capsule())
                            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                    }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
        }
        .padding(.vertical, 4)
        .padding(.bottom, 8)
    }

    private var steerBox: some View {
        HStack(spacing: 10) {
            TextField("Tell it what to do next", text: $steerText)
                .font(.system(size: 13))
                .foregroundStyle(Ink.ink)
            Button {
                model.steer(steerText); steerText = ""; steering = false
            } label: {
                Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.onInk)
                    .frame(width: 30, height: 30).background(Ink.ink, in: Circle())
            }.buttonStyle(.plain)
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
        .padding(.horizontal, 15).padding(.bottom, 10)
    }

    private var replyBox: some View {
        HStack(spacing: 10) {
            TextField("Reply to Wotann", text: $replyText, axis: .vertical)
                .font(.system(size: 14)).foregroundStyle(Ink.ink).lineLimit(1...4)
            Button {
                let trimmed = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return }
                replyText = ""
                model.reply(trimmed)
            } label: {
                Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.onInk)
                    .frame(width: 32, height: 32).background(Ink.ink, in: Circle())
            }
            .buttonStyle(.plain)
            .disabled(replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .opacity(replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
    }

    private func controlLabel(_ symbol: String, _ text: String, primary: Bool) -> some View {
        HStack(spacing: 7) {
            Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
            Text(text).font(.system(size: 12.5, weight: .semibold))
        }
        .foregroundStyle(primary ? Ink.onInk : Ink.ink)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 13)
        .background(primary ? Ink.ink : Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(primary ? Color.clear : Ink.hair2, lineWidth: 0.5))
    }

    private func failureNote(_ message: String) -> some View {
        Text(message)
            .font(.system(size: 13))
            .foregroundStyle(Ink.clayInk)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(13)
            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 16).padding(.top, 10)
    }
}

// The agent's answer, shown inline on the Stage so a text reply or a clarifying question is read right
// here. Renders inline markdown (so "**TIA**" reads as bold) and preserves line breaks, in the editorial
// serif voice the rest of the surface uses.
struct AnswerBlock: View {
    let text: String

    var body: some View {
        Text(rendered)
            .font(.serif(16))
            .foregroundStyle(Ink.ink)
            .lineSpacing(4)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 18)
            .padding(.top, 16)
    }

    private var rendered: AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

// A calm thinking state for a conversational turn before the first answer or frame, so it never reads as
// stuck on the empty browser canvas.
struct ThinkingState: View {
    var body: some View {
        HStack(spacing: 9) {
            ProgressView().controlSize(.small).tint(Ink.clay)
            Text("Thinking\u{2026}").font(.system(size: 13)).foregroundStyle(Ink.ink3)
        }
        .frame(maxWidth: .infinity, minHeight: 120)
    }
}

// The trust strip: who has control, $0, and a heartbeat that proves a long step is not a hang.
struct TrustHUD: View {
    let host: String?
    let elapsed: TimeInterval
    let running: Bool

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "house").font(.system(size: 11)).foregroundStyle(Ink.ink3)
            Text("on your Mac").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink)
            Circle().fill(Ink.ink3).frame(width: 3, height: 3)
            Text("$0 \u{00B7} free").font(.system(size: 11.5, weight: .bold)).foregroundStyle(Ink.ok)
            Spacer()
            Text(clock).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2).monospacedDigit()
            if running { Heartbeat() }
        }
        .padding(.horizontal, 13).padding(.vertical, 9)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 11))
        .overlay(RoundedRectangle(cornerRadius: 11).stroke(Ink.hair, lineWidth: 0.5))
        .padding(.horizontal, 16).padding(.bottom, 12)
    }

    private var clock: String {
        let total = Int(elapsed)
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

// The semantic re-render: the browser chrome, then the perceived rows, the target ringed with the clay
// cursor on it. Built from the StageFrame, not pixels, so it is sharp on a phone and near-zero bandwidth.
struct StageCanvas: View {
    let frame: StageFrame?
    let running: Bool

    var body: some View {
        VStack(spacing: 0) {
            browserChrome
            VStack(spacing: 8) {
                if let frame, !frame.elements.isEmpty {
                    ForEach(frame.elements.prefix(6)) { element in
                        ElementRow(element: element)
                    }
                } else {
                    warming
                }
            }
            .padding(13)
            .background(
                RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.64, y: 0.62), startRadius: 4, endRadius: 150)
                    .background(Color.white)
            )
        }
        .clipShape(RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
    }

    private var browserChrome: some View {
        HStack(spacing: 8) {
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { _ in Circle().fill(Ink.hair2).frame(width: 8, height: 8) }
            }
            HStack(spacing: 6) {
                Image(systemName: "lock.fill").font(.system(size: 9)).foregroundStyle(Ink.ink3)
                Text(frame?.host ?? "your Mac").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 4)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 7))
            .overlay(RoundedRectangle(cornerRadius: 7).stroke(Ink.hair, lineWidth: 0.5))
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    private var warming: some View {
        HStack(spacing: 8) {
            if running { ProgressView().controlSize(.small).tint(Ink.clay) }
            Text(running ? "Looking at the page\u{2026}" : "Waiting to start")
                .font(.system(size: 12)).foregroundStyle(Ink.ink3)
        }
        .frame(maxWidth: .infinity, minHeight: 120)
    }
}

// One perceived element as a native row. The target carries the clay ring and the resting cursor + a
// short ink trail, the one living mark in the ink-on-paper world.
struct ElementRow: View {
    let element: StageElement

    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 8)
                .fill(LinearGradient(colors: [Color(hex: 0xECE2D2), Color(hex: 0xE1D5C2)], startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: 30, height: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(element.name.isEmpty ? element.role.capitalized : element.name)
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink).lineLimit(1)
                Text(element.role).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
            }
            Spacer(minLength: 4)
            if element.isTarget { InkTrailCursor() }
        }
        .padding(.leading, CGFloat(min(element.depth, 4)) * 6 + 11)
        .padding(.trailing, 11)
        .padding(.vertical, 8)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 11))
        .overlay(
            RoundedRectangle(cornerRadius: 11)
                .stroke(element.isTarget ? Ink.clayLine : Ink.hair, lineWidth: element.isTarget ? 1 : 0.5)
        )
        .background(
            element.isTarget
                ? RoundedRectangle(cornerRadius: 11).fill(Ink.clayTint).padding(-3)
                : nil
        )
    }
}

// The clay cursor that breathes, with a short fading ink trail, the product's signature motion at rest.
struct InkTrailCursor: View {
    @State private var breathing = false

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<4, id: \.self) { i in
                Circle().fill(Ink.clay.opacity(0.12 + Double(i) * 0.10))
                    .frame(width: CGFloat(3 + i), height: CGFloat(3 + i))
            }
            ZStack {
                Circle().fill(Ink.clay).frame(width: 15, height: 15)
                Circle().fill(Color(hex: 0xF6EFE9)).frame(width: 7, height: 7)
            }
            .overlay(Circle().stroke(Ink.clayTint, lineWidth: 4))
            .opacity(breathing ? 0.62 : 1)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 2).repeatForever(autoreverses: true)) { breathing = true }
        }
    }
}

// The ledger marginalia line: the current step, in serif, with a clay margin rule and a breathing dot.
struct NowLine: View {
    let text: String
    let running: Bool
    @State private var breathing = false

    var body: some View {
        HStack(spacing: 11) {
            Text(text).font(.serif(14)).foregroundStyle(Ink.ink)
            Spacer()
            if running {
                Circle().fill(Ink.clay).frame(width: 7, height: 7)
                    .opacity(breathing ? 0.5 : 1)
                    .onAppear { withAnimation(.easeInOut(duration: 1.8).repeatForever(autoreverses: true)) { breathing = true } }
            }
        }
        .padding(.leading, 11)
        .overlay(Rectangle().fill(Ink.clay).frame(width: 2), alignment: .leading)
        .padding(.horizontal, 16).padding(.top, 12)
    }
}

// A breathing heartbeat dot for the HUD, so a long step never reads as a hang.
struct Heartbeat: View {
    @State private var on = false
    var body: some View {
        Circle().fill(Ink.ok).frame(width: 7, height: 7)
            .scaleEffect(on ? 1.0 : 0.7)
            .opacity(on ? 1 : 0.5)
            .onAppear { withAnimation(.easeInOut(duration: 1.5).repeatForever(autoreverses: true)) { on = true } }
    }
}

// The consent gate, shown on the Stage when the agent needs a yes for a risky or irreversible step.
// The summary is the plain-language intent; slide-free allow/deny, with deny the easy default.
struct ConsentGate: View {
    let approval: ApprovalRequest
    let allow: () -> Void
    let deny: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.18).ignoresSafeArea().onTapGesture { deny() }
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    ClayGlyph(symbol: "checkmark.shield")
                    Text("Wotann needs your ok").font(.serif(16)).foregroundStyle(Ink.ink)
                }
                Text(approval.summary).font(.system(size: 14)).foregroundStyle(Ink.ink2)
                HStack(spacing: 10) {
                    Button { deny() } label: {
                        Text("Not now").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(.plain)
                    Button { allow() } label: {
                        Text("Allow").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.onInk)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(.plain)
                }
            }
            .padding(18)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.clayLine, lineWidth: 0.5))
            .lift()
            .padding(.horizontal, 26)
        }
    }
}

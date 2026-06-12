import SwiftUI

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

            Text(session.title).font(.display(22)).foregroundStyle(Ink.ink)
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
        .task(id: session.id) { await live.run(session: session.id, link: link) }
    }
}

// The idle hero: a calm ready desk. The breathing clay cursor rests in a soft ring (your Mac, present and
// ready), with an invitation. Tapping anywhere starts a new task. Never an empty launcher. When the
// connected Mac speaks desktop.peek, a quiet eye opens the live screen peek - the companion moment.
struct ReadyDeskHero: View {
    @Environment(AppModel.self) private var app
    let onNew: () -> Void
    @State private var showPeek = false

    private var canPeek: Bool {
        app.connection == .connected && app.rpcMethods.contains("desktop.peek")
    }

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
                if canPeek {
                    Button {
                        Tactile.selection()
                        showPeek = true
                    } label: {
                        Image(systemName: "eye")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Ink.ink2)
                            .frame(width: 32, height: 32)
                            .background(Ink.sunk, in: Circle())
                            .overlay(Circle().stroke(Ink.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(TouchButton())
                    .accessibilityLabel("Peek at the Mac screen")
                }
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
        .sheet(isPresented: $showPeek) {
            MacPeekSheet()
        }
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
        .task(id: session.id) { await live.run(session: session.id, link: link) }
    }
}

// A deliberate handoff surface: when a recent conversation was last touched from another device, the
// home promotes it once so the origin label becomes an action, not just metadata buried in a card.
struct CrossDevicePickupCard: View {
    let session: SessionSummary
    let onOpen: () -> Void

    private var origin: String { session.lastClient?.pickupLabel ?? "From another device" }
    private var preview: String {
        let clean = session.preview
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "  ", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? "Open the full conversation where it left off." : clean
    }

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .center, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 14)
                        .fill(Ink.clayTint)
                    Image(systemName: "iphone.and.arrow.forward")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                }
                .frame(width: 48, height: 48)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.clayLine, lineWidth: 0.5))

                VStack(alignment: .leading, spacing: 4) {
                    Text("CONTINUE \(origin.replacingOccurrences(of: "From ", with: "FROM ").uppercased())")
                        .font(.system(size: 9.5, weight: .heavy))
                        .tracking(0.8)
                        .foregroundStyle(Ink.clay)
                        .lineLimit(1)
                    Text(session.title)
                        .font(.display(17))
                        .foregroundStyle(Ink.ink)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(preview)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .layoutPriority(1)

                Image(systemName: "arrow.up.right")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 30, height: 30)
                    .background(Ink.clayTint, in: Circle())
                    .overlay(Circle().stroke(Ink.clayLine, lineWidth: 0.5))
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.raised, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.clayLine, lineWidth: 0.6))
            .liftSmall()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Continue \(session.title) \(origin.lowercased())")
    }
}

// A parked consent request (the design's .needs). A clay warning, the plain-language intent, and Allow,
// with a quiet "Don't allow" (it sends a real deny). This is the egress / irreversible gate, so the summary states exactly what will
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
                if let detail = approval.detail {
                    Text(detail)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(Ink.ink2)
                        .lineLimit(2)
                }
                if approval.name == "run_command" {
                    Text("A command can read or change files and reach the internet. Approve only what you understand.")
                        .font(.system(size: 10.5))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Text("Wotann needs your OK").font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 8)
            VStack(spacing: 5) {
                Button { respond(true) } label: {
                    Text("Allow").font(.system(size: 11, weight: .bold)).foregroundStyle(Ink.onInk)
                        .padding(.horizontal, 13).padding(.vertical, 7)
                        .background(Ink.clay, in: RoundedRectangle(cornerRadius: 9))
                }.buttonStyle(.plain)
                Button { respond(false) } label: {
                    Text("Don't allow").font(.system(size: 10.5, weight: .medium)).foregroundStyle(Ink.ink3)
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
            Text(session.title)
                .font(.display(13.5))
                .foregroundStyle(Ink.ink)
                .lineLimit(nil)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 6)
            Text(subline).font(.system(size: 10)).foregroundStyle(Ink.ink3).lineLimit(1).padding(.trailing, 18)
        }
        .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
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
        let preview = compactPreview(session.preview)
        let origin = session.lastClient?.pickupLabel ?? ""
        let tail = [origin, rel].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
        if !preview.isEmpty { return tail.isEmpty ? preview : "\(preview) \u{00B7} \(tail)" }
        return tail
    }

    private func compactPreview(_ raw: String) -> String {
        let clean = raw
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "  ", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count > 42 else { return clean }
        return "\(clean.prefix(39))..."
    }
}

import SwiftUI

// Home = Mission Control. The computer window (the watch card) is the hero at ALL times: when the agent is
// working it shows the live work; when idle it rests, present and ready, with the agent's cursor on your
// Mac. Around it the home is proactive: it offers what to do next and surfaces your recent work to pick up
// again. A compact serif top bar, no greeting and no chat composer (you operate on work). This is the
// merge of the always-on Work Stage and the proactive deck.
struct MissionControlView: View {
    @Environment(AppModel.self) private var app
    @State private var activeThread: ThreadModel?

    // The agent's live work leads; settled work becomes the ledger and the resume targets below.
    private var running: [SessionSummary] { app.sessions.filter { $0.running } }
    private var recent: [SessionSummary] { app.sessions.filter { !$0.running } }

    // Proactive "try next" ideas, so the idle home suggests rather than sits blank. Tapping one starts it.
    private let suggestions = [
        ("airplane", "Plan a weekend trip for two"),
        ("tray.full", "Clear out my Downloads folder"),
        ("envelope", "Draft replies to my unread email"),
        ("magnifyingglass", "Find the cheapest flight this month"),
    ]

    private let grid = [GridItem(.flexible(), spacing: 11), GridItem(.flexible(), spacing: 11)]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                TopBar { openNew() }

                if let first = running.first {
                    header("Running now", live: true)
                    RunningHero(session: first, link: app.link) { openExisting(first) }
                    ForEach(running.dropFirst()) { session in
                        RunningRow(session: session, link: app.link).onTapGesture { openExisting(session) }
                    }
                } else {
                    ReadyHero(macName: app.macName) { openNew() }
                }

                if !app.approvals.isEmpty {
                    header("Needs you")
                    ForEach(app.approvals) { approval in
                        NeedsYouCard(approval: approval) { approved in
                            Task { await app.respond(to: approval, approved: approved) }
                        }
                    }
                }

                // The proactive deck appears when nothing is running: ideas to start, then your recent work
                // (tap any to pick up where you left off).
                if running.isEmpty {
                    header("Try next")
                    VStack(spacing: 9) {
                        ForEach(suggestions, id: \.1) { item in
                            SuggestionCard(symbol: item.0, text: item.1) { openNew(seed: item.1) }
                        }
                    }
                    .padding(.horizontal, 16)
                }

                if !recent.isEmpty {
                    header(running.isEmpty ? "Pick up where you left off" : "Recent")
                    LazyVGrid(columns: grid, spacing: 11) {
                        ForEach(recent.prefix(12)) { session in
                            LedgerPageCard(session: session).onTapGesture { openExisting(session) }
                        }
                    }
                    .padding(.horizontal, 16)
                }
                Color.clear.frame(height: 28)
            }
        }
        .background(Ink.paper)
        .refreshable { await app.refresh() }
        // Keep the home live: refresh running/recent on a gentle cadence while on screen and no thread is
        // open, so the live hero appears and clears on its own.
        .task {
            while !Task.isCancelled {
                if activeThread == nil { await app.refresh() }
                try? await Task.sleep(nanoseconds: 4_000_000_000)
            }
        }
        .fullScreenCover(item: $activeThread, onDismiss: { Task { await app.refresh() } }) { model in
            ThreadView(model: model)
        }
    }

    private func header(_ title: String, live: Bool = false) -> some View {
        HStack(spacing: 8) {
            Kicker(title)
            Spacer()
            if live { LiveTag() }
        }
        .padding(.horizontal, 21).padding(.top, 22).padding(.bottom, 11)
    }

    private func openNew(seed: String = "") {
        activeThread = ThreadModel(
            sessionId: app.newSessionID(),
            title: seed.isEmpty ? "New" : shortTitle(seed),
            link: app.link,
            seedText: seed,
            modelId: "gpt-5.5",
            effort: "low", // the default the daemon also runs; the pill shows GPT-5.5 / Low out of the box
            isNew: true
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
            isNew: false
        )
    }
}

// The top bar: a small serif wordmark, the connection pill, and a "+" to start work. The work below is
// the hero, not the chrome.
struct TopBar: View {
    let onNew: () -> Void
    var body: some View {
        HStack(spacing: 9) {
            Text("Wotann").font(.serif(22)).foregroundStyle(Ink.ink)
            Spacer()
            ConnPill()
            Button { onNew() } label: {
                Image(systemName: "plus")
                    .font(.system(size: 16, weight: .semibold)).foregroundStyle(Ink.onInk)
                    .frame(width: 33, height: 33).background(Ink.ink, in: Circle()).liftSmall()
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 18).padding(.top, 6).padding(.bottom, 12)
    }
}

// The "connected to your Mac" pill: a calm dot the Mac surface does not have, because the phone is a
// remote and the trust point is that the work runs on your own machine. Shows the Mac's real name once
// the link reports it, falling back to "your Mac" until then.
struct ConnPill: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(app.connection == .connected ? Ink.ok : Ink.ink3).frame(width: 6, height: 6)
            Text(app.macName ?? "your Mac").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
        }
        .padding(.leading, 9).padding(.trailing, 11).padding(.vertical, 5)
        .background(Ink.card, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
    }
}

// A live read of a running session, fed by the SAME event stream the thread uses, so the home can show
// the agent actually working - its current action, where it is, the semantic perception, the elapsed
// clock - instead of a static dot. The card's .task owns it; it tears down off screen.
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

// The running hero: ONE cohesive card. The Work Stage window (the same window the thread uses, with the
// per-action animation inside), and an integrated footer with the task title + a Watch button. Tap
// anywhere to open the full thread.
struct RunningHero: View {
    let session: SessionSummary
    let link: HomeLink
    let onWatch: () -> Void
    @State private var live = LiveWork()

    private var liveStep: [TurnStep] {
        [TurnStep(id: "now", symbol: live.symbol, text: live.action, running: true)]
    }

    var body: some View {
        WorkWindow(frame: live.frame, thinking: "", steps: liveStep, running: true, elapsed: live.elapsed) {
            HStack(spacing: 11) {
                Text(session.title).font(.serif(16)).foregroundStyle(Ink.ink).lineLimit(1)
                Spacer(minLength: 6)
                HStack(spacing: 6) {
                    Image(systemName: "eye").font(.system(size: 12, weight: .semibold))
                    Text("Watch").font(.system(size: 11.5, weight: .bold))
                }
                .foregroundStyle(Ink.onInk)
                .padding(.horizontal, 13).padding(.vertical, 9)
                .background(Ink.ink, in: RoundedRectangle(cornerRadius: 11))
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
        }
        .lift()
        .contentShape(Rectangle())
        .onTapGesture { onWatch() }
        .padding(.horizontal, 16).padding(.bottom, 13)
        .task { await live.run(session: session.id, link: link) }
    }
}

// A secondary running task as a compact row (the design's .crow): a clay glyph of its current action, the
// serif title, the live action line, and a warm elapsed timer with a breathing dot.
struct RunningRow: View {
    let session: SessionSummary
    let link: HomeLink
    @State private var live = LiveWork()

    var body: some View {
        HStack(spacing: 12) {
            ClayGlyph(symbol: live.symbol)
            VStack(alignment: .leading, spacing: 2) {
                Text(session.title).font(.serif(14)).foregroundStyle(Ink.ink).lineLimit(1)
                Text(live.action).font(.system(size: 11)).foregroundStyle(Ink.ink3).lineLimit(1)
            }
            Spacer(minLength: 6)
            HStack(spacing: 5) {
                Circle().fill(Ink.warm).frame(width: 5, height: 5)
                Text(clockText(live.elapsed)).font(.system(size: 10.5, weight: .bold)).foregroundStyle(Ink.warm).monospacedDigit()
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 12)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
        .padding(.horizontal, 18).padding(.bottom, 10)
        .task { await live.run(session: session.id, link: link) }
    }
}

// The idle hero: the same Work Stage window as ONE cohesive card - the window at rest (the agent's cursor
// present on your Mac) with an integrated footer inviting a task. The window motif is on the home even
// when nothing runs, so it always reads as "your Mac, ready" rather than an empty launcher.
struct ReadyHero: View {
    let macName: String?
    let onNew: () -> Void

    var body: some View {
        WorkWindow(frame: nil, thinking: "", steps: [], running: false) {
            HStack(spacing: 11) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Hand your Mac something to do").font(.serif(16)).foregroundStyle(Ink.ink)
                    Text("on \(macName ?? "your Mac") \u{00B7} $0 \u{00B7} free").font(.system(size: 11.5)).foregroundStyle(Ink.ink2)
                }
                Spacer(minLength: 6)
                Image(systemName: "plus.circle.fill").font(.system(size: 30)).foregroundStyle(Ink.ink)
            }
            .padding(.horizontal, 14).padding(.vertical, 13)
            .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
        }
        .lift()
        .contentShape(Rectangle())
        .onTapGesture { onNew() }
        .padding(.horizontal, 16).padding(.top, 14)
    }
}

// A proactive "try next" idea, as a tappable card: a clay glyph, the task in serif, an arrow. Tapping it
// starts that task. Gives the idle home something to do rather than a blank invitation.
struct SuggestionCard: View {
    let symbol: String
    let text: String
    let onTap: () -> Void

    var body: some View {
        Button { onTap() } label: {
            HStack(spacing: 12) {
                ClayGlyph(symbol: symbol)
                Text(text).font(.serif(15)).foregroundStyle(Ink.ink).lineLimit(1)
                Spacer(minLength: 6)
                Image(systemName: "arrow.up.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink3)
            }
            .padding(.horizontal, 13).padding(.vertical, 11)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

// A parked consent request (the design's .need). The summary is the plain-language intent; allow or deny
// inline, since this is the egress / irreversible gate and the user should read exactly what will happen.
struct NeedsYouCard: View {
    let approval: ApprovalRequest
    let respond: (Bool) -> Void

    var body: some View {
        HStack(spacing: 12) {
            ClayGlyph(symbol: "checkmark.shield")
            VStack(alignment: .leading, spacing: 3) {
                Text(approval.summary).font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink).lineLimit(2)
                Text("Needs your ok").font(.system(size: 11)).foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 8)
            VStack(spacing: 6) {
                Button { respond(true) } label: {
                    Text("Allow").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.onInk)
                        .padding(.horizontal, 14).padding(.vertical, 7)
                        .background(Ink.ink, in: RoundedRectangle(cornerRadius: 9))
                }.buttonStyle(.plain)
                Button { respond(false) } label: {
                    Text("Deny").font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.ink2)
                }.buttonStyle(.plain)
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.clayLine, lineWidth: 0.5))
        .liftSmall()
        .padding(.horizontal, 18).padding(.bottom, 10)
    }
}

// A finished piece of work as a ledger page (the design's .rcard): a clay wax seal, the serif title, and a
// quiet line of what it amounted to. Tap to reopen its thread (pick up where you left off).
struct LedgerPageCard: View {
    let session: SessionSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                Text(session.title).font(.serif(14)).foregroundStyle(Ink.ink)
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 6)
                Image(systemName: "checkmark.seal.fill").font(.system(size: 14)).foregroundStyle(Ink.clay.opacity(0.85))
                    .rotationEffect(.degrees(-8))
            }
            if !session.preview.isEmpty {
                Text(session.preview).font(.system(size: 11)).foregroundStyle(Ink.ink3).lineLimit(2)
            }
            Spacer(minLength: 0)
            Text(shortRelative(session.lastActivity)).font(.system(size: 10)).foregroundStyle(Ink.ink3)
        }
        .frame(maxWidth: .infinity, minHeight: 110, alignment: .topLeading)
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
    }
}

// The clay-tinted square icon used on cards (the design's .gly).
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

// A short title from a task ("Find a quiet hotel in Alfama..." -> "Find a quiet hotel"), for a thread's
// title before the agent names it.
func shortTitle(_ text: String) -> String {
    let words = text.split(separator: " ")
    let head = words.prefix(5).joined(separator: " ")
    return words.count > 5 ? head + "\u{2026}" : head
}

// A m:ss elapsed clock for the live rows.
func clockText(_ elapsed: TimeInterval) -> String {
    let total = Int(elapsed)
    return String(format: "%d:%02d", total / 60, total % 60)
}

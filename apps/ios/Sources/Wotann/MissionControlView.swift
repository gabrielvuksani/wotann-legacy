import SwiftUI

// Home = Mission Control, built to the LOCKED design (apps/macos/design/IOS-WORKSPACE.html). You land in
// your WORK: a compact editorial top bar (small serif wordmark, the "connected to your Mac" pill, a "+"),
// then your agent's live work as a big Work Stage hero you can watch, the things that need you, and your
// recent work set as ledger pages with wax seals. There is NO greeting, NO ask-card, and NO suggestion
// chips - this is a workspace, not a chatbot; you operate on work. The "+" starts something; a tap on any
// card opens its thread. The earlier home (masthead + greeting + composer + chips) was off-vision; this
// grounds in the locked Mission Control instead.
struct MissionControlView: View {
    @Environment(AppModel.self) private var app
    @State private var activeThread: ThreadModel?

    // The agent's live work leads; settled work becomes the ledger below.
    private var running: [SessionSummary] { app.sessions.filter { $0.running } }
    private var recent: [SessionSummary] { app.sessions.filter { !$0.running } }

    private let grid = [GridItem(.flexible(), spacing: 11), GridItem(.flexible(), spacing: 11)]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                TopBar { openNew() }

                if let first = running.first {
                    header("Running now", live: true)
                    BigLiveHero(session: first, link: app.link) { openExisting(first) }
                    ForEach(running.dropFirst()) { session in
                        RunningRow(session: session, link: app.link).onTapGesture { openExisting(session) }
                    }
                }

                if !app.approvals.isEmpty {
                    header("Needs you")
                    ForEach(app.approvals) { approval in
                        NeedsYouCard(approval: approval) { approved in
                            Task { await app.respond(to: approval, approved: approved) }
                        }
                    }
                }

                if running.isEmpty {
                    ReadyHero(macName: app.macName) { openNew() }
                }

                if !recent.isEmpty {
                    header("Recent")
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
        // Keep the home live: refresh running/recent on a gentle cadence while it is on screen and no
        // thread is open, so the live hero appears and clears on its own.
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

    // An uppercase tracked section label, with a breathing LIVE tag for the running-now header.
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

// The top bar: a small serif wordmark, the connection pill, and a "+" to start work. Set like the head of
// a page, not a hero - the work below is the hero, not the chrome.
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
// clock - instead of a static "running" dot. The card's .task owns it; it tears down off screen.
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
        // Rejoin if the channel closes between steps (the daemon idles it), so the preview stays live for
        // the life of the card; the caller's .task cancels this loop when the card disappears.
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
        case "stage":
            if let f = StageFrame(json: data) {
                self.frame = f
                place = f.host
                if !f.intent.isEmpty { action = f.intent }
            }
        case "event":
            let kind = data["kind"] as? String ?? ""
            let payload = data["data"] as? [String: Any] ?? [:]
            if kind == "tool_call", let name = payload["name"] as? String {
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

// The big live hero: the agent working, on your home, as a mini Work Stage. A window chrome (where it is +
// "on your Mac"), the semantic re-render of what it perceives (or a live action line with the breathing
// cursor), and a foot with the task title, the current action, and a Watch button. This is the soul of the
// product made the centerpiece of the home: you watch it work from your pocket. Tap anywhere to open it.
struct BigLiveHero: View {
    let session: SessionSummary
    let link: HomeLink
    let onWatch: () -> Void
    @State private var live = LiveWork()

    private var isWeb: Bool {
        guard let f = live.frame else { return false }
        return f.url.hasPrefix("http") || f.verb.hasPrefix("browse")
    }

    var body: some View {
        VStack(spacing: 0) {
            chrome
            canvas
            foot
        }
        .background(Color.white, in: RoundedRectangle(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
        .contentShape(Rectangle())
        .onTapGesture { onWatch() }
        .padding(.horizontal, 16).padding(.bottom, 13)
        .task { await live.run(session: session.id, link: link) }
    }

    private var chrome: some View {
        HStack(spacing: 8) {
            Image(systemName: live.frame == nil ? "desktopcomputer" : (isWeb ? "globe" : "macwindow"))
                .font(.system(size: 11)).foregroundStyle(Ink.ink3)
            Text(live.place ?? "your Mac").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink).lineLimit(1)
            Spacer()
            HStack(spacing: 5) {
                Circle().fill(Ink.clay).frame(width: 5, height: 5)
                Text("on your Mac").font(.system(size: 10, weight: .bold)).foregroundStyle(Ink.clay)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    @ViewBuilder private var canvas: some View {
        VStack(spacing: 8) {
            if let f = live.frame, !f.elements.isEmpty {
                ForEach(f.elements.prefix(4)) { ElementRow(element: $0) }
            } else {
                HStack(spacing: 10) {
                    Image(systemName: live.symbol).font(.system(size: 14)).foregroundStyle(Ink.clay).frame(width: 20)
                    Text(live.action).font(.system(size: 13.5)).foregroundStyle(Ink.ink).lineLimit(2)
                    Spacer(minLength: 6)
                    InkTrailCursor().scaleEffect(0.7)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 116, alignment: .topLeading)
        .padding(13)
        .background(
            RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.66, y: 0.62), startRadius: 4, endRadius: 150)
                .background(Color.white)
        )
    }

    private var foot: some View {
        HStack(spacing: 11) {
            VStack(alignment: .leading, spacing: 3) {
                Text(session.title).font(.serif(16)).foregroundStyle(Ink.ink).lineLimit(1)
                Text(live.action).font(.system(size: 11.5)).foregroundStyle(Ink.ink2).lineLimit(1)
            }
            Spacer(minLength: 6)
            HStack(spacing: 6) {
                Image(systemName: "eye").font(.system(size: 12, weight: .semibold))
                Text("Watch").font(.system(size: 11.5, weight: .bold))
            }
            .foregroundStyle(Ink.onInk)
            .padding(.horizontal, 13).padding(.vertical, 9)
            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 11)).liftSmall()
        }
        .padding(.horizontal, 14).padding(.vertical, 13)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .top)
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

// The warm landing when nothing is running: an editorial invitation in the big-card shape, with the
// "on your Mac, free" trust line and a clear way in. Not a chat composer - a tap hands the agent a task.
struct ReadyHero: View {
    let macName: String?
    let onNew: () -> Void

    var body: some View {
        Button { onNew() } label: {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 7) {
                    Circle().fill(Ink.ok).frame(width: 6, height: 6)
                    Text("on \(macName ?? "your Mac") \u{00B7} $0 \u{00B7} free").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink2)
                }
                Text("Hand your Mac something to do.")
                    .font(.serif(23)).foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 9) {
                    Text("Start a task, then watch it work").font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink2)
                    Spacer()
                    Image(systemName: "plus.circle.fill").font(.system(size: 28)).foregroundStyle(Ink.ink)
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.clayLine, lineWidth: 0.5))
            .lift()
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 16).padding(.top, 16)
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
// quiet line of what it amounted to. Tap to reopen its thread.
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

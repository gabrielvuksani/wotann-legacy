import SwiftUI

// Home: an editorial command surface, not a chatbot list. A serif masthead, one prominent way to hand off
// a task, the things that need you, and your recent work set as a grid of ledger pages. Everything opens
// the one thread view (new or resumed). Gabriel unlocked the iOS UX, so this is a deliberate redesign:
// structurally different from a plain title + button + row list, presence-forward, in the locked language.
struct MissionControlView: View {
    @Environment(AppModel.self) private var app
    @State private var activeThread: ThreadModel?

    private let suggestions = [
        "Plan a weekend trip for two",
        "Draft a polite email declining a meeting",
        "Find the cheapest flight this month",
        "Summarize a web page for me",
    ]

    private let grid = [GridItem(.flexible(), spacing: 11), GridItem(.flexible(), spacing: 11)]

    // Sessions the agent is working on right now vs settled ones, so the home leads with live work and
    // proves closing a conversation never stopped it.
    private var running: [SessionSummary] { app.sessions.filter { $0.running } }
    private var recent: [SessionSummary] { app.sessions.filter { !$0.running } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                masthead

                if !running.isEmpty {
                    Kicker("Working now").padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 11)
                    ForEach(running) { session in
                        WorkingNowCard(session: session).onTapGesture { openExisting(session) }
                    }
                }

                askCard
                suggestionStrip

                if !app.approvals.isEmpty {
                    Kicker("Needs you").padding(.horizontal, 20).padding(.top, 24).padding(.bottom, 11)
                    ForEach(app.approvals) { approval in
                        NeedsYouCard(approval: approval) { approved in
                            Task { await app.respond(to: approval, approved: approved) }
                        }
                    }
                }

                if !recent.isEmpty {
                    Kicker("Recent").padding(.horizontal, 20).padding(.top, 26).padding(.bottom, 12)
                    LazyVGrid(columns: grid, spacing: 11) {
                        ForEach(recent.prefix(12)) { session in
                            LedgerPageCard(session: session).onTapGesture { openExisting(session) }
                        }
                    }
                    .padding(.horizontal, 18)
                }
                Color.clear.frame(height: 24)
            }
        }
        .background(Ink.paper)
        .refreshable { await app.refresh() }
        // Keep the home live (mission control): refresh the running/recent state on a gentle cadence while
        // it is on screen and no thread is open, so "Working now" appears and clears on its own.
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

    // The masthead: a large serif wordmark over a hairline rule, with the connection pill and a "+", set
    // like the head of a printed page. The editorial anchor the rest of the home hangs from.
    private var masthead: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("Wotann").font(.serif(34, .bold)).foregroundStyle(Ink.ink)
                Spacer()
                ConnPill()
                Button { openNew() } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 16, weight: .semibold)).foregroundStyle(Ink.onInk)
                        .frame(width: 32, height: 32).background(Ink.ink, in: Circle()).liftSmall()
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 20).padding(.top, 10)
            Rectangle().fill(Ink.hair2).frame(height: 0.5).padding(.horizontal, 20).padding(.top, 11)
            Text(greeting()).font(.system(size: 13, weight: .medium)).foregroundStyle(Ink.ink3)
                .padding(.horizontal, 20).padding(.top, 9)
        }
    }

    // The one prominent way in: a hero card that reads like an invitation, lifted off the paper with the
    // clay edge, so handing off a task is unmistakably the main action.
    private var askCard: some View {
        Button { openNew() } label: {
            VStack(alignment: .leading, spacing: 16) {
                Text("What should I take off your plate?")
                    .font(.serif(22)).foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 9) {
                    Image(systemName: "sparkles").font(.system(size: 14)).foregroundStyle(Ink.clay)
                    Text("Hand your Mac a task").font(.system(size: 14, weight: .medium)).foregroundStyle(Ink.ink2)
                    Spacer()
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 27)).foregroundStyle(Ink.ink)
                }
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(Ink.clayLine, lineWidth: 0.5))
            .lift()
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 18).padding(.top, 18)
    }

    private var suggestionStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 9) {
                ForEach(suggestions, id: \.self) { suggestion in
                    Button { openNew(seed: suggestion) } label: {
                        Text(suggestion)
                            .font(.system(size: 12.5, weight: .medium)).foregroundStyle(Ink.ink)
                            .lineLimit(1)
                            .padding(.horizontal, 14).padding(.vertical, 10)
                            .background(Ink.card, in: Capsule())
                            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                    }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 18)
        }
        .padding(.top, 13)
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

// A parked consent request. The summary is the plain-language intent; allow or deny inline, since this is
// the egress / irreversible gate and the user should read exactly what will happen.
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

// The live "working now" hero: a session the agent is operating right now. It pulses, and taps into the
// thread to watch. Its presence on the home is the proof that closing a conversation never stops the
// agent: the work runs on your Mac and stays here until it finishes.
struct WorkingNowCard: View {
    let session: SessionSummary
    @State private var pulse = false

    var body: some View {
        HStack(spacing: 13) {
            ZStack {
                Circle().fill(Ink.clayTint).frame(width: 42, height: 42)
                Circle().fill(Ink.clay).frame(width: 12, height: 12)
                    .opacity(pulse ? 0.35 : 1).scaleEffect(pulse ? 0.8 : 1)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text("WORKING NOW").font(.system(size: 10, weight: .heavy)).tracking(0.9).foregroundStyle(Ink.clay)
                Text(session.title).font(.serif(16)).foregroundStyle(Ink.ink).lineLimit(1)
                Text("Tap to watch \u{00B7} on your Mac").font(.system(size: 11.5)).foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 6)
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink3)
        }
        .padding(15)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.clayLine, lineWidth: 0.5))
        .lift()
        .contentShape(Rectangle())
        .padding(.horizontal, 18).padding(.bottom, 10)
        .onAppear { withAnimation(.easeInOut(duration: 1.2).repeatForever(autoreverses: true)) { pulse = true } }
    }
}

// A finished piece of work as a small ledger page in the recent grid: a seal and time across the top, the
// serif title, and a preview line. Tap to reopen its thread.
struct LedgerPageCard: View {
    let session: SessionSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "checkmark.seal").font(.system(size: 13)).foregroundStyle(Ink.clay.opacity(0.8))
                Spacer()
                Text(shortRelative(session.lastActivity)).font(.system(size: 10)).foregroundStyle(Ink.ink3)
            }
            Text(session.title).font(.serif(15)).foregroundStyle(Ink.ink)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
            if !session.preview.isEmpty {
                Text(session.preview).font(.system(size: 11.5)).foregroundStyle(Ink.ink3).lineLimit(2)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, minHeight: 104, alignment: .topLeading)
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

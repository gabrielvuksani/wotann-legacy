import SwiftUI

// Mission Control: where you land in your work. No chat composer - you operate on work. The "+" hands
// your Mac a task and opens the Work Stage to watch it; parked consent shows as needs-you; finished work
// is a recent result that opens its Ledger. Built to the locked design (apps/macos/design/IOS-WORKSPACE).
struct MissionControlView: View {
    @Environment(AppModel.self) private var app
    @State private var dispatching = false
    @State private var pendingText: String?
    @State private var prefill = ""
    @State private var activeStage: StageModel?
    @State private var ledgerSession: SessionSummary?

    // Proactive starters that pre-fill the hand-off (tweak before you send), so the home invites work
    // rather than waiting for it.
    private let suggestions = [
        "Plan a weekend trip for two",
        "Draft a polite email declining a meeting",
        "Find the cheapest flight this month",
        "Summarize a web page for me",
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                hero

                if !app.approvals.isEmpty {
                    Kicker("Needs you").padding(.horizontal, 21).padding(.top, 18).padding(.bottom, 11)
                    ForEach(app.approvals) { approval in
                        NeedsYouCard(approval: approval) { approved in
                            Task { await app.respond(to: approval, approved: approved) }
                        }
                    }
                }

                Kicker("Try something").padding(.horizontal, 21).padding(.top, 22).padding(.bottom, 11)
                suggestionStrip

                if !app.sessions.isEmpty {
                    Kicker("Recent").padding(.horizontal, 21).padding(.top, 24).padding(.bottom, 11)
                    ForEach(app.sessions.prefix(14)) { session in
                        ResultCard(session: session).onTapGesture { ledgerSession = session }
                    }
                }
                Color.clear.frame(height: 16)
            }
        }
        .background(Ink.paper)
        .refreshable { await app.refresh() }
        .sheet(isPresented: $dispatching, onDismiss: { prefill = ""; openPendingStage() }) {
            DispatchSheet(initialText: prefill) { text in pendingText = text; dispatching = false }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .fullScreenCover(item: $activeStage) { model in
            NavigationStack { StageView(model: model) }
                .onDisappear { Task { await app.refresh() } }
        }
        .fullScreenCover(item: $ledgerSession) { session in
            LedgerView(session: session)
        }
    }

    // After the dispatch sheet fully dismisses, open the Stage for the new task (avoids a sheet-to-cover
    // presentation clash by waiting for onDismiss).
    private func openPendingStage() {
        guard let text = pendingText else { return }
        pendingText = nil
        activeStage = StageModel(
            sessionId: app.newSessionID(),
            title: shortTitle(text),
            link: app.link,
            initialText: text
        )
    }

    private var header: some View {
        HStack(spacing: 9) {
            Text("Wotann").font(.serif(21))
            Spacer()
            ConnPill()
            Button { dispatching = true } label: {
                Image(systemName: "plus")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Ink.onInk)
                    .frame(width: 34, height: 34)
                    .background(Ink.ink, in: Circle())
                    .liftSmall()
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 18)
        .padding(.top, 12)
        .padding(.bottom, 6)
    }

    // The greeting hero: an editorial welcome and the inviting way to hand off a task, so the home leads
    // with an invitation to work rather than a bare list.
    private var hero: some View {
        VStack(alignment: .leading, spacing: 13) {
            VStack(alignment: .leading, spacing: 3) {
                Text(greeting()).font(.serif(28)).foregroundStyle(Ink.ink)
                Text("What should I take off your plate?").font(.system(size: 14.5)).foregroundStyle(Ink.ink2)
            }
            Button { dispatching = true } label: {
                HStack(spacing: 11) {
                    Image(systemName: "sparkles").font(.system(size: 16)).foregroundStyle(Ink.clay)
                    Text("Hand your Mac a task").font(.system(size: 15, weight: .medium)).foregroundStyle(Ink.ink2)
                    Spacer()
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 23)).foregroundStyle(Ink.ink)
                }
                .padding(.horizontal, 15).padding(.vertical, 13)
                .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.clayLine, lineWidth: 0.5))
                .liftSmall()
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 18).padding(.top, 4)
    }

    // Proactive starters: tap to open the hand-off pre-filled, so there is always an easy way in.
    private var suggestionStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 9) {
                ForEach(suggestions, id: \.self) { suggestion in
                    Button { prefill = suggestion; dispatching = true } label: {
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
    }
}

// The "connected to your Mac" pill: a calm green dot the Mac surface does not have, because the phone
// is a remote and the trust point is that the work runs on your own machine.
struct ConnPill: View {
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(Ink.ok).frame(width: 6, height: 6)
            Text("your Mac").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2)
        }
        .padding(.leading, 9).padding(.trailing, 11).padding(.vertical, 5)
        .background(Ink.card, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
    }
}

// A parked consent request. The summary is the plain-language intent; allow or deny inline, since this
// is the egress / irreversible gate and the user should read exactly what will happen.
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
        .padding(.horizontal, 18)
        .padding(.bottom, 10)
    }
}

// A finished piece of work, set as a little ledger page with a wax seal. Tap to open its Ledger.
struct ResultCard: View {
    let session: SessionSummary

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 6) {
                Text(session.title).font(.serif(14)).foregroundStyle(Ink.ink).lineLimit(2)
                Text(metaLine).font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 8)
            Image(systemName: "checkmark.seal").font(.system(size: 15)).foregroundStyle(Ink.clay.opacity(0.8))
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
        .padding(.horizontal, 18)
        .padding(.bottom, 10)
    }

    private var metaLine: String {
        let when = shortRelative(session.lastActivity)
        let count = "\(session.messageCount) message\(session.messageCount == 1 ? "" : "s")"
        return when.isEmpty ? count : "\(count) \u{00B7} \(when)"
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

// The "+" entry: a single plain-language task, handed off (not a chat). On send it closes and the Stage
// opens to watch the work. This is how you start work in a workspace that has no composer.
struct DispatchSheet: View {
    var initialText: String = ""
    let onSend: (String) -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("What should I do?").font(.serif(20)).foregroundStyle(Ink.ink)
                .padding(.top, 24).padding(.horizontal, 20)

            TextField("e.g. Find a quiet hotel in Alfama for June", text: $text, axis: .vertical)
                .font(.system(size: 16))
                .foregroundStyle(Ink.ink)
                .lineLimit(2...5)
                .focused($focused)
                .padding(14)
                .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
                .padding(.horizontal, 16)
                .padding(.top, 16)

            Spacer(minLength: 0)

            HStack {
                Spacer()
                Button {
                    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { onSend(trimmed) }
                } label: {
                    HStack(spacing: 7) {
                        Text("Hand it off")
                        Image(systemName: "arrow.up").font(.system(size: 13, weight: .semibold))
                    }
                }
                .buttonStyle(InkButton())
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(16)
        }
        .background(Ink.paper.ignoresSafeArea())
        .onAppear {
            if text.isEmpty { text = initialText } // a tapped suggestion pre-fills the hand-off
            // Focus after the sheet finishes presenting; focusing during the transition is unreliable and
            // was part of the "bugs out when I tap the box" feel.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { focused = true }
        }
    }
}

// A short title from a task ("Find a quiet hotel in Alfama..." -> "Find a quiet hotel"), for the Stage
// header and the result card before the agent names it.
func shortTitle(_ text: String) -> String {
    let words = text.split(separator: " ")
    let head = words.prefix(5).joined(separator: " ")
    return words.count > 5 ? head + "\u{2026}" : head
}

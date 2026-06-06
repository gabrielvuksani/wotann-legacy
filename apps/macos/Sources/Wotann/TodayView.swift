import SwiftUI

// The home you open to. A blend (Gabriel's call): a pending approval is the prominent first thing when
// one is parked; then a warm, centered hero - the greeting, the composer, and a few ways in; then the
// quieter dashboard of what happened while you were away and the conversations you can pick back up.
// All from the daemon's real data (no invented cards), all flat (warmth from contrast and the clay
// accent, not shadows).
struct TodayView: View {
    @Bindable var app: AppModel
    @State private var draft = ""

    private var recent: [SessionSummary] { Array(app.sessions.prefix(3)) }
    private var awayActivity: [ActivityEntry] { Array(app.activity.filter { $0.consequential }.prefix(4)) }

    var body: some View {
        ScrollView {
            VStack(spacing: 26) {
                // Needs you, up top: when an approval is parked for you, it is the first thing you see.
                if !app.pendingApprovals.isEmpty {
                    VStack(spacing: 10) {
                        ForEach(app.pendingApprovals) { request in
                            NeedsYouCard(request: request) { approved in app.respondToApproval(request, approved: approved) }
                        }
                    }
                }
                if let auth = app.auth, !auth.ready {
                    SignInBanner(detail: auth.detail)
                }
                // Offer to set up computer control (the Accessibility grant) when it is not yet allowed,
                // so the user is asked here instead of hunting through System Settings. Hides once granted.
                if app.computerControlReady == false {
                    ComputerControlBanner(requesting: app.requestingComputerControl) { app.requestComputerControl() }
                }

                hero

                if !awayActivity.isEmpty {
                    section("While you were away") {
                        VStack(spacing: 0) {
                            ForEach(Array(awayActivity.enumerated()), id: \.element.id) { index, entry in
                                ActivityRow(entry: entry, showDivider: index < awayActivity.count - 1) {
                                    app.openSession(id: entry.sessionId)
                                }
                            }
                        }
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
                        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
                    }
                }
                if !recent.isEmpty {
                    section("Pick up where you left off") {
                        HStack(spacing: 12) {
                            ForEach(recent) { summary in
                                ResumeCard(summary: summary) { app.openSession(summary) }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 40)
            .padding(.top, 34)
            .padding(.bottom, 44)
            .frame(maxWidth: 720, alignment: .center)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .task {
            // Keep Today fresh while it is open: recent chats, and anything that parks needing you.
            app.refreshToday()
            app.checkComputerControl() // surface the computer-control offer when it is not yet allowed
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                app.refreshToday()
            }
        }
    }

    // The warm, centered hero: a time-aware greeting, the composer (with its access / project / model
    // pills), and a few for-everyone starters that drop into the composer so you can tweak before you go.
    private var hero: some View {
        VStack(spacing: 18) {
            VStack(spacing: 6) {
                Text(greeting)
                    .font(.system(size: 33, weight: .bold))
                    .tracking(-0.5)
                    .foregroundStyle(Theme.ink)
                Text("What can I take off your plate?")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.ink2)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)

            Composer(
                text: $draft,
                placeholder: "Ask Wotann to do something",
                onSend: ask,
                accessLevel: app.draftAccess,
                onAccessChange: { app.draftAccess = $0 },
                models: app.models,
                selectedModel: app.draftModel,
                selectedEffort: app.draftEffort,
                defaultModelId: app.defaultModelId,
                onModelChange: { app.draftModel = $0; app.draftEffort = $1 },
                projects: app.projects,
                selectedProjectId: app.draftProject,
                onProjectChange: { app.draftProject = $0 },
                onNewProject: { app.projectSheet = .new }
            )

            StarterSuggestions { starter in draft = starter }
        }
    }

    private func ask() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        app.startConversation(text)
        draft = ""
    }

    private var greeting: String { timeOfDayGreeting() }

    private func section<Content: View>(
        _ title: String,
        @ViewBuilder _ content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(title)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// An honest, quiet prompt when the daemon is running but not signed in: the agent can't run a turn
// until you sign in. The guided sign-in flow itself is the onboarding wizard (#65); until it lands
// this at least tells you why nothing happens, instead of a cryptic first-turn failure.
private struct SignInBanner: View {
    let detail: String

    var body: some View {
        HStack(spacing: 13) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(Theme.accentSoft)
                Image(systemName: "person.crop.circle.badge.exclamationmark")
                    .font(.system(size: 16)).foregroundStyle(Theme.accent)
            }
            .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text("Not signed in")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(Theme.ink2)
            }
            Spacer(minLength: 12)
        }
        .padding(16)
        .background(Theme.accentSoft.opacity(0.6), in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1))
    }
}

// Offers to set up computer control (the Accessibility grant) when it is not yet allowed, so the user is
// asked here with one tap instead of finding the setting themselves. Tapping Allow shows the macOS grant
// dialog; the banner clears itself once the grant lands.
private struct ComputerControlBanner: View {
    let requesting: Bool
    let onAllow: () -> Void

    var body: some View {
        HStack(spacing: 13) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(Theme.accentSoft)
                Image(systemName: "macwindow.and.cursorarrow")
                    .font(.system(size: 16)).foregroundStyle(Theme.accent)
            }
            .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text("Let Wotann work on your Mac")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                Text("Allow it to see and control your screen, so it can do things in your apps for you.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            if requesting {
                ProgressView().controlSize(.small)
            } else {
                Button("Allow", action: onAllow).buttonStyle(InkButtonStyle())
            }
        }
        .padding(16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct NeedsYouCard: View {
    let request: ApprovalRequest
    let onDecide: (Bool) -> Void
    @State private var hover = false

    var body: some View {
        HStack(spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(Theme.accentSoft)
                Image(systemName: "shield.lefthalf.filled")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.accent)
            }
            .frame(width: 36, height: 36)

            VStack(alignment: .leading, spacing: 2) {
                Text("Waiting for your ok")
                    .font(.system(size: 10.5, weight: .semibold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.accent)
                Text(request.summary)
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
            }

            Spacer(minLength: 12)

            HStack(spacing: 8) {
                Button("Not now") { onDecide(false) }.buttonStyle(OutlineButtonStyle())
                Button("Approve") { onDecide(true) }.buttonStyle(InkButtonStyle())
            }
        }
        .padding(18)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.card)
                .strokeBorder(Theme.accent.opacity(hover ? 0.6 : 0.45), lineWidth: 1)
        )
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}

// A conversation you can step back into. Warm and flat: a soft paper surface, a clay project mark, and
// a border that warms to the accent on hover (no shadow - the paper design separates with contrast).
private struct ResumeCard: View {
    let summary: SessionSummary
    let onOpen: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "bubble.left.and.text.bubble.right")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Theme.accent)
                    Spacer(minLength: 0)
                }
                Text(summary.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                Text(summary.preview.isEmpty ? "No reply yet" : summary.preview)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, minHeight: 84, alignment: .topLeading)
            .padding(16)
            .background(hover ? Theme.accentSoft.opacity(0.45) : Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(
                RoundedRectangle(cornerRadius: Theme.Radius.card)
                    .strokeBorder(hover ? Theme.accent.opacity(0.4) : Theme.hair, lineWidth: 0.5)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}

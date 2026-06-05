import SwiftUI

// The home you open to. A time-aware greeting, a prominent ask, and the conversations you can
// pick back up, drawn from the daemon's real sessions (no mock data). The richer signals this
// once mocked, a live "needs you" approval and a cross-session activity feed, return when their
// own RPCs exist; until then the home stays honest rather than show invented cards.
struct TodayView: View {
    @Bindable var app: AppModel
    @State private var draft = ""

    private var recent: [SessionSummary] { Array(app.sessions.prefix(3)) }
    private var awayActivity: [ActivityEntry] { Array(app.activity.filter { $0.consequential }.prefix(4)) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                header
                if let auth = app.auth, !auth.ready {
                    SignInBanner(detail: auth.detail)
                }
                if !app.pendingApprovals.isEmpty {
                    section("Needs you") {
                        VStack(spacing: 10) {
                            ForEach(app.pendingApprovals) { request in
                                NeedsYouCard(request: request) { approved in app.respondToApproval(request, approved: approved) }
                            }
                        }
                    }
                }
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
                    onProjectChange: { app.draftProject = $0 }
                )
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
                        .cardElevation()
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
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 800, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .task {
            // Keep Today fresh while it is open: recent chats, and anything that parks needing you.
            app.refreshToday()
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 4_000_000_000)
                app.refreshToday()
            }
        }
    }

    private func ask() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        app.startConversation(text)
        draft = ""
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(greeting)
                .font(.system(size: 29, weight: .bold))
                .tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("What can I take off your plate?")
                .font(.system(size: 16))
                .foregroundStyle(Theme.ink2)
        }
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
                .strokeBorder(Theme.accent.opacity(0.45), lineWidth: 1)
        )
        .shadow(color: .black.opacity(hover ? 0.10 : 0.06), radius: hover ? 18 : 13, y: hover ? 8 : 6)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}

private struct ResumeCard: View {
    let summary: SessionSummary
    let onOpen: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 4) {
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
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .topLeading)
            .padding(15)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
            .cardElevation(raised: hover)
            .offset(y: hover ? -1.5 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}

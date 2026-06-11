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
    private var handoffCandidate: SessionSummary? {
        recent.first { summary in
            guard let origin = summary.lastClient else { return false }
            return !origin.isFrom(surface: "macos")
        }
    }
    private var awayActivity: [ActivityEntry] { Array(app.activity.filter { $0.consequential }.prefix(4)) }

    var body: some View {
        ScrollView {
            VStack(spacing: 26) {
                // Needs you, up top: approvals and questions are the first thing you see.
                if !app.pendingApprovals.isEmpty || !app.pendingQuestions.isEmpty {
                    VStack(spacing: 10) {
                        ForEach(app.pendingApprovals) { request in
                            NeedsYouCard(request: request) { approved in app.respondToApproval(request, approved: approved) }
                        }
                        ForEach(app.pendingQuestions) { question in
                            QuestionNeedsCard(
                                question: question,
                                onOpen: { app.openQuestion(question) },
                                onAnswer: { answer in app.respondToQuestion(question, answer: answer) }
                            )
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
                if app.screenRecordingReady == false {
                    ScreenRecordingBanner(requesting: app.requestingScreenRecording) { app.requestScreenRecording() }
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
                    if let handoffCandidate {
                        CrossDeviceResumeCard(summary: handoffCandidate) { app.openSession(handoffCandidate) }
                    }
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
            app.checkMacPermissions() // surface computer-control/screen-vision offers when not yet allowed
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
                modelGroups: app.modelGroups,
                selectedModel: app.draftModel,
                selectedEffort: app.draftEffort,
                selectedProvider: app.draftProvider,
                defaultModelId: app.defaultModelId,
                onModelChange: { app.draftModel = $0; app.draftEffort = $1; app.draftProvider = $2 },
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

private struct ScreenRecordingBanner: View {
    let requesting: Bool
    let onAllow: () -> Void

    var body: some View {
        HStack(spacing: 13) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(Theme.accentSoft)
                Image(systemName: "rectangle.dashed")
                    .font(.system(size: 16)).foregroundStyle(Theme.accent)
            }
            .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text("Let Wotann see pixels")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                Text("Allow Screen Recording so visual fallback can understand screens that Accessibility cannot read.")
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
                Text("Wotann needs your OK")
                    .font(.system(size: 10.5, weight: .semibold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.accent)
                Text(request.summary)
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
                if let reason = request.humanLoopReason {
                    Text("Extra check: \(humanLoopReasonLabel(reason))")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                }
                if let detail = request.detail {
                    Text(detail)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Theme.ink2)
                        .textSelection(.enabled)
                        .lineLimit(3)
                        .padding(.top, 3)
                }
                if request.name == "run_command" {
                    Text("A command can read or change files and reach the internet. Approve only what you understand.")
                        .font(.system(size: 10.5))
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 3)
                }
            }

            Spacer(minLength: 12)

            HStack(spacing: 8) {
                Button("Don't allow") { onDecide(false) }.buttonStyle(OutlineButtonStyle())
                Button("Allow") { onDecide(true) }.buttonStyle(InkButtonStyle())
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

private struct QuestionNeedsCard: View {
    let question: PendingQuestion
    let onOpen: () -> Void
    let onAnswer: (String) -> Void
    @State private var answer = ""
    @State private var hover = false

    private var canSend: Bool { !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(Theme.accentSoft)
                Image(systemName: "questionmark.bubble.fill")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.accent)
            }
            .frame(width: 36, height: 36)

            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Waiting for your answer")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.4)
                        .foregroundStyle(Theme.accent)
                    Text(question.question)
                        .font(.headline)
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if !question.options.isEmpty {
                    VStack(alignment: .leading, spacing: 7) {
                        ForEach(question.options, id: \.self) { option in
                            Button { onAnswer(option) } label: {
                                Text(option)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(Theme.ink)
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 8)
                                    .background(Theme.paper, in: RoundedRectangle(cornerRadius: 8))
                                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair, lineWidth: 0.5))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                } else {
                    HStack(spacing: 8) {
                        TextField("Type your answer", text: $answer)
                            .textFieldStyle(.plain)
                            .font(.subheadline)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 8)
                            .background(Theme.paper, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair, lineWidth: 0.5))
                            .onSubmit { submit() }
                        Button("Send") { submit() }
                            .buttonStyle(InkButtonStyle())
                            .disabled(!canSend)
                    }
                }
            }

            Spacer(minLength: 12)

            Button("Open") { onOpen() }.buttonStyle(InkButtonStyle())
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

    private func submit() {
        let trimmed = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onAnswer(trimmed)
        answer = ""
    }
}

private struct CrossDeviceResumeCard: View {
    let summary: SessionSummary
    let onOpen: () -> Void
    @State private var hover = false

    private var origin: String { summary.lastClient?.pickupLabel ?? "From another device" }
    private var preview: String {
        let clean = summary.preview
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "  ", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? "Open the full conversation where it left off." : clean
    }

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11).fill(Theme.accentSoft)
                    Image(systemName: "arrow.left.arrow.right")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                }
                .frame(width: 42, height: 42)

                VStack(alignment: .leading, spacing: 3) {
                    Text("CONTINUE \(origin.replacingOccurrences(of: "From ", with: "FROM ").uppercased())")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.55)
                        .foregroundStyle(Theme.accent)
                        .lineLimit(1)
                    Text(summary.title)
                        .font(.headline)
                        .foregroundStyle(Theme.ink)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(preview)
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink3)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Spacer(minLength: 12)

                Text("Open")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(Theme.onInk)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(Theme.ink, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
            }
            .padding(16)
            .background(hover ? Theme.accentSoft.opacity(0.45) : Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(
                RoundedRectangle(cornerRadius: Theme.Radius.card)
                    .strokeBorder(hover ? Theme.accent.opacity(0.45) : Theme.hair2, lineWidth: 0.7)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
        .accessibilityLabel("Continue \(summary.title) \(origin.lowercased())")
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
                if let origin = summary.lastClient?.pickupLabel {
                    Text(origin.uppercased())
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .lineLimit(1)
                }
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

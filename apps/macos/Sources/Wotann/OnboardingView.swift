import SwiftUI

// First run, with no terminal: the user signs in with the AI plan they already have. RootView shows
// this whenever the daemon is up but not signed in. When sign-in completes, auth.ready flips true and
// the gate reveals the app. Warm and restrained, the same paper-and-ink language as the rest: the
// mark, a short welcome, and one clear action that adapts to where the sign-in is.
struct OnboardingView: View {
    let app: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var bridge = BridgeHost.shared

    var body: some View {
        ZStack {
            Theme.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                Spacer()
                VStack(spacing: 20) {
                    mark
                    VStack(spacing: 9) {
                        Text(app.auth?.ready == true ? "Set up your Mac" : "Welcome to Wotann")
                            .font(.system(size: 30, weight: .bold))
                            .tracking(-0.4)
                            .foregroundStyle(Theme.ink)
                        Text(app.auth?.ready == true
                             ? "Allow Wotann to control apps, see pixels, take dictation, send notifications, and prepare app actions and triggers up front."
                             : "Your AI that lives on your Mac and gets things done. Sign in with the plan you already have.")
                            .font(.system(size: 15))
                            .foregroundStyle(Theme.ink2)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: 430)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    action
                        .padding(.top, 4)
                }
                .frame(maxWidth: 480)
                Spacer()
                Spacer()
            }
            .padding(40)
        }
        .task {
            refreshPermissionsIfReady()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                refreshPermissionsIfReady()
            }
        }
    }

    private func refreshPermissionsIfReady() {
        if app.auth?.ready == true { app.checkMacPermissions() }
    }

    private var mark: some View {
        BrandMark(size: 66)
    }

    // The action adapts to the sign-in state: install the helper if it's missing, show progress while
    // the browser is open, otherwise the sign-in button (with any error beneath it).
    @ViewBuilder private var action: some View {
        if app.auth?.ready == true {
            permissionsStep
        } else if app.needsCli {
            installHelper
        } else if app.signingIn {
            progress
        } else {
            signInButton
        }
    }

    private var permissionsStep: some View {
        VStack(spacing: 14) {
            VStack(spacing: 8) {
                PermissionLine(
                    title: "Computer control",
                    note: "Accessibility",
                    ready: app.computerControlReady == true,
                    requesting: app.requestingComputerControl
                )
                PermissionLine(
                    title: "Screen vision",
                    note: "Screen Recording",
                    ready: app.screenRecordingReady == true,
                    requesting: app.requestingScreenRecording
                )
                PermissionLine(
                    title: "App actions & triggers",
                    note: app.appAutomationPermissionNote,
                    ready: app.appAutomationReady == true,
                    requesting: app.requestingAppAutomation
                )
                PermissionLine(
                    title: "Notifications",
                    note: "Alerts when work is ready",
                    ready: app.notificationsReady == true,
                    requesting: app.requestingNotifications
                )
                PermissionLine(
                    title: "Voice input",
                    note: "Microphone and dictation",
                    ready: app.voiceInputReady == true,
                    requesting: app.requestingVoiceInput
                )
                PermissionLine(
                    title: "Phone link",
                    note: phoneLinkNote,
                    ready: bridge.nodeID != nil,
                    requesting: phoneLinkWaiting
                )
            }
            .frame(maxWidth: 390)

            if app.requestingMacPermissions {
                progressPermissions
                Button("Set up later") { app.finishPermissionsOnboarding() }
                    .buttonStyle(.plain)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.ink3)
            } else {
                if phoneLinkWaiting { progressPermissions }
                if setupReady {
                    Button(action: { app.finishPermissionsOnboarding() }) {
                        Text("Enter Wotann")
                    }
                    .buttonStyle(InkButtonStyle())
                    Text("You can still repair permissions later in Settings if macOS changes them.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.ink3)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 360)
                } else {
                    Button(action: { app.requestAllMacPermissionsFromOnboarding() }) {
                        Text("Allow Mac permissions")
                    }
                    .buttonStyle(InkButtonStyle())
                    Text("This is the one-time setup for app control, screen vision, notifications, voice, and Apple app triggers.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.ink3)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 370)
                    Button("Set up later") { app.finishPermissionsOnboarding() }
                        .buttonStyle(.plain)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.ink3)
                }
            }
        }
    }

    private var progressPermissions: some View {
        VStack(spacing: 9) {
            HStack(spacing: 9) {
                ProgressView().controlSize(.small)
                Text("Waiting for macOS permissions")
                    .font(.subheadline)
                    .foregroundStyle(Theme.ink2)
            }
            Text("Approve the prompts in System Settings, then Wotann will continue.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.ink3)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 360)
        }
    }

    private var phoneLinkWaiting: Bool {
        bridge.nodeID == nil && bridge.unavailable == nil
    }

    private var setupReady: Bool {
        app.macPermissionsReady && !phoneLinkWaiting
    }

    private var phoneLinkNote: String {
        if bridge.nodeID != nil { return "Local Network" }
        if let unavailable = bridge.unavailable, !unavailable.isEmpty { return unavailable }
        return "Local Network"
    }

    private var signInButton: some View {
        VStack(spacing: 12) {
            Button(action: { app.signIn() }) {
                Text("Sign in with ChatGPT")
            }
            .buttonStyle(InkButtonStyle())
            Text("Uses the ChatGPT plan you already have. Nothing to set up, no keys.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.ink3)
                .multilineTextAlignment(.center)
            errorLine
        }
    }

    private var progress: some View {
        VStack(spacing: 10) {
            HStack(spacing: 9) {
                ProgressView().controlSize(.small)
                Text(app.auth?.phase == "pending" ? (app.auth?.detail ?? "Opening your browser to sign in.")
                                                   : "Opening your browser to sign in.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.ink2)
            }
            Text("Finish in your browser, then come back here.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.ink3)
                .multilineTextAlignment(.center)
        }
    }

    private var installHelper: some View {
        VStack(spacing: 12) {
            Text("Wotann needs a small sign-in helper")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.ink)
            Text("It signs you in securely with your ChatGPT account. Wotann can set it up for you, no terminal needed.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.ink2)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 410)
                .fixedSize(horizontal: false, vertical: true)
            Button(action: { app.installCli() }) {
                Text("Install and continue")
            }
            .buttonStyle(InkButtonStyle())
            errorLine
        }
    }

    @ViewBuilder private var errorLine: some View {
        if let error = app.signInError {
            Text(error)
                .font(.footnote)
                .foregroundStyle(Theme.accent)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 400)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct PermissionLine: View {
    let title: String
    let note: String
    let ready: Bool
    let requesting: Bool

    var body: some View {
        HStack(spacing: 11) {
            Image(systemName: ready ? "checkmark.circle.fill" : (requesting ? "clock" : "circle"))
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(ready ? Theme.ok : Theme.ink3)
                .frame(width: 18)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                Text(note)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
            Text(ready ? "Allowed" : (requesting ? "Waiting" : "Needed"))
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(ready ? Theme.ok : Theme.ink3)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

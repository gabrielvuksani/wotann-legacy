import SwiftUI

// First run, with no terminal: the user signs in with the AI plan they already have. RootView shows
// this whenever the daemon is up but not signed in. When sign-in completes, auth.ready flips true and
// the gate reveals the app. Warm and restrained, the same paper-and-ink language as the rest: the
// mark, a short welcome, and one clear action that adapts to where the sign-in is.
struct OnboardingView: View {
    let app: AppModel

    var body: some View {
        ZStack {
            Theme.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                Spacer()
                VStack(spacing: 20) {
                    mark
                    VStack(spacing: 9) {
                        Text("Welcome to Wotann")
                            .font(.system(size: 30, weight: .bold))
                            .tracking(-0.4)
                            .foregroundStyle(Theme.ink)
                        Text("Your AI that lives on your Mac and gets things done. Sign in with the plan you already have.")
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
    }

    private var mark: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 17).fill(Theme.ink)
            Text("W").font(.system(size: 32, weight: .bold)).foregroundStyle(.white)
        }
        .frame(width: 66, height: 66)
    }

    // The action adapts to the sign-in state: install the helper if it's missing, show progress while
    // the browser is open, otherwise the sign-in button (with any error beneath it).
    @ViewBuilder private var action: some View {
        if app.needsCli {
            installHelper
        } else if app.signingIn {
            progress
        } else {
            signInButton
        }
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

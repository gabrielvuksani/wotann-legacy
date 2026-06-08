import SwiftUI

// The phone may be paired and connected while the home Mac still lacks a signed-in model provider.
// Pairing is transport readiness; auth.status is product readiness. This gate keeps the phone honest.
struct RemoteSetupView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        ZStack {
            Ink.paper.ignoresSafeArea()
            VStack(spacing: 0) {
                Spacer(minLength: 0)

                BrandMark(size: 64)
                    .liftSmall()
                    .padding(.bottom, 20)
                Text("Set up your Mac").font(.serif(32)).foregroundStyle(Ink.ink)
                Text(app.macName ?? "Your Mac")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .padding(.top, 6)

                Text("Wotann is paired. Finish the AI sign-in on your Mac once, then your phone can direct it from here.")
                    .font(.system(size: 14))
                    .foregroundStyle(Ink.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(2)
                    .padding(.horizontal, 34)
                    .padding(.top, 16)

                setupCard
                    .padding(.horizontal, 24)
                    .padding(.top, 22)

                actions
                    .padding(.top, 18)

                Spacer(minLength: 0)

                Button("Use a different Mac") { app.unpair() }
                    .buttonStyle(.plain)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                    .padding(.bottom, 28)
            }
        }
        .task {
            await app.loadAuth()
        }
    }

    private var setupCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 9) {
                Image(systemName: app.auth?.ready == true ? "checkmark.circle.fill" : "lock.shield")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(app.auth?.ready == true ? Ink.ok : Ink.clay)
                Text("Mac readiness")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                Spacer()
                Text(app.auth?.ready == true ? "Ready" : "Setup")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
            }

            VStack(spacing: 7) {
                RemoteSetupLine(title: "Mac connected", ready: true, status: app.macName ?? "Online")
                RemoteSetupLine(
                    title: "AI plan",
                    ready: app.auth?.ready == true,
                    status: authStatusText
                )
                RemoteSetupLine(
                    title: "Sign-in helper",
                    ready: !app.needsCli,
                    status: app.needsCli ? "Needed" : "Available"
                )
            }
        }
        .padding(14)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
        .liftSmall()
    }

    private var authStatusText: String {
        if app.auth?.ready == true {
            return app.auth?.model ?? app.auth?.label ?? "Ready"
        }
        if app.signingIn { return "Waiting" }
        if app.auth?.phase == "failed" { return "Retry" }
        return "Needed"
    }

    @ViewBuilder private var actions: some View {
        if app.signingIn {
            VStack(spacing: 10) {
                HStack(spacing: 9) {
                    ProgressView().tint(Ink.clay)
                    Text(app.needsCli ? "Installing on your Mac" : "Waiting for sign-in")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                }
                Text(app.auth?.phase == "pending"
                     ? (app.auth?.detail ?? "Finish in the browser on your Mac.")
                     : "Finish in the browser on your Mac, then this screen will continue.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Ink.ink3)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 34)
            }
        } else {
            VStack(spacing: 12) {
                Button {
                    app.needsCli ? app.installSignInHelperOnMac() : app.signInOnMac()
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: app.needsCli ? "arrow.down.circle" : "safari")
                            .font(.system(size: 14, weight: .semibold))
                        Text(app.needsCli ? "Install helper on Mac" : "Open sign-in on Mac")
                    }
                }
                .buttonStyle(InkButton())

                Button("Check again") {
                    Task { await app.loadAuth() }
                }
                .buttonStyle(.plain)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Ink.ink3)

                if let error = app.signInError, !error.isEmpty {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(Ink.clayInk)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 30)
                        .fixedSize(horizontal: false, vertical: true)
                } else if let detail = app.auth?.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Ink.ink3)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 30)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

private struct RemoteSetupLine: View {
    let title: String
    let ready: Bool
    let status: String

    var body: some View {
        HStack(spacing: 9) {
            Image(systemName: ready ? "checkmark.circle.fill" : "circle")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(ready ? Ink.ok : Ink.ink3)
                .frame(width: 14)
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.ink)
            Spacer()
            Text(status)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(ready ? Ink.ok : Ink.ink3)
                .lineLimit(1)
                .minimumScaleFactor(0.78)
        }
    }
}

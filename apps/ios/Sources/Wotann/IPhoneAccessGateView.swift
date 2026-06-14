import SwiftUI
import UIKit

// The Mac can become ready before the phone has finished its own grants. Keep the first-run
// permission pass visible across that handoff instead of dropping the user into Workspace and
// hiding the remaining work in repair cards.
struct IPhoneAccessGateView<Content: View>: View {
    @Environment(AppModel.self) private var app
    @Environment(AppLock.self) private var appLock
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("wotann.iphonePermissionsOnboardingDone") private var permissionsOnboardingDone = false
    @State private var permissions = IPhonePermissionSummary.placeholder
    @State private var requesting = false
    @State private var skippedForNow = false

    private let content: () -> Content

    init(@ViewBuilder content: @escaping () -> Content) {
        self.content = content
    }

    var body: some View {
        Group {
            if shouldShowAccessGate {
                accessGate
            } else {
                content()
            }
        }
        .task { await refreshPermissions() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await refreshPermissions() }
            }
        }
    }

    private var shouldShowAccessGate: Bool {
        !skippedForNow && !permissionsOnboardingDone && !permissions.allReady
    }

    private var accessGate: some View {
        ZStack {
            Ink.paper.ignoresSafeArea()
            GeometryReader { geo in
                ScrollView(showsIndicators: false) {
                    VStack(spacing: 0) {
                        Spacer(minLength: 28)

                        BrandMark(size: 58)
                            .liftSmall()
                            .padding(.bottom, 18)
                        Text("Finish iPhone access")
                            .font(.display(31))
                            .foregroundStyle(Ink.ink)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(app.macName ?? "Your Mac is ready")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Ink.ink2)
                            .lineLimit(2)
                            .multilineTextAlignment(.center)
                            .minimumScaleFactor(0.82)
                            .padding(.horizontal, 28)
                            .padding(.top, 6)

                        Text("Your Mac is connected. Finish the phone-side access once so voice, alerts, away triggers, calendar hands, reminders, attachments, and the Mac link are ready before normal work begins.")
                            .font(.system(size: 14))
                            .foregroundStyle(Ink.ink2)
                            .multilineTextAlignment(.center)
                            .lineSpacing(2)
                            .padding(.horizontal, 34)
                            .padding(.top, 16)

                        IPhonePermissionCard(
                            summary: permissions,
                            requesting: requesting,
                            onAllow: requestPermissions,
                            onSettings: openSettings
                        )
                        .padding(.horizontal, 24)
                        .padding(.top, 22)

                        Button("Continue for now") {
                            skippedForNow = true
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .padding(.top, 16)

                        Text("Missing access stays repairable from Workspace, You, and Settings.")
                            .font(.system(size: 11.5))
                            .foregroundStyle(Ink.ink3)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 32)
                            .padding(.top, 8)

                        Spacer(minLength: 28)
                    }
                    .frame(maxWidth: .infinity, minHeight: geo.size.height)
                    .padding(.bottom, 30)
                }
            }
        }
    }

    private func requestPermissions() {
        guard !requesting else { return }
        requesting = true
        Task {
            let updated = await IPhonePermissionSummary.requestAll(location: app.locationTriggers, appLock: appLock)
            await MainActor.run {
                permissions = updated
                permissionsOnboardingDone = updated.allReady
                requesting = false
            }
        }
    }

    private func refreshPermissions() async {
        let current = await IPhonePermissionSummary.current(appLock: appLock)
        await MainActor.run {
            permissions = current
            if current.allReady {
                permissionsOnboardingDone = true
            }
        }
    }

    private func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}

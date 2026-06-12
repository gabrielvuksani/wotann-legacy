import SwiftUI
import UIKit
import AVFoundation
import CoreLocation
import EventKit
import Photos
import UserNotifications

// First run: pair the phone with the home Mac by its node id (its permanent pairing address, shown on
// the Mac's pair-your-phone screen). Once paired it is remembered, so this appears again only while the
// Mac is unreachable. Warm and plain: no keys, no account, no terminal - the out-of-the-box promise.
struct PairingView: View {
    @Environment(AppModel.self) private var app
    @Environment(AppLock.self) private var appLock
    @Environment(\.scenePhase) private var scenePhase
    @State private var entered = ""
    @State private var enteredCode = ""
    @State private var scanning = false
    @State private var awayChatPresented = false
    @State private var permissions = IPhonePermissionSummary.placeholder
    @State private var requestingPermissions = false

    var body: some View {
        ZStack {
            Ink.paper.ignoresSafeArea()
            GeometryReader { geo in
                ScrollView(showsIndicators: false) {
                    VStack(spacing: 0) {
                        Spacer(minLength: 24)

                        BrandMark(size: 64)
                            .liftSmall()
                            .padding(.bottom, 20)
                        Text("Wotann").font(.display(34)).foregroundStyle(Ink.ink)
                        Text("Pair with your Mac")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(Ink.ink2)
                            .padding(.top, 6)

                        Text("Wotann runs on your own Mac and does things for you. Connect your phone once and you can watch it work and direct it from anywhere.")
                            .font(.system(size: 14))
                            .foregroundStyle(Ink.ink2)
                            .multilineTextAlignment(.center)
                            .lineSpacing(2)
                            .padding(.horizontal, 34)
                            .padding(.top, 16)

                        IPhonePermissionCard(
                            summary: permissions,
                            requesting: requestingPermissions,
                            onAllow: requestOnboardingPermissions,
                            onSettings: openSettings
                        )
                        .padding(.horizontal, 24)
                        .padding(.top, 22)

                        statusOrForm
                            .padding(.top, 18)

                        Spacer(minLength: 24)
                    }
                    .frame(maxWidth: .infinity, minHeight: geo.size.height)
                    .padding(.bottom, 30)
                }
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .task { await refreshPermissions() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await refreshPermissions() }
            }
        }
    }

    @ViewBuilder private var statusOrForm: some View {
        switch app.connection {
        case .connecting:
            VStack(spacing: 12) {
                ProgressView().tint(Ink.clay)
                Text("Reaching your Mac\u{2026}").font(.system(size: 13)).foregroundStyle(Ink.ink2)
            }
            .frame(maxWidth: .infinity)

        case .failed(let message):
            VStack(spacing: 14) {
                Text(message)
                    .font(.system(size: 13))
                    .foregroundStyle(Ink.ink2)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 30)
                Button("Try again") { Task { await app.connect() } }
                    .buttonStyle(InkButton())
                if app.awayModeEnabled && app.awayProviderCount > 0 {
                    Button("Chat in Away Mode") { awayChatPresented = true }
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                }
                Button("Use a different Mac") { app.unpair() }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
            }
            .sheet(isPresented: $awayChatPresented) {
                AwayChatView(memoryFacts: AppModel.awayMemoryFacts())
            }

        default:
            form
        }
    }

    private var form: some View {
        VStack(spacing: 16) {
            // The easy path: point the camera at the QR code on the Mac's "Connect your phone" screen.
            Button { scanning = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "qrcode.viewfinder").font(.system(size: 15, weight: .semibold))
                    Text("Scan the QR code")
                }
            }
            .buttonStyle(InkButton())

            Text("Point your phone at the QR code on your Mac's \u{201C}Connect your phone\u{201D} screen.")
                .font(.system(size: 12.5))
                .foregroundStyle(Ink.ink3)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 40)

            // The fallback: paste or type the id and short code by hand.
            HStack(spacing: 10) {
                Rectangle().fill(Ink.hair).frame(height: 0.5)
                Text("or enter it by hand").font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.ink3).fixedSize()
                Rectangle().fill(Ink.hair).frame(height: 0.5)
            }
            .padding(.horizontal, 40)
            .padding(.top, 2)

            HStack(spacing: 8) {
                Image(systemName: "link").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                TextField("Pairing link or id", text: $entered, axis: .vertical)
                    .font(.monoUI(12))
                    .foregroundStyle(Ink.ink)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .lineLimit(1...3)
                Button {
                    if let pasted = UIPasteboard.general.string { entered = pasted }
                } label: {
                    Image(systemName: "doc.on.clipboard").font(.system(size: 13))
                }
                .foregroundStyle(Ink.ink2)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
            .padding(.horizontal, 24)

            HStack(spacing: 8) {
                Image(systemName: "number").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                TextField("Pairing code", text: $enteredCode)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                Button {
                    if let pasted = UIPasteboard.general.string { enteredCode = pasted }
                } label: {
                    Image(systemName: "doc.on.clipboard").font(.system(size: 13))
                }
                .foregroundStyle(Ink.ink2)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
            .padding(.horizontal, 24)

            if !entered.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button("Connect") { app.pair(nodeID: entered, pairingCode: enteredCode) }
                    .buttonStyle(InkButton())
            }
        }
        .fullScreenCover(isPresented: $scanning) {
            QRScanSheet(
                onScan: { id in scanning = false; app.pair(nodeID: id) },
                onCancel: { scanning = false }
            )
        }
    }

    private func requestOnboardingPermissions() {
        guard !requestingPermissions else { return }
        requestingPermissions = true
        Task {
            let updated = await IPhonePermissionSummary.requestAll(location: app.locationTriggers, appLock: appLock)
            await MainActor.run {
                permissions = updated
                requestingPermissions = false
            }
        }
    }

    private func refreshPermissions() async {
        let current = await IPhonePermissionSummary.current(appLock: appLock)
        await MainActor.run { permissions = current }
    }

    private func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}

// The one solid-ink primary button, used sparingly (the design's .pri). Warm shadow, ink fill.
struct InkButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Ink.onInk)
            .padding(.horizontal, 26)
            .padding(.vertical, 13)
            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 13))
            .liftSmall()
            .opacity(configuration.isPressed ? 0.85 : 1)
    }
}

struct IPhonePermissionSummary {
    let camera: AVAuthorizationStatus
    let photos: PHAuthorizationStatus
    let location: CLAuthorizationStatus
    let notifications: IPhoneNotificationPermissionState
    let voice: VoicePermissionSummary
    let calendar: EKAuthorizationStatus
    let reminders: EKAuthorizationStatus
    let deviceAuthTitle: String
    let deviceAuthReady: Bool
    let deviceAuthStatus: String
    let deviceAuthNeedsPrompt: Bool
    let localNetworkPrimed: Bool

    static var placeholder: IPhonePermissionSummary {
        return IPhonePermissionSummary(
            camera: AVCaptureDevice.authorizationStatus(for: .video),
            photos: PHPhotoLibrary.authorizationStatus(for: .readWrite),
            location: CLLocationManager().authorizationStatus,
            notifications: .unknown,
            voice: .current,
            calendar: AwayEventKitHands.calendarStatus,
            reminders: AwayEventKitHands.remindersStatus,
            deviceAuthTitle: "Face ID",
            deviceAuthReady: false,
            deviceAuthStatus: "Checking",
            deviceAuthNeedsPrompt: false,
            localNetworkPrimed: LocalNetworkPermissionPrimer.primed
        )
    }

    static func current(appLock: AppLock) async -> IPhonePermissionSummary {
        await MainActor.run { appLock.refreshAvailability() }
        let auth = await MainActor.run {
            (
                title: appLock.availability.methodTitle,
                ready: appLock.onboardingReady,
                status: appLock.onboardingStatus,
                needsPrompt: appLock.onboardingNeedsPrompt
            )
        }
        return IPhonePermissionSummary(
            camera: AVCaptureDevice.authorizationStatus(for: .video),
            photos: PHPhotoLibrary.authorizationStatus(for: .readWrite),
            location: CLLocationManager().authorizationStatus,
            notifications: await IPhoneNotificationPermissionState.current(),
            voice: .current,
            calendar: AwayEventKitHands.calendarStatus,
            reminders: AwayEventKitHands.remindersStatus,
            deviceAuthTitle: auth.title,
            deviceAuthReady: auth.ready,
            deviceAuthStatus: auth.status,
            deviceAuthNeedsPrompt: auth.needsPrompt,
            localNetworkPrimed: LocalNetworkPermissionPrimer.primed
        )
    }

    var cameraReady: Bool { camera == .authorized }
    var photosReady: Bool { photos == .authorized || photos == .limited }
    var locationReady: Bool { location == .authorizedAlways }
    var notificationsReady: Bool { notifications.ready }
    var voiceReady: Bool { voice.ready }
    var calendarReady: Bool { AwayEventKitHands.calendarReady(calendar) }
    var remindersReady: Bool { AwayEventKitHands.remindersReady(reminders) }
    var allReady: Bool {
        cameraReady && photosReady && locationReady && notificationsReady && voiceReady && calendarReady && remindersReady && deviceAuthReady && localNetworkPrimed
    }
    var needsPrompt: Bool {
        camera == .notDetermined ||
        photos == .notDetermined ||
        location == .notDetermined ||
        location == .authorizedWhenInUse ||
        notifications.needsPrompt ||
        voice.needsPrompt ||
        AwayEventKitHands.needsCalendarPrompt(calendar) ||
        AwayEventKitHands.needsRemindersPrompt(reminders) ||
        deviceAuthNeedsPrompt ||
        !localNetworkPrimed
    }

    static func requestAll(location: LocationTriggerCoordinator, appLock: AppLock) async -> IPhonePermissionSummary {
        _ = await LocalNetworkPermissionPrimer.request()
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
            _ = await withCheckedContinuation { continuation in
                AVCaptureDevice.requestAccess(for: .video) { granted in
                    continuation.resume(returning: granted)
                }
            }
        }
        if PHPhotoLibrary.authorizationStatus(for: .readWrite) == .notDetermined {
            _ = await withCheckedContinuation { continuation in
                PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
                    continuation.resume(returning: status)
                }
            }
        }
        await requestLocationAuthorization(location)
        _ = await IPhoneNotificationPermissionState.request()
        await VoicePermissionSummary.requestAll()
        await AwayEventKitHands.shared.requestCalendarAccess()
        await AwayEventKitHands.shared.requestRemindersAccess()
        await appLock.primeOnboardingAuthentication()
        return await current(appLock: appLock)
    }

    private static func requestLocationAuthorization(_ location: LocationTriggerCoordinator) async {
        await MainActor.run { location.requestOnboardingAuthorization() }
        for _ in 0..<18 {
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            let status = await MainActor.run { location.authorizationStatus }
            switch status {
            case .authorizedAlways, .denied, .restricted:
                return
            case .notDetermined, .authorizedWhenInUse:
                continue
            @unknown default:
                return
            }
        }
    }
}

enum IPhoneNotificationPermissionState: Sendable, Equatable {
    case unknown
    case notDetermined
    case authorized
    case provisional
    case denied
    case ephemeral

    var ready: Bool {
        switch self {
        case .authorized, .provisional, .ephemeral: return true
        case .unknown, .notDetermined, .denied: return false
        }
    }

    var needsPrompt: Bool {
        switch self {
        case .notDetermined, .unknown: return true
        case .authorized, .provisional, .denied, .ephemeral: return false
        }
    }

    var status: String {
        switch self {
        case .unknown: return "Checking"
        case .notDetermined: return "Needed"
        case .authorized: return "Allowed"
        case .provisional: return "Quiet"
        case .denied: return "Off"
        case .ephemeral: return "Temporary"
        }
    }

    static func current() async -> IPhoneNotificationPermissionState {
        // Callback API: only the Sendable status enum crosses the actor boundary.
        let status = await withCheckedContinuation { (continuation: CheckedContinuation<UNAuthorizationStatus, Never>) in
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                continuation.resume(returning: settings.authorizationStatus)
            }
        }
        switch status {
        case .notDetermined: return .notDetermined
        case .denied: return .denied
        case .authorized: return .authorized
        case .provisional: return .provisional
        case .ephemeral: return .ephemeral
        @unknown default: return .unknown
        }
    }

    static func request() async -> IPhoneNotificationPermissionState {
        if await current() == .notDetermined {
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        }
        return await current()
    }
}

struct IPhonePermissionCard: View {
    let summary: IPhonePermissionSummary
    let requesting: Bool
    let onAllow: () -> Void
    let onSettings: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 9) {
                Image(systemName: summary.allReady ? "checkmark.circle.fill" : "lock.shield")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(summary.allReady ? Ink.ok : Ink.clay)
                Text("iPhone access")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                Spacer()
                Text(summary.allReady ? "Ready" : "Setup")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
            }

            VStack(spacing: 7) {
                IPhonePermissionLine(title: "Camera", ready: summary.cameraReady, status: status(summary.camera))
                IPhonePermissionLine(title: "Photos", ready: summary.photosReady, status: status(summary.photos))
                IPhonePermissionLine(title: "Location", ready: summary.locationReady, status: status(summary.location))
                IPhonePermissionLine(title: "Notifications", ready: summary.notificationsReady, status: summary.notifications.status)
                IPhonePermissionLine(title: "Voice", ready: summary.voiceReady, status: summary.voice.status)
                IPhonePermissionLine(title: "Calendar", ready: summary.calendarReady, status: status(summary.calendar))
                IPhonePermissionLine(title: "Reminders", ready: summary.remindersReady, status: status(summary.reminders))
                IPhonePermissionLine(title: summary.deviceAuthTitle, ready: summary.deviceAuthReady, status: summary.deviceAuthStatus)
                IPhonePermissionLine(title: "Mac link", ready: summary.localNetworkPrimed, status: summary.localNetworkPrimed ? "Asked" : "Needed")
            }

            if !summary.allReady {
                Button {
                    Tactile.tap(.medium)
                    summary.needsPrompt ? onAllow() : onSettings()
                } label: {
                    HStack(spacing: 8) {
                        if requesting { ProgressView().controlSize(.mini).tint(Ink.onInk) }
                        Text(summary.needsPrompt ? "Allow iPhone access" : "Open Settings")
                    }
                }
                .buttonStyle(InkButton())
                .disabled(requesting)
                .padding(.top, 2)
            }
        }
        .padding(14)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
        .liftSmall()
    }

    private func status(_ status: AVAuthorizationStatus) -> String {
        switch status {
        case .authorized: return "Allowed"
        case .notDetermined: return "Needed"
        case .denied, .restricted: return "Off"
        @unknown default: return "Unknown"
        }
    }

    private func status(_ status: PHAuthorizationStatus) -> String {
        switch status {
        case .authorized: return "Allowed"
        case .limited: return "Limited"
        case .notDetermined: return "Needed"
        case .denied, .restricted: return "Off"
        @unknown default: return "Unknown"
        }
    }

    private func status(_ status: CLAuthorizationStatus) -> String {
        switch status {
        case .authorizedAlways: return "Always"
        case .authorizedWhenInUse: return "While using"
        case .notDetermined: return "Needed"
        case .denied, .restricted: return "Off"
        @unknown default: return "Unknown"
        }
    }

    private func status(_ status: EKAuthorizationStatus) -> String {
        switch status {
        case .fullAccess: return "Allowed"
        case .writeOnly: return "Write"
        case .notDetermined: return "Needed"
        case .denied, .restricted: return "Off"
        @unknown default: return "Unknown"
        }
    }
}

private struct IPhonePermissionLine: View {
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
        }
    }
}

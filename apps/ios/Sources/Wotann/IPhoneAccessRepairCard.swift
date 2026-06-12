import SwiftUI
import UIKit
import AVFoundation
import CoreLocation
import EventKit
import Photos

struct IPhoneAccessRepairCard: View {
    @Environment(AppLock.self) private var appLock
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var permissions: IPhonePermissionSummary?
    @State private var requesting = false

    var body: some View {
        Group {
            if let permissions, !permissions.allReady {
                CompactIPhoneAccessRepairCard(
                    summary: permissions,
                    requesting: requesting,
                    onAllow: requestPermissions,
                    onSettings: openSettings
                )
            }
        }
        .task { await refreshPermissions() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                Task { await refreshPermissions() }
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
                requesting = false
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

private struct CompactIPhoneAccessRepairCard: View {
    let summary: IPhonePermissionSummary
    let requesting: Bool
    let onAllow: () -> Void
    let onSettings: () -> Void

    private var missingItems: [IPhoneMissingAccessItem] {
        var items: [IPhoneMissingAccessItem] = []
        if !summary.cameraReady { items.append(.init(title: "Camera", status: status(summary.camera))) }
        if !summary.photosReady { items.append(.init(title: "Photos", status: status(summary.photos))) }
        if !summary.locationReady { items.append(.init(title: "Location", status: status(summary.location))) }
        if !summary.notificationsReady { items.append(.init(title: "Notifications", status: summary.notifications.status)) }
        if !summary.voiceReady { items.append(.init(title: "Voice", status: summary.voice.status)) }
        if !summary.calendarReady { items.append(.init(title: "Calendar", status: status(summary.calendar))) }
        if !summary.remindersReady { items.append(.init(title: "Reminders", status: status(summary.reminders))) }
        if !summary.deviceAuthReady { items.append(.init(title: summary.deviceAuthTitle, status: summary.deviceAuthStatus)) }
        if !summary.localNetworkPrimed { items.append(.init(title: "Mac link", status: "Needed")) }
        return items
    }

    private var missingDescription: String {
        missingItems.map { "\($0.title) \($0.status)" }.joined(separator: " / ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "lock.shield")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                    .frame(width: 22, height: 22)
                    .background(Ink.clay.opacity(0.13), in: Circle())
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 3) {
                    Text("Finish iPhone access")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Ink.ink)
                    Text(missingDescription)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(nil)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Spacer(minLength: 4)

                Button {
                    Tactile.tap(.medium)
                    summary.needsPrompt ? onAllow() : onSettings()
                } label: {
                    HStack(spacing: 6) {
                        if requesting { ProgressView().controlSize(.mini).tint(Ink.onInk) }
                        Text(summary.needsPrompt ? "Allow" : "Settings")
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.onInk)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(Ink.ink, in: Capsule())
                }
                .buttonStyle(TouchButton())
                .disabled(requesting)
            }

            if missingItems.count > 3 {
                Text("\(missingItems.count) access items need attention")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.clay.opacity(0.24), lineWidth: 0.75))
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

private struct IPhoneMissingAccessItem {
    let title: String
    let status: String
}

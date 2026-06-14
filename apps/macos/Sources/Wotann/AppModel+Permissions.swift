import AppKit
import Foundation
import UserNotifications

enum MacPermissionSettingsPane {
    case accessibility
    case screenRecording
    case automation
    case notifications
    case voiceInput

    var urls: [URL] {
        urlStrings.compactMap(URL.init(string:))
    }

    private var urlStrings: [String] {
        switch self {
        case .accessibility:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        case .screenRecording:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenRecording",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        case .automation:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        case .notifications:
            return [
                "x-apple.systempreferences:com.apple.preference.notifications?Wotann",
                "x-apple.systempreferences:com.apple.preference.notifications"
            ]
        case .voiceInput:
            return [
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
                "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition",
                "x-apple.systempreferences:com.apple.preference.security"
            ]
        }
    }
}

extension AppModel {
    static var permissionsOnboardingDoneKey: String { "wotann.permissionsOnboardingDone" }

    var needsPermissionsOnboarding: Bool {
        guard auth?.ready == true, !permissionsOnboardingDeferred else { return false }
        return computerControlReady != true ||
            screenRecordingReady != true ||
            appAutomationReady != true ||
            notificationsReady != true ||
            voiceInputReady != true
    }

    var macPermissionReadyCount: Int {
        [
            computerControlReady,
            screenRecordingReady,
            appAutomationReady,
            notificationsReady,
            voiceInputReady
        ].filter { $0 == true }.count
    }

    var macPermissionTotalCount: Int { 5 }

    var macPermissionsReady: Bool { macPermissionReadyCount == macPermissionTotalCount }

    var requestingMacPermissions: Bool {
        requestingComputerControl ||
            requestingScreenRecording ||
            requestingAppAutomation ||
            requestingNotifications ||
            requestingVoiceInput
    }

    var macPermissionSummaryTitle: String {
        if macPermissionReadyCount == macPermissionTotalCount { return "Ready" }
        if macPermissionReadyCount == 0 { return "Needs setup" }
        return "\(macPermissionReadyCount) of \(macPermissionTotalCount) allowed"
    }

    var appAutomationPermissionNote: String {
        guard !appAutomationItems.isEmpty else { return "Finder selection, Calendar triggers, Reminders, Notes, Mail, Music" }
        let denied = appAutomationItems.filter { $0.status == "denied" }.map(\.name)
        if !denied.isEmpty { return "Denied: \(denied.prefix(2).joined(separator: ", "))" }
        let allowedCount = appAutomationItems.filter(\.ready).count
        if allowedCount == appAutomationItems.count { return "Finder selection, Calendar triggers, Reminders, Notes, Mail, Music" }
        if allowedCount > 0 { return "\(allowedCount) of \(appAutomationItems.count) Apple apps allowed" }
        return "Finder selection, Calendar triggers, Reminders, Notes, Mail, Music"
    }

    // Check whether the Mac has granted the Accessibility permission computer-use needs, without
    // prompting, so Today can quietly offer to set it up. Leaves the state unknown (no offer) when the
    // helper is not installed. Safe to call repeatedly.
    func checkComputerControl() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await client.desktopPermission(prompt: false) else { return }
            self.computerControlReady = result.available ? result.trusted : nil
        }
    }

    func checkScreenRecording() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await client.screenPermission(prompt: false) else { return }
            self.screenRecordingReady = result.available ? result.trusted : nil
        }
    }

    func checkAppAutomation() {
        guard let client else { return }
        Task { [weak self] in
            guard let self else { return }
            guard let result = try? await client.automationPermission(prompt: false) else { return }
            self.appAutomationReady = result.available ? result.trusted : nil
            self.appAutomationItems = result.items
        }
    }

    func checkNotifications() {
        Task { [weak self] in
            let status = await Self.notificationAuthorization()
            let allowed = status == .authorized || status == .provisional
            await MainActor.run { self?.notificationsReady = allowed }
        }
    }

    /// Fetched via the callback API so only the Sendable status enum crosses the actor boundary;
    /// the settings object itself is not Sendable and newer compilers reject awaiting it here.
    private static func notificationAuthorization() async -> UNAuthorizationStatus {
        await withCheckedContinuation { continuation in
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                continuation.resume(returning: settings.authorizationStatus)
            }
        }
    }

    func checkVoiceInput() {
        let summary = VoicePermissionSummary.current
        voiceInputReady = summary.ready
    }

    func checkMacPermissions() {
        BridgeHost.shared.start()
        checkComputerControl()
        checkScreenRecording()
        checkAppAutomation()
        checkNotifications()
        checkVoiceInput()
    }

    // Ask macOS for the grant: this shows the system dialog (with its own "Open System Settings" button),
    // then polls so the offer clears itself the moment the user allows it, no manual refresh needed.
    func requestComputerControl() {
        guard let client, !requestingComputerControl else { return }
        requestingComputerControl = true
        Task { [weak self] in
            guard let self else { return }
            _ = try? await client.desktopPermission(prompt: true) // shows the macOS grant dialog
            for _ in 0..<24 { // poll for a while as the user allows it in System Settings
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if let result = try? await client.desktopPermission(prompt: false), result.trusted {
                    self.computerControlReady = true
                    break
                }
            }
            self.requestingComputerControl = false
        }
    }

    func requestScreenRecording() {
        guard let client, !requestingScreenRecording else { return }
        requestingScreenRecording = true
        Task { [weak self] in
            guard let self else { return }
            _ = try? await client.screenPermission(prompt: true)
            for _ in 0..<12 {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if let result = try? await client.screenPermission(prompt: false), result.trusted {
                    self.screenRecordingReady = true
                    break
                }
            }
            self.requestingScreenRecording = false
        }
    }

    func requestAppAutomation() {
        guard let client, !requestingAppAutomation else { return }
        requestingAppAutomation = true
        Task { [weak self] in
            guard let self else { return }
            if let result = try? await client.automationPermission(prompt: true) {
                self.appAutomationReady = result.available ? result.trusted : nil
                self.appAutomationItems = result.items
            }
            self.requestingAppAutomation = false
        }
    }

    func requestNotifications() {
        guard !requestingNotifications else { return }
        requestingNotifications = true
        Task { [weak self] in
            let center = UNUserNotificationCenter.current()
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            let status = await Self.notificationAuthorization()
            let allowed = status == .authorized || status == .provisional
            await MainActor.run {
                self?.notificationsReady = allowed
                self?.requestingNotifications = false
            }
        }
    }

    func requestVoiceInput() {
        guard !requestingVoiceInput else { return }
        requestingVoiceInput = true
        Task { [weak self] in
            let summary = await VoicePermissionSummary.requestAll()
            await MainActor.run {
                self?.voiceInputReady = summary.ready
                self?.requestingVoiceInput = false
            }
        }
    }

    func requestAllMacPermissionsFromOnboarding() {
        BridgeHost.shared.start()
        requestComputerControl()
        requestScreenRecording()
        requestAppAutomation()
        requestNotifications()
        requestVoiceInput()
    }

    func openMacPermissionSettings(_ pane: MacPermissionSettingsPane) {
        for url in pane.urls {
            if NSWorkspace.shared.open(url) { return }
        }
        if let fallback = URL(string: "x-apple.systempreferences:") {
            NSWorkspace.shared.open(fallback)
        }
    }

    func finishPermissionsOnboarding() {
        permissionsOnboardingDeferred = false
        permissionsOnboardingDone = true
        UserDefaults.standard.set(true, forKey: Self.permissionsOnboardingDoneKey)
    }

    func deferPermissionsOnboarding() {
        permissionsOnboardingDeferred = true
    }
}

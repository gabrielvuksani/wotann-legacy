import Foundation
import LocalAuthentication
import SwiftUI

@MainActor
@Observable
final class AppLock {
    struct Availability {
        var canAuthenticate: Bool
        var methodTitle: String
        var detail: String
    }

    private let defaults: UserDefaults
    private let enabledKey = "wotann.appLock.enabled"
    private let onboardingPrimedKey = "wotann.appLock.onboardingPrimed"

    private(set) var isEnabled: Bool
    private(set) var isUnlocked: Bool
    private(set) var onboardingPrimed: Bool
    private(set) var isAuthenticating = false
    private(set) var availability = Availability(
        canAuthenticate: false,
        methodTitle: "Face ID",
        detail: "Checking..."
    )
    private(set) var lastError: String?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let stored = defaults.bool(forKey: enabledKey)
        self.isEnabled = stored
        self.isUnlocked = !stored
        self.onboardingPrimed = defaults.bool(forKey: onboardingPrimedKey)
        refreshAvailability()
    }

    var isBlocking: Bool { isEnabled && !isUnlocked }
    var canEnable: Bool { availability.canAuthenticate }
    var onboardingReady: Bool { onboardingPrimed }
    var onboardingNeedsPrompt: Bool { availability.canAuthenticate && !onboardingPrimed }

    var onboardingStatus: String {
        if isAuthenticating { return "Checking" }
        if onboardingPrimed { return "Asked" }
        if availability.canAuthenticate { return "Needed" }
        return availability.detail
    }

    var statusTitle: String {
        guard isEnabled else { return "Off" }
        return isUnlocked ? "On" : "Locked"
    }

    var settingsDetail: String {
        if isAuthenticating { return "Authenticating..." }
        if let lastError { return lastError }
        return availability.detail
    }

    var gateDetail: String {
        if isAuthenticating { return "Checking identity..." }
        if let lastError { return lastError }
        return availability.canAuthenticate ? "\(availability.methodTitle) required" : availability.detail
    }

    func refreshAvailability() {
        availability = Self.currentAvailability()
    }

    func setEnabled(_ enabled: Bool) async {
        lastError = nil
        refreshAvailability()
        guard enabled else {
            defaults.set(false, forKey: enabledKey)
            isEnabled = false
            isUnlocked = true
            return
        }

        guard availability.canAuthenticate else {
            lastError = availability.detail
            return
        }

        if await authenticate(reason: "Unlock Wotann") {
            defaults.set(true, forKey: enabledKey)
            defaults.set(true, forKey: onboardingPrimedKey)
            isEnabled = true
            isUnlocked = true
            onboardingPrimed = true
        }
    }

    @discardableResult
    func primeOnboardingAuthentication() async -> Bool {
        lastError = nil
        refreshAvailability()
        guard !onboardingPrimed else { return true }
        guard availability.canAuthenticate else {
            lastError = availability.detail
            return false
        }
        if await authenticate(reason: "Allow Wotann to use \(availability.methodTitle)") {
            defaults.set(true, forKey: onboardingPrimedKey)
            onboardingPrimed = true
            return true
        }
        return false
    }

    func lockForBackground() {
        guard isEnabled else { return }
        isUnlocked = false
    }

    func unlockIfNeeded() async {
        guard isBlocking else { return }
        _ = await unlock()
    }

    @discardableResult
    func unlock() async -> Bool {
        guard isEnabled else {
            isUnlocked = true
            return true
        }
        refreshAvailability()
        guard availability.canAuthenticate else {
            lastError = availability.detail
            return false
        }
        if await authenticate(reason: "Unlock Wotann") {
            isUnlocked = true
            return true
        }
        return false
    }

    private func authenticate(reason: String) async -> Bool {
        guard !isAuthenticating else { return false }
        isAuthenticating = true
        lastError = nil
        defer { isAuthenticating = false }

        let context = LAContext()
        context.localizedCancelTitle = "Cancel"
        do {
            let ok = try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
            if !ok { lastError = "Authentication failed." }
            return ok
        } catch let error as LAError {
            lastError = Self.message(for: error)
            return false
        } catch {
            lastError = "Authentication failed."
            return false
        }
    }

    private static func currentAvailability() -> Availability {
        let authContext = LAContext()
        var authError: NSError?
        let canAuthenticate = authContext.canEvaluatePolicy(.deviceOwnerAuthentication, error: &authError)

        let biometricContext = LAContext()
        _ = biometricContext.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        let methodTitle: String
        switch biometricContext.biometryType {
        case .faceID:
            methodTitle = "Face ID"
        case .touchID:
            methodTitle = "Touch ID"
        case .opticID:
            methodTitle = "Optic ID"
        case .none:
            methodTitle = "Passcode"
        @unknown default:
            methodTitle = "Device auth"
        }

        if canAuthenticate {
            return Availability(
                canAuthenticate: true,
                methodTitle: methodTitle,
                detail: methodTitle == "Passcode" ? "Passcode ready" : "\(methodTitle) ready"
            )
        }

        let detail = Self.message(forAuthenticationError: authError)
        return Availability(canAuthenticate: false, methodTitle: methodTitle, detail: detail)
    }

    private static func message(for error: LAError) -> String {
        message(for: error.code)
    }

    private static func message(forAuthenticationError error: NSError?) -> String {
        guard let error, error.domain == LAError.errorDomain else {
            return "Device authentication unavailable."
        }
        guard let code = LAError.Code(rawValue: error.code) else {
            return "Device authentication unavailable."
        }
        return message(for: code)
    }

    private static func message(for code: LAError.Code) -> String {
        switch code {
        case .authenticationFailed:
            return "Authentication failed."
        case .userCancel, .systemCancel, .appCancel:
            return "Canceled."
        case .userFallback:
            return "Use passcode to unlock."
        case .biometryNotAvailable:
            return "Face ID is unavailable."
        case .biometryNotEnrolled:
            return "Face ID is not set up."
        case .biometryLockout:
            return "Use passcode to unlock."
        case .passcodeNotSet:
            return "Passcode is not set."
        default:
            return "Device authentication unavailable."
        }
    }
}

struct AppLockGate: View {
    let lock: AppLock

    var body: some View {
        ZStack {
            Ink.paper.ignoresSafeArea()
            VStack(spacing: 16) {
                BrandMark(size: 62)
                    .liftSmall()
                VStack(spacing: 5) {
                    Text("Wotann")
                        .font(.display(30, .bold))
                        .foregroundStyle(Ink.ink)
                    Text(lock.gateDetail)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .multilineTextAlignment(.center)
                        .lineLimit(2)
                }
                Button {
                    Task { await lock.unlock() }
                } label: {
                    HStack(spacing: 8) {
                        if lock.isAuthenticating {
                            ProgressView()
                                .controlSize(.mini)
                                .tint(Ink.onInk)
                        } else {
                            Image(systemName: lock.availability.methodTitle == "Face ID" ? "faceid" : "lock.open")
                                .font(.system(size: 14, weight: .semibold))
                        }
                        Text("Unlock")
                            .font(.system(size: 14, weight: .semibold))
                    }
                    .foregroundStyle(Ink.onInk)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .background(Ink.ink, in: RoundedRectangle(cornerRadius: 13))
                }
                .buttonStyle(.plain)
                .disabled(lock.isAuthenticating || !lock.canEnable)
                .padding(.top, 2)
            }
            .padding(22)
            .frame(maxWidth: 310)
        }
        .task { await lock.unlockIfNeeded() }
    }
}

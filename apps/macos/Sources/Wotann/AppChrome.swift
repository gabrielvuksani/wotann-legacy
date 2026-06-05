import Foundation

// A tiny shared signal for window chrome that lives outside the SwiftUI view tree. The New conversation
// button sits in an AppKit title-bar accessory (see AppDelegate), so it cannot read the AppModel; it
// reads this instead to hide itself during onboarding, when there is no conversation to start yet.
// AppModel sets `signedIn` from auth.status; the button observes it.
@MainActor
@Observable
final class AppChrome {
    static let shared = AppChrome()
    private init() {}

    /// True once the daemon reports a signed-in, ready provider. Drives whether the title-bar New
    /// conversation button is shown (hidden during the sign-in wizard).
    var signedIn = false
}

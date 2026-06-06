import ApplicationServices

// Whether this process may drive the UI through the Accessibility API. When `prompt` is true and it is not
// yet trusted, this TRIGGERS the macOS grant dialog (the system prompt with an "Open System Settings"
// button) so the user is ASKED rather than having to find the setting themselves. It is triggered through
// the same daemon -> sidecar spawn chain that does the real computer-use, so the grant attaches to the
// right process identity (the one that will actually act).
func accessibilityTrusted(prompt: Bool) -> Bool {
    // The option key is `kAXTrustedCheckOptionPrompt`, but referencing that global var trips Swift 6's
    // concurrency checker (it is a non-Sendable global); its documented value is this exact constant
    // string, so we pass it directly. true shows the system grant dialog when not yet trusted.
    let options = ["AXTrustedCheckOptionPrompt": prompt] as CFDictionary
    return AXIsProcessTrustedWithOptions(options)
}

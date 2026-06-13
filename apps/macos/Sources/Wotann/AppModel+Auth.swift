import Foundation

extension AppModel {
    // Load the model catalog so the entry composers (Today, the first screen) can offer it. Reseeds the
    // Today draft when its model is not on the served menu (the configured provider changed under it).
    func loadModels() {
        guard let client else { return }
        Task { [weak self] in
            guard let self, let catalog = try? await client.listModels() else { return }
            self.models = catalog.models
            self.modelGroups = catalog.groups
            self.defaultModelId = catalog.defaultId
            // Reseed only a draft on the ACTIVE menu; a draft pinned to another provider's group
            // (draftProvider set) is intentionally off that menu and must survive the reload.
            if self.draftProvider == nil, !catalog.models.contains(where: { $0.id == self.draftModel }) {
                self.draftModel = catalog.defaultId.isEmpty ? nil : catalog.defaultId
                let efforts = catalog.models.first(where: { $0.id == catalog.defaultId })?.efforts ?? []
                if let effort = self.draftEffort, !efforts.contains(where: { $0.value == effort }) {
                    self.draftEffort = efforts.first?.value
                }
            }
        }
    }

    // Load the real ability catalog for the Settings trust surface. It intentionally ignores transient
    // failures: Settings can still work offline, and a later refresh will refill the list.
    func loadTools() {
        guard let client else { return }
        Task { [weak self] in
            guard let self, let tools = try? await client.listTools() else { return }
            self.tools = tools
        }
    }

    // Ask the daemon whether it is signed in and ready, so the app can prompt sign-in honestly
    // instead of letting the first turn fail with a cryptic auth error.
    func checkAuth() {
        guard let client else { return }
        Task { [weak self] in
            self?.auth = try? await client.authStatus()
            if self?.auth?.ready == true { self?.checkMacPermissions() }
        }
        loadProviders()
    }

    // The configured-provider list for Settings (saved keys and local servers, active one flagged).
    func loadProviders() {
        guard let client else { return }
        Task { [weak self] in
            guard let self, let listed = try? await client.listProviders() else { return }
            self.configuredProviders = listed.providers
        }
    }

    // One-tap switch to an already-configured provider; nothing is forgotten.
    func switchProvider(kind: String) {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await client.setActiveProvider(kind: kind)
                self.configuredProviders = result.providers
                self.auth = result.status
                self.loadModels()
                self.openThread?.loadModels()
            } catch {
                self.providerSwitchError = "Could not switch. Try again."
            }
            self.providerSwitching = false
        }
    }

    // Forget a configured provider (and its stored key). Removing the active one falls back to the plan.
    func forgetProvider(kind: String) {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await client.removeProvider(kind: kind)
                self.configuredProviders = result.providers
                self.auth = result.status
                self.loadModels()
            } catch {
                self.providerSwitchError = "Could not remove that provider. Try again."
            }
            self.providerSwitching = false
        }
    }

    // Switch the engine to a pasted API key, then reload the catalog so every pill serves the new
    // provider's menu. The daemon persists the choice and adopts it live - no restart.
    func useApiKey(provider: String, apiKey: String?, model: String?, baseUrl: String?) {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                self.auth = try await client.useApiKey(provider: provider, apiKey: apiKey, model: model, baseUrl: baseUrl)
                self.loadModels()
                self.loadProviders()
                self.openThread?.loadModels()
            } catch {
                self.providerSwitchError = "Could not switch the model provider. Check the key and try again."
            }
            self.providerSwitching = false
        }
    }

    // Go back to the signed-in plan (or an env key). Honest when nothing usable remains: auth turns
    // not-ready and the gate offers sign-in again.
    func usePlan() {
        guard let client, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task { [weak self] in
            guard let self else { return }
            do {
                self.auth = try await client.usePlan()
                self.loadModels()
                self.loadProviders()
                self.openThread?.loadModels()
            } catch {
                self.providerSwitchError = "Could not switch back. Try again."
            }
            self.providerSwitching = false
        }
    }

    // Sign in with the user's existing ChatGPT plan, from the onboarding wizard. The daemon opens the
    // browser OAuth; we poll auth.status until it reports ready (the gate then reveals the app) or
    // failed. No terminal, no keys - the whole point of onboarding.
    func signIn() {
        connectIfNeeded()
        guard let client else { return }
        signingIn = true
        signInError = nil
        needsCli = false
        Task { [weak self] in
            guard let self else { return }
            do {
                let start = try await client.signIn()
                if start.needsCli {
                    self.needsCli = true
                    self.signingIn = false
                    return
                }
                if !start.started {
                    self.signInError = start.reason ?? "Sign-in could not start."
                    self.signingIn = false
                    return
                }
                await self.pollUntilSignedIn(client)
            } catch {
                self.signInError = "Could not reach the engine. Try again."
                self.signingIn = false
            }
        }
    }

    // While the sign-in is in the browser, poll auth.status. Stop when it is ready (the gate swaps to
    // the app) or failed (show why and let the user retry). Bounded so a never-finished login ends.
    private func pollUntilSignedIn(_ client: DaemonClient) async {
        for _ in 0..<150 { // about three and a half minutes at 1.4s apart
            try? await Task.sleep(nanoseconds: 1_400_000_000)
            guard let status = try? await client.authStatus() else { continue }
            self.auth = status
            if status.ready {
                self.checkMacPermissions()
                self.signingIn = false
                return
            }
            if status.phase == "failed" {
                self.signInError = status.detail.isEmpty ? "Sign-in didn't finish. Try again." : status.detail
                self.signingIn = false
                return
            }
        }
        self.signInError = "Sign-in is taking a while. Try again when you're ready."
        self.signingIn = false
    }

    // Install the sign-in helper from the wizard (the tap is the consent), then start the sign-in if it
    // worked. Keeps the "no terminal" promise for a user who doesn't have the helper yet.
    func installCli() {
        guard let client else { return }
        signingIn = true
        needsCli = false
        signInError = nil
        Task { [weak self] in
            guard let self else { return }
            let installed = (try? await client.installCli()) ?? false
            self.signingIn = false
            if installed {
                self.signIn()
            } else {
                self.signInError = "Couldn't install the sign-in helper automatically. See the steps below."
            }
        }
    }
}

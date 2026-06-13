import Foundation

extension AppModel {
    // Load the agent's ability catalog once on connect (it is static for a session), for the You screen's
    // "what Wotann can do" surface.
    func loadTools() async {
        if let result = try? await link.rpc("tools.list") {
            tools = (result["tools"] as? [[String: Any]] ?? []).compactMap { ToolInfo(json: $0) }
        }
    }

    func loadAuth() async {
        guard case .connected = connection else { return }
        loadProviders()
        if let result = try? await link.rpc("auth.status") {
            auth = AuthStatus(json: result)
            if auth?.ready == true {
                signingIn = false
                needsCli = false
                signInError = nil
            }
        }
    }

    func mergeAwayTranscriptIfNeeded() async {
        guard rpcMethods.contains("imports.runText"), AwayTranscriptStore.needsMerge() else { return }
        let sessionId = "wotann-away-\(deviceID ?? "phone")"
        guard let jsonl = AwayTranscriptStore.exportJSONL(sessionId: sessionId),
              let result = try? await link.rpc("imports.runText", [
                  "text": jsonl,
                  "source": "generic",
                  "path": "iPhone Away Mode",
              ]),
              ChatImportResult(json: result) != nil
        else { return }
        AwayTranscriptStore.markMerged()
    }

    // The daemon's provider-aware default, so Mission Control seeds new threads honestly instead of
    // hardcoding one provider's model.
    func loadModelDefaults() async {
        guard let result = try? await link.rpc("models.list") else { return }
        let models = (result["models"] as? [[String: Any]] ?? []).compactMap { ModelChoice(json: $0) }
        let defaultId = (result["defaultModel"] as? String) ?? models.first?.id
        guard let defaultId, !defaultId.isEmpty else { return }
        defaultModelId = defaultId
        defaultEffort = models.first(where: { $0.id == defaultId })?.efforts.first?.value
    }

    // Switch the Mac's engine to a pasted API key (the advanced path; the plan stays the default).
    // The daemon persists the choice on the Mac and adopts it live.
    func useApiKeyOnMac(provider: String, apiKey: String?, model: String?, baseUrl: String?) {
        guard case .connected = connection, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task {
            do {
                var params: [String: Any] = ["provider": provider]
                if let apiKey, !apiKey.isEmpty { params["apiKey"] = apiKey } // local servers are keyless
                if let model, !model.isEmpty { params["model"] = model }
                if let baseUrl, !baseUrl.isEmpty { params["baseUrl"] = baseUrl }
                auth = AuthStatus(json: try await link.rpc("auth.useApiKey", params))
                await loadModelDefaults()
                loadProviders()
            } catch {
                providerSwitchError = "Could not switch the model provider. Check the key and try again."
            }
            providerSwitching = false
        }
    }

    // Go back to the plan (or env key) on the Mac. Honest when nothing usable remains: auth turns
    // not-ready and the app offers sign-in again.
    func usePlanOnMac() {
        guard case .connected = connection, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task {
            do {
                auth = AuthStatus(json: try await link.rpc("auth.usePlan"))
                await loadModelDefaults()
                loadProviders()
            } catch {
                providerSwitchError = "Could not switch back. Try again."
            }
            providerSwitching = false
        }
    }

    // The configured-provider list from the Mac (saved keys and local servers, active one flagged).
    func loadProviders() {
        guard case .connected = connection else { return }
        Task {
            guard let result = try? await link.rpc("auth.providers") else { return }
            let raw = result["providers"] as? [[String: Any]] ?? []
            configuredProviders = raw.compactMap { ConfiguredProvider(json: $0) }
        }
    }

    // One-tap switch to an already-configured provider on the Mac; nothing is forgotten.
    func switchProviderOnMac(kind: String) {
        guard case .connected = connection, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task {
            do {
                let result = try await link.rpc("auth.setActive", ["provider": kind])
                let raw = result["providers"] as? [[String: Any]] ?? []
                configuredProviders = raw.compactMap { ConfiguredProvider(json: $0) }
                auth = AuthStatus(json: result["status"] as? [String: Any] ?? [:])
                await loadModelDefaults()
            } catch {
                providerSwitchError = "Could not switch. Try again."
            }
            providerSwitching = false
        }
    }

    // Forget a configured provider (and its stored key) on the Mac.
    func forgetProviderOnMac(kind: String) {
        guard case .connected = connection, !providerSwitching else { return }
        providerSwitching = true
        providerSwitchError = nil
        Task {
            do {
                let result = try await link.rpc("auth.removeProvider", ["provider": kind])
                let raw = result["providers"] as? [[String: Any]] ?? []
                configuredProviders = raw.compactMap { ConfiguredProvider(json: $0) }
                auth = AuthStatus(json: result["status"] as? [String: Any] ?? [:])
            } catch {
                providerSwitchError = "Could not remove that provider. Try again."
            }
            providerSwitching = false
        }
    }

    func signInOnMac() {
        guard case .connected = connection, !signingIn else { return }
        signingIn = true
        signInError = nil
        needsCli = false
        Task {
            do {
                let start = SignInStart(json: try await link.rpc("auth.login"))
                if start.needsCli {
                    needsCli = true
                    signingIn = false
                    return
                }
                if !start.started {
                    signInError = start.reason ?? "Sign-in could not start on your Mac."
                    signingIn = false
                    return
                }
                await pollUntilSignedIn()
            } catch {
                signInError = (error as? LinkError)?.errorDescription ?? "Could not start sign-in on your Mac."
                signingIn = false
            }
        }
    }

    func installSignInHelperOnMac() {
        guard case .connected = connection, !signingIn else { return }
        signingIn = true
        needsCli = false
        signInError = nil
        Task {
            let result = try? await link.rpc("auth.installCli")
            let installed = result?["ok"] as? Bool ?? false
            signingIn = false
            if installed {
                signInOnMac()
            } else {
                signInError = "Could not install the sign-in helper on your Mac."
            }
        }
    }

    private func pollUntilSignedIn() async {
        for _ in 0..<150 {
            try? await Task.sleep(nanoseconds: 1_400_000_000)
            guard case .connected = connection else {
                signingIn = false
                return
            }
            await loadAuth()
            if auth?.ready == true {
                await loadTools()
                await refresh()
                await flushLocationTriggers()
                signingIn = false
                return
            }
            if auth?.phase == "failed" {
                signInError = auth?.detail.isEmpty == false ? auth?.detail : "Sign-in did not finish. Try again."
                signingIn = false
                return
            }
        }
        signInError = "Sign-in is taking a while. Finish it on your Mac, then try again."
        signingIn = false
    }
}

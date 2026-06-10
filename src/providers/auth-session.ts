import { createProvider } from "./factory";
import type { ProviderConfig } from "./factory";
import type { ModelProvider } from "./types";
import { unconfiguredProvider } from "./unconfigured";
import { providerInfoOf, type ProviderInfo } from "./status";
import { isCodexCliAvailable, runCodexLogin, installCodexCli, type CodexLoginDeps } from "./codex-login";

/** Where a sign-in attempt is: idle, the browser is open and we are waiting, signed in, or it failed. */
export type LoginPhase = "idle" | "pending" | "ready" | "failed";

/** The result of starting a sign-in. `needsCli` means the codex helper isn't installed yet. */
export interface AuthOutcome {
  readonly ok: boolean;
  readonly reason?: string;
  readonly needsCli?: boolean;
}

/**
 * The live sign-in state for the daemon. It owns the current model provider so a fresh `codex login`
 * can be adopted WITHOUT a restart: `signIn` runs the login, then re-resolves the provider from the
 * just-written credentials and swaps it in. The daemon reads `current()` through getters on the
 * runtime services, so the next turn (and `auth.status`) immediately see the signed-in provider.
 */
export interface AuthSession {
  /** The provider to run turns with, and its non-secret description (or undefined when not signed in). */
  current(): { provider: ModelProvider; info: ProviderInfo | undefined };
  /** Whether the codex sign-in helper is on PATH. The wizard offers to install it when not. */
  cliAvailable(): boolean;
  phase(): LoginPhase;
  /** A human-readable reason for the last failure, for the wizard to show. */
  error(): string | undefined;
  /** Run a Codex sign-in, then adopt the resulting provider live. Resolves when login finishes. */
  signIn(opts?: { deviceAuth?: boolean; accessTokenFromEnv?: boolean }): Promise<AuthOutcome>;
  /** Install the codex sign-in helper (the caller obtains consent first). */
  installCli(): Promise<boolean>;
  /** Re-resolve the provider config and adopt it live (after a provider-choice write). */
  refresh(): boolean;
}

export interface CreateAuthSessionOptions {
  /** The provider config at boot (null = not signed in yet); the session starts from this. */
  readonly initialConfig: ProviderConfig | null;
  /** Re-read the provider config (e.g. `() => resolveProvider(process.env)`) after a login writes creds. */
  readonly resolve: () => ProviderConfig | null;
  /** Injected codex-login deps (locate/spawn); defaults to the real ones. */
  readonly loginDeps?: CodexLoginDeps;
}

export function createAuthSession(opts: CreateAuthSessionOptions): AuthSession {
  const deps = opts.loginDeps ?? {};
  let provider = opts.initialConfig ? createProvider(opts.initialConfig) : unconfiguredProvider();
  let info = providerInfoOf(opts.initialConfig);
  let phase: LoginPhase = "idle";
  let lastError: string | undefined;

  // Re-read the now-current credentials and swap in the real provider. Returns false when, despite a
  // successful login, no usable plan resolved (so we stay honestly not-signed-in rather than pretend).
  function adopt(): boolean {
    const config = opts.resolve();
    if (config === null) return false;
    provider = createProvider(config);
    info = providerInfoOf(config);
    return true;
  }

  return {
    current: () => ({ provider, info }),
    cliAvailable: () => isCodexCliAvailable(deps),
    phase: () => phase,
    error: () => lastError,
    async signIn(signOpts = {}) {
      if (!isCodexCliAvailable(deps)) {
        return { ok: false, needsCli: true, reason: "The sign-in helper isn't installed yet." };
      }
      phase = "pending";
      lastError = undefined;
      try {
        const completed = await runCodexLogin(signOpts, deps);
        if (!completed) {
          phase = "failed";
          lastError = "Sign-in didn't finish. Try again.";
          return { ok: false, reason: lastError };
        }
        if (!adopt()) {
          phase = "failed";
          lastError = "Signed in, but no usable plan was found.";
          return { ok: false, reason: lastError };
        }
        phase = "ready";
        return { ok: true };
      } catch (err) {
        phase = "failed";
        lastError = err instanceof Error ? err.message : String(err);
        return { ok: false, reason: lastError };
      }
    },
    installCli: () => installCodexCli(deps),
    refresh() {
      const adopted = adopt();
      if (!adopted) {
        // No usable config anymore (e.g. the explicit choice was cleared and no plan is present).
        provider = unconfiguredProvider();
        info = undefined;
      }
      return adopted;
    },
  };
}

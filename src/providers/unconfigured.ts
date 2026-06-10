import type { CompletionRequest, ModelProvider } from "./types";
import { ProviderAuthError } from "./errors";

/**
 * A stand-in provider for a daemon that is running but not signed in. It lets the daemon start (so
 * the app can load, report status, and run the onboarding wizard) instead of refusing to boot. The
 * moment a turn actually needs the model it fails honestly with an auth error the client renders as
 * "sign in to start" - never a silent success. Replaced by a real adapter once the user signs in.
 */
export function unconfiguredProvider(): ModelProvider {
  return {
    id: "unconfigured",
    complete(_request: CompletionRequest): Promise<never> {
      return Promise.reject(new ProviderAuthError("Not signed in. Sign in with your AI plan to start."));
    },
  };
}

/**
 * A stand-in for a conversation pinned to a provider that is no longer configured. Failing the
 * turn is deliberate: silently falling back to the active provider would run a chat the user set
 * to a local model on a cloud one. A plain Error, not an auth error - signing in would not help.
 */
export function unavailableProvider(name: string): ModelProvider {
  return {
    id: "unavailable",
    complete(_request: CompletionRequest): Promise<never> {
      return Promise.reject(
        new Error(
          `This conversation is set to ${name}, which isn't set up anymore. ` +
            `Pick another model from the model menu, or add the provider back in Settings.`,
        ),
      );
    },
  };
}

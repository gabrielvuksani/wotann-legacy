import type { ProviderConfig } from "./factory";

/**
 * A non-secret description of the configured model provider, for status surfaces (the first screen,
 * Settings, the onboarding wizard). Never carries tokens or keys - just which provider and model.
 */
export interface ProviderInfo {
  readonly kind: string;
  readonly model: string | null;
}

/**
 * Map a chosen provider config to its non-secret status descriptor (kind + model; a scripted/demo
 * provider has no model). Used by the composition root and the live auth session so both describe a
 * signed-in provider the same way.
 */
export function providerInfoOf(config: ProviderConfig | null): ProviderInfo | undefined {
  if (config === null) return undefined;
  return { kind: config.kind, model: config.kind === "scripted" ? null : config.model };
}

/**
 * What the app shows about sign-in: whether a model is ready to run, and a friendly summary. The
 * app uses `ready` to decide between "start a conversation" and "sign in first" (the wizard).
 */
export interface AuthStatus {
  readonly ready: boolean;
  readonly provider: string | null;
  readonly model: string | null;
  readonly label: string;
  readonly detail: string;
}

const API_KEY_KINDS = new Set(["openai-compatible", "anthropic", "gemini", "nvidia"]);

/**
 * Turn a provider description (or null, when the daemon is running but not signed in) into the
 * status the app renders. Plain-language and honest: a not-signed-in daemon says so, rather than
 * pretending to be ready and failing the first turn.
 */
export function describeAuth(info: ProviderInfo | null): AuthStatus {
  if (info === null) {
    return {
      ready: false,
      provider: null,
      model: null,
      label: "Not signed in",
      detail: "Sign in with your AI plan to start.",
    };
  }
  const model = info.model;
  if (info.kind === "chatgpt-subscription") {
    return {
      ready: true,
      provider: info.kind,
      model,
      label: "ChatGPT",
      detail: model ? `Signed in with your ChatGPT plan, using ${model}.` : "Signed in with your ChatGPT plan.",
    };
  }
  if (API_KEY_KINDS.has(info.kind)) {
    return {
      ready: true,
      provider: info.kind,
      model,
      label: "API key",
      detail: model ? `Using your API key, model ${model}.` : "Using your API key.",
    };
  }
  if (info.kind === "scripted") {
    return { ready: true, provider: info.kind, model, label: "Demo", detail: "Running in demo mode." };
  }
  return {
    ready: true,
    provider: info.kind,
    model,
    label: info.kind,
    detail: model ? `Using ${info.kind} (${model}).` : `Using ${info.kind}.`,
  };
}

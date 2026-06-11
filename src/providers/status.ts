import type { ProviderConfig } from "./factory";
import { catalogForProvider, modelSupportsImages } from "./catalog";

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

// Per-provider key labels, so Settings says WHICH key serves turns ("NVIDIA key"), not a generic
// "API key" the user has to puzzle out after switching providers.
const API_KEY_LABELS: Record<string, string> = {
  "openai-compatible": "OpenAI key",
  gemini: "Google key",
  nvidia: "NVIDIA key",
};

// Local servers get their own voice: they are not "keys", and privacy is the point.
const LOCAL_LABELS: Record<string, string> = {
  lmstudio: "LM Studio",
  ollama: "Ollama",
};

function imageSupportSuffix(kind: string, model: string | null): string {
  return modelSupportsImages(kind, model) === false
    ? " Text-only model: Wotann will use text and accessibility controls instead of screen images."
    : "";
}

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
      detail: (model ? `Signed in with your ChatGPT plan, using ${model}.` : "Signed in with your ChatGPT plan.") +
        imageSupportSuffix(info.kind, model),
    };
  }
  const localLabel = LOCAL_LABELS[info.kind];
  if (localLabel !== undefined) {
    const friendly = model !== null ? (catalogForProvider(info.kind).find((m) => m.id === model)?.label ?? model) : null;
    return {
      ready: true,
      provider: info.kind,
      model,
      label: localLabel,
      detail:
        (friendly !== null
          ? `Running locally with ${localLabel}, model ${friendly}. Nothing leaves this Mac.`
          : `Running locally with ${localLabel}. Nothing leaves this Mac.`) +
        imageSupportSuffix(info.kind, model),
    };
  }
  const keyLabel = API_KEY_LABELS[info.kind];
  if (keyLabel !== undefined) {
    // The detail speaks the catalog's friendly model name; the raw id stays in `model` for clients.
    const friendly = model !== null ? (catalogForProvider(info.kind).find((m) => m.id === model)?.label ?? model) : null;
    return {
      ready: true,
      provider: info.kind,
      model,
      label: keyLabel,
      detail: (friendly !== null ? `Using your ${keyLabel}, model ${friendly}.` : `Using your ${keyLabel}.`) +
        imageSupportSuffix(info.kind, model),
    };
  }
  if (info.kind === "scripted") {
    return { ready: true, provider: info.kind, model, label: "Demo", detail: "Running in demo mode." };
  }
  // A configured kind this build does not recognize by name (future adapters): it IS serving turns,
  // so ready stays true, but the user sees plain language, not a raw adapter id.
  return {
    ready: true,
    provider: info.kind,
    model,
    label: "Custom provider",
    detail: model ? `Using a custom provider, model ${model}.` : "Using a custom provider.",
  };
}

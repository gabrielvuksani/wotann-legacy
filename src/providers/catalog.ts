import type { ReasoningEffort } from "./effort";

/** One reasoning-effort choice the composer pill offers, with the design's plain-language label. */
export interface EffortOption {
  readonly value: ReasoningEffort;
  readonly label: string;
}

/** A model the user can pick for a conversation, grouped by the provider that serves it. */
export interface ModelOption {
  readonly id: string;
  readonly label: string;
  readonly provider: string;
  readonly efforts: readonly EffortOption[];
  readonly isDefault?: boolean;
}

// The Fast / High / Max ladder from the locked design, mapped onto OpenAI's effort values.
// "minimal" is intentionally left off the consumer pill - too terse for real agent work.
const SPEED_LADDER: readonly EffortOption[] = [
  { value: "low", label: "Fast" },
  { value: "medium", label: "High" },
  { value: "high", label: "Max" },
];

/**
 * The models the composer pill offers. Curated and honest: only models the configured provider
 * path is believed to serve, with gpt-5.5 (config.ts's default) marked default. The served model
 * ids on the ChatGPT-subscription endpoint are volatile - re-verify live (#82). This list is the
 * pill's MENU, not a hard gate: session.model accepts any model id (that namespace is the
 * provider's, not ours), so an unlisted-but-valid model still works and an unsupported one fails
 * honestly at turn time. More providers (Anthropic) and models slot in here as adapters land.
 */
export const MODEL_CATALOG: readonly ModelOption[] = [
  { id: "gpt-5.5", label: "GPT-5.5", provider: "OpenAI", efforts: SPEED_LADDER, isDefault: true },
  { id: "gpt-5.5-codex", label: "GPT-5.5 Codex", provider: "OpenAI", efforts: SPEED_LADDER },
];

/** The default model option (the one flagged default, or the first as a fallback). */
export function defaultModel(): ModelOption {
  return MODEL_CATALOG.find((m) => m.isDefault) ?? MODEL_CATALOG[0]!;
}

import type { Json } from "../shared/json";
import type { SessionEvent } from "../sessions/types";
import type { ReasoningEffort } from "./effort";
import { isReasoningEffort } from "./effort";

/** The event kind that sets a conversation's model and reasoning effort. Latest one wins. */
export const MODEL_SET = "model_set";

/**
 * A conversation's chosen model, with an optional reasoning effort and an optional provider pin.
 * A projection returning `null` means nothing was chosen, so the provider's configured default
 * model is used. A pinned `provider` (a configured kind, e.g. "ollama") routes THIS conversation's
 * turns to that provider while the rest of the app stays on the globally active one.
 */
export interface ModelSelection {
  readonly model: string;
  readonly effort?: ReasoningEffort;
  readonly provider?: string;
}

function readSelection(data: Json): ModelSelection | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const model = (data as { model?: unknown }).model;
  if (typeof model !== "string" || model.length === 0) return undefined;
  const effort = (data as { effort?: unknown }).effort;
  const provider = (data as { provider?: unknown }).provider;
  return {
    model,
    ...(isReasoningEffort(effort) ? { effort } : {}),
    ...(typeof provider === "string" && provider.length > 0 ? { provider } : {}),
  };
}

/**
 * A session's model selection as a projection over its log: the latest valid `model_set` wins,
 * defaulting to null (use the provider default). The same pattern as access level and project
 * assignment - the append-only log is the single source of truth, replayed once per turn.
 */
export function modelOfSession(events: readonly SessionEvent[]): ModelSelection | null {
  let current: ModelSelection | null = null;
  for (const event of events) {
    if (event.kind !== MODEL_SET) continue;
    const selection = readSelection(event.data);
    if (selection !== undefined) current = selection;
  }
  return current;
}

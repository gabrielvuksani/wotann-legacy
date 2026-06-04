import type { Message, PlannedCall } from "./types";

/** Where the turn currently is. Derived strictly by the reducer; never set by hand. */
export type AgentStatus =
  | "ready"
  | "awaiting_model"
  | "awaiting_tools"
  | "awaiting_approval"
  | "done";

/** The complete, immutable state of an in-progress agent turn. */
export interface AgentState {
  readonly messages: readonly Message[];
  /** Tool calls from the latest model reply not yet executed (head processed first). */
  readonly pending: readonly PlannedCall[];
  readonly status: AgentStatus;
}

/**
 * A fresh turn, optionally seeded with a system prompt and the prior conversation. `history`
 * is the replayed transcript of earlier turns in the same session, so the model has the context
 * of what was already said; it sits after the system prompt and before this turn's new message.
 */
export function initialState(systemPrompt?: string, history?: readonly Message[]): AgentState {
  const head: readonly Message[] =
    systemPrompt !== undefined && systemPrompt.length > 0
      ? [{ role: "system", content: systemPrompt }]
      : [];
  const messages: readonly Message[] =
    history !== undefined && history.length > 0 ? [...head, ...history] : head;
  return { messages, pending: [], status: "ready" };
}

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

/** A fresh turn, optionally seeded with a system prompt. */
export function initialState(systemPrompt?: string): AgentState {
  const messages: readonly Message[] =
    systemPrompt !== undefined && systemPrompt.length > 0
      ? [{ role: "system", content: systemPrompt }]
      : [];
  return { messages, pending: [], status: "ready" };
}

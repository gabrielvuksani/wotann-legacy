import type { Message, Risk, ToolCall } from "./types";

/**
 * The single directive the reducer hands back to the driver: what to do next.
 * A closed ADT — the driver's interpreter must handle every variant, so a new
 * kind of step can never be silently dropped.
 */
export type NextStep =
  | { readonly type: "call_model"; readonly messages: readonly Message[] }
  | { readonly type: "call_tool"; readonly call: ToolCall }
  | { readonly type: "await_approval"; readonly call: ToolCall; readonly risk: Risk }
  | { readonly type: "respond"; readonly text: string }
  | { readonly type: "done"; readonly reason: string };

import type { ImageInput, ModelResponse, Risk, TextAttachment } from "./types";

/**
 * Inputs to the reducer - things that have happened, that the loop must react to.
 * The driver (imperative shell) produces these after performing I/O.
 *
 * `model_response` carries a `risks` map (toolCallId -> Risk) supplied by the
 * driver from the tool registry, so the pure core can apply the approval policy
 * without ever importing the registry.
 */
export type AgentEvent =
  | {
      readonly type: "user_message";
      readonly text: string;
      readonly images?: readonly ImageInput[];
      readonly attachments?: readonly TextAttachment[];
    }
  | {
      readonly type: "model_response";
      readonly response: ModelResponse;
      readonly risks: Readonly<Record<string, Risk>>;
    }
  | {
      readonly type: "tool_result";
      readonly callId: string;
      readonly toolName: string;
      readonly ok: boolean;
      readonly content: string;
    }
  | {
      readonly type: "approval";
      readonly callId: string;
      readonly decision: "approve" | "deny";
    };

import type { AgentEvent } from "./events";
import type { NextStep } from "./next-step";
import type { AgentState } from "./state";
import type { AssistantMessage, Message, PlannedCall, Risk, ToolMessage } from "./types";

export interface Transition {
  readonly state: AgentState;
  readonly next: NextStep;
}

/** Fail safe: an action with no known risk is treated as the most dangerous. */
const UNKNOWN_RISK: Risk = "destructive";

/** Decide the next step for the head of the pending queue, or fall back to the model. */
function advance(messages: readonly Message[], pending: readonly PlannedCall[]): Transition {
  const head = pending[0];
  if (head === undefined) {
    return {
      state: { messages, pending, status: "awaiting_model" },
      next: { type: "call_model", messages },
    };
  }
  if (head.risk === "safe") {
    return {
      state: { messages, pending, status: "awaiting_tools" },
      next: { type: "call_tool", call: head.call },
    };
  }
  return {
    state: { messages, pending, status: "awaiting_approval" },
    next: { type: "await_approval", call: head.call, risk: head.risk },
  };
}

/**
 * The pure heart of the agent: given the current turn state and one event,
 * compute the next state and the single directive for the driver. No I/O, no
 * provider names, no mutation.
 */
export function reduce(state: AgentState, event: AgentEvent): Transition {
  switch (event.type) {
    case "user_message": {
      const messages: readonly Message[] = [
        ...state.messages,
        {
          role: "user",
          content: event.text,
          ...(event.images !== undefined && event.images.length > 0 ? { images: event.images } : {}),
          ...(event.attachments !== undefined && event.attachments.length > 0 ? { attachments: event.attachments } : {}),
        },
      ];
      return {
        state: { messages, pending: [], status: "awaiting_model" },
        next: { type: "call_model", messages },
      };
    }

    case "model_response": {
      const { response } = event;
      const assistant: AssistantMessage = {
        role: "assistant",
        content: response.content,
        toolCalls: response.toolCalls,
      };
      const messages: readonly Message[] = [...state.messages, assistant];

      if (response.toolCalls.length === 0) {
        const hasText = response.content.trim().length > 0;
        return {
          state: { messages, pending: [], status: "done" },
          next: hasText
            ? { type: "respond", text: response.content }
            : { type: "done", reason: "model produced no content" },
        };
      }

      const pending: readonly PlannedCall[] = response.toolCalls.map((call) => ({
        call,
        risk: event.risks[call.id] ?? UNKNOWN_RISK,
      }));
      return advance(messages, pending);
    }

    case "tool_result": {
      const head = state.pending[0];
      if (head === undefined || head.call.id !== event.callId) {
        throw new Error(
          `tool_result for ${JSON.stringify(event.callId)} does not match the in-flight call ` +
            (head ? JSON.stringify(head.call.id) : "(none)"),
        );
      }
      const toolMsg: ToolMessage = {
        role: "tool",
        toolCallId: event.callId,
        toolName: event.toolName,
        content: event.content,
        ok: event.ok,
      };
      const messages: readonly Message[] = [...state.messages, toolMsg];
      return advance(messages, state.pending.slice(1));
    }

    case "approval": {
      const head = state.pending[0];
      if (head === undefined || head.call.id !== event.callId) {
        throw new Error(
          `approval for ${JSON.stringify(event.callId)} does not match the awaiting call ` +
            (head ? JSON.stringify(head.call.id) : "(none)"),
        );
      }
      if (event.decision === "approve") {
        return {
          state: { messages: state.messages, pending: state.pending, status: "awaiting_tools" },
          next: { type: "call_tool", call: head.call },
        };
      }
      const toolMsg: ToolMessage = {
        role: "tool",
        toolCallId: head.call.id,
        toolName: head.call.name,
        content: "User denied this action.",
        ok: false,
      };
      const messages: readonly Message[] = [...state.messages, toolMsg];
      return advance(messages, state.pending.slice(1));
    }

    default: {
      const exhaustive: never = event;
      throw new Error(`unhandled event ${JSON.stringify(exhaustive)}`);
    }
  }
}

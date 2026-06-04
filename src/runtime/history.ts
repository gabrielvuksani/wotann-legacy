import type { Message } from "../core/types";
import type { SessionEvent } from "../sessions/types";

/**
 * Rebuild the conversation transcript from a session's append-only log, so a new turn starts
 * with the context of the ones before it. A turn used to begin blank, which is why the agent
 * forgot everything said earlier in the same chat ("I don't have enough context for the same").
 *
 * Only the user's messages and the agent's final answers are replayed - a clean alternating
 * transcript. The intermediate tool plumbing (model_response / tool_call / tool_result) is left
 * out on purpose: the final answer already captures the outcome, replaying tool calls would risk
 * dangling tool-call ids in the provider request, and old page reads would bloat every later turn.
 * The system prompt is composed fresh per turn elsewhere, so it is not part of this.
 */
export function conversationFromEvents(events: readonly SessionEvent[]): Message[] {
  const messages: Message[] = [];
  for (const event of events) {
    const text = textOf(event.data);
    if (text === null) continue;
    if (event.kind === "user_message") {
      messages.push({ role: "user", content: text });
    } else if (event.kind === "assistant_message") {
      messages.push({ role: "assistant", content: text, toolCalls: [] });
    }
  }
  return messages;
}

/** The `text` field of a log entry's payload, when it is a plain object carrying a string text. */
function textOf(data: SessionEvent["data"]): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const text = (data as { text?: unknown }).text;
  return typeof text === "string" ? text : null;
}

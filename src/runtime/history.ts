import type { Message } from "../core/types";
import type { SessionEvent } from "../sessions/types";
import { eventText } from "../sessions/payload";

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
 *
 * `maxChars` (optional) bounds the replay to the most recent messages within that character budget,
 * so a very long conversation cannot grow the per-turn request without limit - which would otherwise
 * mean unbounded token cost and an eventual context-window overflow on a long-running chat (the
 * always-on / autopilot case). Long-term facts live in durable memory, not the raw transcript, so a
 * recent window keeps continuity while staying bounded. Absent, the whole transcript is kept.
 */
export function conversationFromEvents(
  events: readonly SessionEvent[],
  opts?: { readonly maxChars?: number },
): Message[] {
  const messages: Message[] = [];
  for (const event of events) {
    const text = eventText(event.data);
    if (text === null) continue;
    if (event.kind === "user_message") {
      messages.push({ role: "user", content: text });
    } else if (event.kind === "assistant_message") {
      messages.push({ role: "assistant", content: text, toolCalls: [] });
    }
  }
  return clampToRecent(messages, opts?.maxChars);
}

/** Keep the most recent messages whose combined length fits the budget, always keeping at least the
 * latest one. Walks newest-first so the kept window is the tail of the conversation. */
function clampToRecent(messages: readonly Message[], maxChars?: number): Message[] {
  if (maxChars === undefined || maxChars <= 0 || messages.length === 0) return [...messages];
  let total = 0;
  let start = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    total += messages[i]!.content.length;
    if (total > maxChars) break;
    start = i;
  }
  if (start === messages.length) start = messages.length - 1; // the latest message alone exceeds the budget; keep it
  return messages.slice(start);
}

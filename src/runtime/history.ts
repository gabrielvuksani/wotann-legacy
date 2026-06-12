import type { Message } from "../core/types";
import type { SessionEvent } from "../sessions/types";
import { eventText } from "../sessions/payload";
import { isConsequential } from "../sessions/activity";

/**
 * Rebuild the conversation transcript from a session's append-only log, so a new turn starts
 * with the context of the ones before it. A turn used to begin blank, which is why the agent
 * forgot everything said earlier in the same chat ("I don't have enough context for the same").
 *
 * The replay is the user's messages and the agent's final answers - a clean alternating transcript -
 * PLUS, folded into each answer, a compact note of the CONSEQUENTIAL actions that turn took (added a
 * reminder, wrote a file, ran a command...). Without that note the agent lost all record of what it had
 * actually DONE once the turn ended: it would tell the user it had not created a reminder it in fact
 * created, because the raw tool result lived only inside the finished turn (#138). The note carries the
 * outcome as plain text, not as replayed function-call items - so there are no dangling tool-call ids in
 * the provider request - and only consequential actions are kept (reads like a page fetch or a file read
 * are still left out, so an old read cannot bloat every later turn). model_response / tool_call /
 * tool_result entries themselves are not replayed; the system prompt is composed fresh per turn elsewhere.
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
  // call id -> tool name, learned from each tool_call, so a tool_result (which carries only the id) can
  // be matched to its tool and tested for consequence.
  const toolNames = new Map<string, string>();
  // Consequential outcomes seen since the last answer; folded into that answer, then reset.
  let actions: string[] = [];

  for (const event of events) {
    if (event.kind === "tool_call") {
      const { id, name } = readToolCall(event.data);
      if (id !== null && name !== null) toolNames.set(id, name);
      continue;
    }
    if (event.kind === "tool_result") {
      const action = describeOutcome(event.data, toolNames);
      if (action !== null) actions.push(action);
      continue;
    }

    const text = eventText(event.data);
    if (text === null) continue;
    if (event.kind === "user_message") {
      // A prior turn that acted but produced no final answer: keep its actions as a bare note rather
      // than lose the agent's record of them.
      if (actions.length > 0) {
        messages.push({ role: "assistant", content: actionNote(actions), toolCalls: [] });
        actions = [];
      }
      messages.push({ role: "user", content: withMediaNote(text, event.data) });
    } else if (event.kind === "assistant_message") {
      const content = actions.length > 0 ? `${text}\n\n${actionNote(actions)}` : text;
      actions = [];
      messages.push({ role: "assistant", content, toolCalls: [] });
    }
  }
  // A trailing turn that acted but never produced a recorded answer (e.g. ended on "done").
  if (actions.length > 0) {
    messages.push({ role: "assistant", content: actionNote(actions), toolCalls: [] });
  }
  return clampToRecent(messages, opts?.maxChars);
}

/** The id + name of a tool_call payload, each null if absent or the wrong type. */
function readToolCall(data: unknown): { id: string | null; name: string | null } {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { id: null, name: null };
  const id = (data as { id?: unknown }).id;
  const name = (data as { name?: unknown }).name;
  return { id: typeof id === "string" ? id : null, name: typeof name === "string" ? name : null };
}

/**
 * Turn a tool_result payload into a one-line action note, or null if it is not a consequential action
 * (a read, or an unknown tool) - those stay out of the replay. A failed action is kept too, marked, so
 * the agent does not later claim success it never had.
 */
function describeOutcome(data: unknown, toolNames: ReadonlyMap<string, string>): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const id = (data as { id?: unknown }).id;
  const content = (data as { content?: unknown }).content;
  const ok = (data as { ok?: unknown }).ok === true;
  const name = typeof id === "string" ? toolNames.get(id) : undefined;
  if (name === undefined || !isConsequential(name) || typeof content !== "string") return null;
  const outcome = clipOutcome(content);
  return ok ? outcome : `${outcome} (failed)`;
}

function actionNote(actions: readonly string[]): string {
  return `[Tool actions from this turn: ${actions.join("; ")}]`;
}

/**
 * Image bytes are never replayed, but the model must still KNOW a past message carried media -
 * otherwise "what was in the screenshot I sent?" reads as if nothing was ever attached.
 */
function withMediaNote(text: string, data: unknown): string {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return text;
  const payload = data as { imageCount?: unknown; attachments?: unknown };
  const notes: string[] = [];
  const imageCount = typeof payload.imageCount === "number" ? payload.imageCount : 0;
  if (imageCount > 0) {
    notes.push(`the user attached ${imageCount} image${imageCount === 1 ? "" : "s"} (shown to you at the time, not re-shown here)`);
  }
  if (Array.isArray(payload.attachments)) {
    const names = payload.attachments
      .map((entry) => (typeof entry === "object" && entry !== null ? (entry as { name?: unknown }).name : undefined))
      .filter((name): name is string => typeof name === "string" && name.length > 0)
      .slice(0, 5);
    if (names.length > 0) notes.push(`attached files: ${names.join(", ")}`);
  }
  return notes.length === 0 ? text : `${text}\n[${notes.join("; ")}]`;
}

/** Bound a single outcome line so a long one (e.g. a command's output) cannot bloat the replay. */
function clipOutcome(s: string, max = 200): string {
  return s.length <= max ? s : `${s.slice(0, max)} [truncated]`;
}

/** Keep the most recent messages whose combined length fits the budget, always keeping at least the
 * latest one. Walks newest-first so the kept window is the tail of the conversation. The FIRST user
 * message is the task anchor: when the window would drop it, it is re-pinned in front, because a long
 * chat that loses its original ask makes "do the same as before" lose its referent. */
function clampToRecent(messages: readonly Message[], maxChars?: number): Message[] {
  if (maxChars === undefined || maxChars <= 0 || messages.length === 0) return [...messages];
  let total = 0;
  let start = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    total += messages[i]!.content.length;
    if (total > maxChars) break;
    start = i;
  }
  if (start === messages.length) return messages.slice(messages.length - 1); // the latest alone exceeds the budget; keep just it
  if (start === 0) return [...messages];
  const anchorIndex = messages.findIndex((message) => message.role === "user");
  if (anchorIndex !== -1 && anchorIndex < start) {
    return [messages[anchorIndex]!, ...messages.slice(start)];
  }
  return messages.slice(start);
}

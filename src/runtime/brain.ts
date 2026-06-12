import { buildMemoryContext, selectPromptMemories } from "../memory/recall";
import type { MemoryStore } from "../memory/types";
import { renderPersona } from "../persona/render";
import type { Persona } from "../persona/types";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * A one-line note of the user's local date and time, so the model can resolve relative times
 * ("tomorrow", "in an hour") into the explicit YYYY-MM-DD form the reminder/calendar tools want, and
 * generally reason about "now". Emitted in that same ISO-ish shape so the model can copy it straight
 * through. Pure (a function of the clock value), so it is deterministic to test.
 */
export function formatDateNote(now: Date): string {
  const ymd = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const hm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  return (
    `The current date and time is ${WEEKDAYS[now.getDay()]} ${ymd} ${hm} (the user's local time). ` +
    `Use it to resolve relative times like "tomorrow" or "in an hour" to an explicit date.`
  );
}

/** Told to the model only when memory is actually wired, so it knows the tools exist. */
const MEMORY_INSTRUCTION =
  "You have a durable memory of this user across conversations. When you learn something worth keeping - " +
  "their name, preferences, important dates, or ongoing projects - save it with the remember tool; use the " +
  "recall tool to look things up before saying you do not know; and use the forget tool when they ask you to " +
  "forget something.";

const MEMORY_RECALL_ONLY_INSTRUCTION =
  "You have durable memory of this user across conversations, but memory learning is currently off. " +
  "Use recall to look up existing memories before saying you do not know, and use forget when they ask; " +
  "do not save new memories.";

const MEMORY_REVIEW_INSTRUCTION =
  "You have durable memory of this user across conversations. Memory learning is in review mode: when you " +
  "learn something worth keeping, use the remember tool, but it will be queued for the user to approve before " +
  "it becomes durable memory. Use recall before saying you do not know, and use forget when they ask.";

/**
 * Build the per-turn system prompt: the persona fragment, the operational
 * instructions, and - when memory is wired - the memory-usage note plus live memory
 * (the always-loaded profile and memories relevant to *this* message). Lives in the
 * shell because it reads the store (I/O); the pure core only sees the final string.
 *
 * Returns a function of the user's message so recall is message-specific. The persona
 * renders once (it is stable across the session), keeping the leading prompt bytes
 * constant for provider-side prompt caching. Persona is always present; the store is
 * optional - turning memory off still yields a complete, well-formed prompt.
 */
export function composeSystemPrompt(
  persona: Persona,
  operational: string,
  store?: MemoryStore,
  options: { readonly memoryLearning?: "on" | "review" | "off" } = {},
): (userText: string, queryWordVectors?: ReadonlyMap<string, Float32Array>) => string {
  const personaText = renderPersona(persona);
  return (userText: string, queryWordVectors?: ReadonlyMap<string, Float32Array>): string => {
    // Stable content first, volatile content last: persona, rules, and the memory-usage
    // instruction are byte-identical across a session's turns, so providers with implicit
    // prefix caching reuse them; the per-turn date note and message-specific recall go after.
    const parts: string[] = [personaText, operational];
    if (store !== undefined) {
      parts.push(
        options.memoryLearning === "off"
          ? MEMORY_RECALL_ONLY_INSTRUCTION
          : options.memoryLearning === "review"
          ? MEMORY_REVIEW_INSTRUCTION
          : MEMORY_INSTRUCTION,
      );
    }
    parts.push(formatDateNote(new Date()));
    if (store !== undefined) {
      // The same selection pass feeds the driver's memory_recalled receipt, so the prompt
      // and what the user is shown cannot drift apart (the driver hands BOTH the same
      // query word vectors for the same reason).
      const selection = selectPromptMemories(store, userText, undefined, queryWordVectors);
      const memory = buildMemoryContext(selection.profile, selection.recalled);
      if (memory.length > 0) parts.push(memory);
    }
    return parts.filter((part) => part.length > 0).join("\n\n");
  };
}

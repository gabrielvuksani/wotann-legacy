import { buildMemoryContext } from "../memory/recall";
import type { MemoryStore } from "../memory/types";
import { renderPersona } from "../persona/render";
import type { Persona } from "../persona/types";

/** Told to the model only when memory is actually wired, so it knows the tools exist. */
const MEMORY_INSTRUCTION =
  "You have a durable memory of this user across conversations. When you learn something worth keeping - " +
  "their name, preferences, important dates, or ongoing projects - save it with the remember tool; use the " +
  "recall tool to look things up before saying you do not know; and use the forget tool when they ask you to " +
  "forget something.";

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
): (userText: string) => string {
  const personaText = renderPersona(persona);
  return (userText: string): string => {
    const parts: string[] = [personaText, operational];
    if (store !== undefined) {
      parts.push(MEMORY_INSTRUCTION);
      const memory = buildMemoryContext(store.profile(), store.search(userText));
      if (memory.length > 0) parts.push(memory);
    }
    return parts.filter((part) => part.length > 0).join("\n\n");
  };
}

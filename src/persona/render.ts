import type { Persona } from "./types";

/**
 * Render the persona triad into a system-prompt fragment. Pure and deterministic —
 * the same persona always yields the same text (which keeps prompt caches stable).
 * An empty `name` is omitted rather than printed as an empty slot.
 */
export function renderPersona(persona: Persona): string {
  const { identity, soul, voice } = persona;

  const who =
    identity.name.trim().length > 0
      ? `You are ${identity.name}, ${identity.role}.`
      : `You are ${identity.role}.`;

  const lines: string[] = [who, `You speak in a ${voice.tone} way, for ${voice.audience}.`];

  if (soul.values.length > 0) {
    lines.push("", "Your principles:");
    for (const value of soul.values) lines.push(`- ${value}`);
  }

  return lines.join("\n");
}

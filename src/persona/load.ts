import { readFileSync } from "node:fs";
import { z } from "zod";

import { DEFAULT_PERSONA } from "./defaults";
import type { Persona } from "./types";

/** A persona override file: any subset of the triad's fields, deep-merged over the defaults. */
export const personaPatchSchema = z
  .object({
    identity: z.object({ name: z.string(), role: z.string() }).partial(),
    soul: z.object({ values: z.array(z.string()) }).partial(),
    voice: z.object({ tone: z.string(), audience: z.string() }).partial(),
  })
  .partial();

export type PersonaPatch = z.infer<typeof personaPatchSchema>;

function merge(base: Persona, patch: PersonaPatch): Persona {
  return {
    identity: {
      name: patch.identity?.name ?? base.identity.name,
      role: patch.identity?.role ?? base.identity.role,
    },
    soul: { values: patch.soul?.values ?? base.soul.values },
    voice: {
      tone: patch.voice?.tone ?? base.voice.tone,
      audience: patch.voice?.audience ?? base.voice.audience,
    },
  };
}

/**
 * Load the persona: the defaults, with any `persona.json` override deep-merged over
 * them. Missing or malformed files fall back to the defaults - a bad config must
 * never crash a turn (boundary validation via zod, failures handled as values).
 */
export function loadPersona(path: string): Persona {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return DEFAULT_PERSONA; // no override file -> defaults
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_PERSONA; // not JSON -> defaults
  }

  const result = personaPatchSchema.safeParse(parsed);
  if (!result.success) return DEFAULT_PERSONA; // wrong shape -> defaults
  return merge(DEFAULT_PERSONA, result.data);
}

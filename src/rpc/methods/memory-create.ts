import { z } from "zod";
import { cleanMemoryText, memoryKindSchema } from "../memory-input";
import { defineMethod } from "../method";
import { sessionSummaryMap, wireMemory } from "../memory-review";

/**
 * Add an explicit user-owned memory from the review surface. This is manual capture, not automatic
 * learning, so provenance is fixed to `user` and the row is reviewable as a Manual note.
 */
export const method = defineMethod({
  name: "memory.create",
  params: z.object({
    kind: memoryKindSchema,
    text: z.string().max(1000),
  }),
  async handle(params, ctx) {
    const text = cleanMemoryText(params.text);
    const record = ctx.services.memory?.remember({ kind: params.kind, text, source: "user" }) ?? null;
    if (record === null) return { created: false, memory: null };

    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    return { created: true, memory: wireMemory(record, sessions) };
  },
});

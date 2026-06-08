import { z } from "zod";
import { defineMethod } from "../method";
import { sessionSummaryMap, wireMemory } from "../memory-review";

/** Promote one pending memory candidate into durable recall. */
export const method = defineMethod({
  name: "memory.approveSuggestion",
  params: z.object({ id: z.string().min(1) }).strict(),
  async handle(params, ctx) {
    const record = ctx.services.memory?.approveSuggestion(params.id) ?? null;
    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    return {
      approved: record !== null,
      memory: record === null ? null : wireMemory(record, sessions),
    };
  },
});

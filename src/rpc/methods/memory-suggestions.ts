import { z } from "zod";
import { defineMethod } from "../method";
import { sessionSummaryMap, wireMemorySuggestion } from "../memory-review";

/** Pending memory candidates waiting for user approval in review-first learning mode. */
export const method = defineMethod({
  name: "memory.suggestions",
  params: z.object({
    limit: z.number().int().positive().max(200).optional(),
  }).optional(),
  async handle(params, ctx) {
    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    const suggestions = ctx.services.memory?.suggestions(params?.limit ?? 100) ?? [];
    return { suggestions: suggestions.map((suggestion) => wireMemorySuggestion(suggestion, sessions)) };
  },
});

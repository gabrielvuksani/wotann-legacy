import { z } from "zod";
import { pruneMemoryForPrivacy, readMemoryPrivacy } from "../../memory/privacy";
import { defineMethod } from "../method";
import { filterMemoryReview, memoryFiltersActive, memoryKindFilterSchema, memorySourceKindFilterSchema } from "../memory-filters";
import { sessionSummaryMap, wireMemory } from "../memory-review";

/**
 * What the agent remembers about you, most recent first, for the Memory tab. Empty when durable
 * memory is disabled (the store is absent), rather than an error. One deliberate side effect:
 * before listing, rows the CURRENT privacy settings exclude are pruned from the store - privacy
 * wins over history, so a tightened setting takes effect the moment the tab is opened.
 */
export const method = defineMethod({
  name: "memory.list",
  params: z.object({
    limit: z.number().int().positive().max(500).optional(),
    kind: memoryKindFilterSchema,
    sourceKind: memorySourceKindFilterSchema,
  }),
  async handle(params, ctx) {
    const store = ctx.services.memory;
    if (store !== undefined && ctx.services.memoryPrivacyPath !== undefined) {
      pruneMemoryForPrivacy(store, await readMemoryPrivacy(ctx.services.memoryPrivacyPath));
    }
    const limit = params.limit ?? 300;
    const filters = { kind: params.kind, sourceKind: params.sourceKind };
    const records = store ? store.all(memoryFiltersActive(filters) ? 500 : limit) : [];
    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    const memories = records.map((record) => wireMemory(record, sessions));
    return {
      memories: filterMemoryReview(memories, filters, limit),
    };
  },
});

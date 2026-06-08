import { z } from "zod";
import { pruneMemoryForPrivacy, readMemoryPrivacy } from "../../memory/privacy";
import { defineMethod } from "../method";
import { filterMemoryReview, memoryFiltersActive, memoryKindFilterSchema, memorySourceKindFilterSchema } from "../memory-filters";
import { sessionSummaryMap, wireMemory } from "../memory-review";

/**
 * Search durable local memory with the same FTS + local-vector recall path the model uses, while preserving
 * the reviewable provenance fields native clients show in the Memory surface.
 */
export const method = defineMethod({
  name: "memory.search",
  params: z.object({
    query: z.string().min(1),
    limit: z.number().int().positive().max(100).optional(),
    kind: memoryKindFilterSchema,
    sourceKind: memorySourceKindFilterSchema,
  }),
  async handle(params, ctx) {
    const store = ctx.services.memory;
    if (store !== undefined && ctx.services.memoryPrivacyPath !== undefined) {
      pruneMemoryForPrivacy(store, await readMemoryPrivacy(ctx.services.memoryPrivacyPath));
    }
    const limit = params.limit ?? 50;
    const filters = { kind: params.kind, sourceKind: params.sourceKind };
    const records = store ? store.search(params.query, memoryFiltersActive(filters) ? 500 : limit) : [];
    const sessions = await sessionSummaryMap(ctx.services.sessionsDir);
    const memories = records.map((record) => wireMemory(record, sessions));
    return {
      query: params.query,
      memories: filterMemoryReview(memories, filters, limit),
    };
  },
});

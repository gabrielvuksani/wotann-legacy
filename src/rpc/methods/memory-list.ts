import { z } from "zod";
import { defineMethod } from "../method";

/**
 * What the agent remembers about you, most recent first, for the Memory tab. Read-only. Empty when
 * durable memory is disabled (the store is absent), rather than an error.
 */
export const method = defineMethod({
  name: "memory.list",
  params: z.object({ limit: z.number().int().positive().max(500).optional() }),
  async handle(params, ctx) {
    const store = ctx.services.memory;
    const records = store ? store.all(params.limit ?? 300) : [];
    return {
      memories: records.map((m) => ({
        id: m.id,
        kind: m.kind,
        text: m.text,
        source: m.source,
        createdAt: m.createdAt,
      })),
    };
  },
});

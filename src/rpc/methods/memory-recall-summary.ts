import { z } from "zod";

import { memoryRecallSummary } from "../../sessions/memory-recall";
import type { Json } from "../../shared/json";
import { defineMethod } from "../method";
import { liveMemoryIdSet } from "../memory-review";

/** Aggregated recent memory use: which remembered details and sources keep influencing answers. */
export const method = defineMethod({
  name: "memory.recallSummary",
  params: z.object({
    limit: z.number().int().positive().max(500).optional(),
  }),
  async handle(params, ctx) {
    const liveIds = await liveMemoryIdSet(ctx.services.memory, ctx.services.memoryPrivacyPath);
    const summary = await memoryRecallSummary(ctx.services.sessionsDir, params.limit ?? 200, liveIds);
    const topMemories: readonly Json[] = summary.topMemories.map((memory) => ({
      id: memory.id,
      kind: memory.kind,
      text: memory.text,
      source: memory.source,
      createdAt: memory.createdAt,
      useCount: memory.useCount,
      sessionCount: memory.sessionCount,
      lastUsedAt: memory.lastUsedAt,
    }));
    const topSources: readonly Json[] = summary.topSources.map((source) => ({
      source: source.source,
      useCount: source.useCount,
      memoryCount: source.memoryCount,
      lastUsedAt: source.lastUsedAt,
    }));
    return {
      turnCount: summary.turnCount,
      memoryUseCount: summary.memoryUseCount,
      uniqueMemoryCount: summary.uniqueMemoryCount,
      topMemories,
      topSources,
    };
  },
});

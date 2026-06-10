import { z } from "zod";

import { recentMemoryRecall } from "../../sessions/memory-recall";
import type { Json } from "../../shared/json";
import { defineMethod } from "../method";
import { liveMemoryIdSet } from "../memory-review";

/** Recently used memories, grouped by the turn/session that pulled them into the prompt. */
export const method = defineMethod({
  name: "memory.recentRecall",
  params: z.object({
    limit: z.number().int().positive().max(200).optional(),
  }),
  async handle(params, ctx) {
    const liveIds = await liveMemoryIdSet(ctx.services.memory, ctx.services.memoryPrivacyPath);
    const recall: readonly Json[] = (await recentMemoryRecall(ctx.services.sessionsDir, params.limit ?? 40, liveIds)).map((entry) => ({
      id: entry.id,
      sessionId: entry.sessionId,
      title: entry.title,
      at: entry.at,
      profileCount: entry.profileCount,
      relevantCount: entry.relevantCount,
      totalCount: entry.totalCount,
      omittedCount: entry.omittedCount,
      memories: entry.memories.map((memory) => ({
        id: memory.id,
        kind: memory.kind,
        text: memory.text,
        source: memory.source,
        createdAt: memory.createdAt,
      })),
    }));
    return {
      recall,
    };
  },
});

import { z } from "zod";

import { memoryActivityForSession, recentMemoryActivity } from "../../sessions/memory-activity";
import { readEvents } from "../../sessions/store";
import type { Json } from "../../shared/json";
import { defineMethod } from "../method";
import { liveMemoryIdSet } from "../memory-review";
import { memoryScanSessionIdSchema } from "../memory-scan";

/** Recent durable-memory learning and use receipts: saved, suggested, rescanned, and recalled. */
export const method = defineMethod({
  name: "memory.activity",
  params: z.object({
    limit: z.number().int().positive().max(200).default(60),
    sessionId: memoryScanSessionIdSchema.optional(),
  }).optional(),
  async handle(params, ctx) {
    const limit = params?.limit ?? 60;
    const liveIds = await liveMemoryIdSet(ctx.services.memory, ctx.services.memoryPrivacyPath);
    const entries = params?.sessionId
      ? memoryActivityForSession(params.sessionId, await readEvents(ctx.services.sessionsDir, params.sessionId), liveIds).slice(-limit).reverse()
      : await recentMemoryActivity(ctx.services.sessionsDir, limit, liveIds);
    const activity: readonly Json[] = entries.map((entry) => ({
      id: entry.id,
      sessionId: entry.sessionId,
      title: entry.title,
      at: entry.at,
      action: entry.action,
      ...(entry.memoryId !== undefined ? { memoryId: entry.memoryId } : {}),
      ...(entry.memoryKind !== undefined ? { memoryKind: entry.memoryKind } : {}),
      ...(entry.text !== undefined ? { text: entry.text } : {}),
      ...(entry.scannedTurns !== undefined ? { scannedTurns: entry.scannedTurns } : {}),
      ...(entry.capturedCount !== undefined ? { capturedCount: entry.capturedCount } : {}),
      ...(entry.suggestedCount !== undefined ? { suggestedCount: entry.suggestedCount } : {}),
      ...(entry.skippedKindCount !== undefined ? { skippedKindCount: entry.skippedKindCount } : {}),
      ...(entry.extractionErrorCount !== undefined ? { extractionErrorCount: entry.extractionErrorCount } : {}),
      ...(entry.skippedReason !== undefined ? { skippedReason: entry.skippedReason } : {}),
      ...(entry.profileCount !== undefined ? { profileCount: entry.profileCount } : {}),
      ...(entry.relevantCount !== undefined ? { relevantCount: entry.relevantCount } : {}),
      ...(entry.totalCount !== undefined ? { totalCount: entry.totalCount } : {}),
      ...(entry.omittedCount !== undefined ? { omittedCount: entry.omittedCount } : {}),
    }));
    return { activity };
  },
});

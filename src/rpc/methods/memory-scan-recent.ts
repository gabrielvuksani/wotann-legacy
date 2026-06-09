import { z } from "zod";

import { listSessionSummaries } from "../../sessions/summary";
import { defineMethod } from "../method";
import { sessionSummaryMap } from "../memory-review";
import { scanSessionMemories } from "../memory-scan";

export const method = defineMethod({
  name: "memory.scanRecent",
  params: z.object({
    limit: z.number().int().min(1).max(20).default(8),
    turnLimit: z.number().int().min(1).max(20).default(8),
  }).optional(),
  async handle(params, ctx) {
    const sessionLimit = params?.limit ?? 8;
    const turnLimit = params?.turnLimit ?? 8;
    const summaries = await listSessionSummaries(ctx.services.sessionsDir);
    const eligible = [];
    let skippedRunningCount = 0;
    for (const summary of summaries) {
      if (ctx.turns.isActive(summary.id)) {
        skippedRunningCount += 1;
        continue;
      }
      eligible.push(summary);
      if (eligible.length >= sessionLimit) break;
    }

    const summaryMap = await sessionSummaryMap(ctx.services.sessionsDir);
    const sessions = [];
    let scannedTurns = 0;
    let capturedCount = 0;
    let suggestedCount = 0;
    let skippedKindCount = 0;
    let extractionErrorCount = 0;
    const captured = [];
    const suggestions = [];
    let skippedReason: string | undefined;

    for (const summary of eligible) {
      const result = await scanSessionMemories(ctx, {
        sessionId: summary.id,
        turnLimit,
        summary,
        summaries: summaryMap,
      });
      scannedTurns += result.scannedTurns;
      capturedCount += result.capturedCount;
      suggestedCount += result.suggestedCount;
      skippedKindCount += result.skippedKindCount;
      extractionErrorCount += result.extractionErrorCount;
      skippedReason ??= result.skippedReason;
      captured.push(...result.captured);
      suggestions.push(...result.suggestions);
      sessions.push({
        sessionId: result.sessionId,
        title: result.title ?? summary.title,
        scannedTurns: result.scannedTurns,
        capturedCount: result.capturedCount,
        suggestedCount: result.suggestedCount,
        skippedKindCount: result.skippedKindCount,
        extractionErrorCount: result.extractionErrorCount,
        ...(result.skippedReason ? { skippedReason: result.skippedReason } : {}),
      });
    }

    return {
      scannedSessions: sessions.length,
      skippedRunningCount,
      scannedTurns,
      capturedCount,
      suggestedCount,
      skippedKindCount,
      extractionErrorCount,
      ...(skippedReason ? { skippedReason } : {}),
      sessions,
      captured,
      suggestions,
    };
  },
});

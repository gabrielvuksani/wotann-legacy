import { z } from "zod";
import { recentBrowserHistory } from "../../browser/history";
import { defineMethod } from "../method";

/** Browser-only review feed: page reads, screenshots, and web actions across conversations. */
export const method = defineMethod({
  name: "browser.history",
  params: z.object({ limit: z.number().int().positive().max(200).optional() }),
  async handle(params, ctx) {
    const entries = await recentBrowserHistory(ctx.services.sessionsDir, params.limit ?? 80);
    return {
      history: entries.map((entry) => ({
        id: entry.id,
        sessionId: entry.sessionId,
        title: entry.title,
        at: entry.at,
        seq: entry.seq,
        toolName: entry.toolName,
        kind: entry.kind,
        summary: entry.summary,
        ok: entry.ok,
        url: entry.url,
        pageState: entry.pageState,
        verified: entry.verified,
        stepCount: entry.stepCount,
        okStepCount: entry.okStepCount,
        rollbackAttempted: entry.rollbackAttempted,
        rollbackOk: entry.rollbackOk,
        receipt: entry.receipt,
      })),
    };
  },
});

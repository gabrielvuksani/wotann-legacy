import { z } from "zod";
import { recentBrowserHistory } from "../../browser/history";
import { defineMethod } from "../method";

/** Browser-only review feed: page reads, screenshots, and web actions across conversations. */
export const method = defineMethod({
  name: "browser.history",
  params: z.object({
    limit: z.number().int().positive().max(200).optional(),
    kind: z.enum(["all", "read", "action"]).optional(),
    host: z.string().trim().min(1).max(160).optional(),
    query: z.string().trim().min(1).max(240).optional(),
    ok: z.boolean().optional(),
    verified: z.boolean().optional(),
    rollback: z.enum(["attempted", "ok", "failed", "none"]).optional(),
  }),
  async handle(params, ctx) {
    const entries = await recentBrowserHistory(ctx.services.sessionsDir, params);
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

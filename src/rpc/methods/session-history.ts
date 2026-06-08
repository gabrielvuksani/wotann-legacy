import { z } from "zod";
import { defineMethod } from "../method";
import { compactHistoryEvents } from "../../sessions/history-compaction";
import { readEvents } from "../../sessions/store";

/** Return a session's append-only event log, or a compact replay projection for native clients. */
export const method = defineMethod({
  name: "session.history",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    compact: z.boolean().optional(),
    keepRecentUnits: z.number().int().positive().max(50).optional(),
  }),
  async handle(params, ctx) {
    const events = await readEvents(ctx.services.sessionsDir, params.sessionId);
    const projected = compactHistoryEvents(events, {
      compact: params.compact,
      keepRecentUnits: params.keepRecentUnits,
    });
    return {
      events: projected.map((e) => ({ seq: e.seq, at: e.at, kind: e.kind, data: e.data })),
    };
  },
});

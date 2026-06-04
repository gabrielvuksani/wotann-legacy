import { z } from "zod";
import { defineMethod } from "../method";
import { recentActivity } from "../../sessions/feed";

/** The most recent activity across every session, for the Activity tab and Today. Read-only. */
export const method = defineMethod({
  name: "activity.recent",
  params: z.object({ limit: z.number().int().positive().max(200).optional() }),
  async handle(params, ctx) {
    const entries = await recentActivity(ctx.services.sessionsDir, params.limit ?? 60);
    return {
      activity: entries.map((e) => ({
        sessionId: e.sessionId,
        title: e.title,
        text: e.text,
        kind: e.kind,
        consequential: e.consequential,
        at: e.at,
      })),
    };
  },
});

import { z } from "zod";
import { defineMethod } from "../method";
import { listSessionSummaries } from "../../sessions/summary";

/** List every session, newest activity first, for the Conversations list and Today. Read-only. */
export const method = defineMethod({
  name: "sessions.list",
  params: z.object({}),
  async handle(_params, ctx) {
    const sessions = await listSessionSummaries(ctx.services.sessionsDir);
    return {
      sessions: sessions.map((s) => ({
        id: s.id,
        title: s.title,
        preview: s.preview,
        messageCount: s.messageCount,
        lastActivity: s.lastActivity,
        projectId: s.projectId,
        accessLevel: s.accessLevel,
        model: s.model,
        effort: s.effort,
      })),
    };
  },
});

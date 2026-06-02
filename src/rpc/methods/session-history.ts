import { z } from "zod";
import { defineMethod } from "../method";
import { readEvents } from "../../sessions/store";

/** Return the full append-only event log for a session (the Activity trail). */
export const method = defineMethod({
  name: "session.history",
  params: z.object({ sessionId: z.string().min(1).max(128) }),
  async handle(params, ctx) {
    const events = await readEvents(ctx.services.sessionsDir, params.sessionId);
    return {
      events: events.map((e) => ({ seq: e.seq, at: e.at, kind: e.kind, data: e.data })),
    };
  },
});

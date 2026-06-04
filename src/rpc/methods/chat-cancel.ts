import { z } from "zod";
import { defineMethod } from "../method";

/**
 * The kill switch over RPC. Aborts the session's active turn — it stops cleanly between steps,
 * cancels an in-flight model call, and denies any approval it was parked on (so a turn waiting
 * for consent also unwinds). `ok:false` means there was no active turn for that session.
 */
export const method = defineMethod({
  name: "chat.cancel",
  params: z.object({
    sessionId: z.string().min(1).max(128),
  }),
  handle(params, ctx) {
    const cancelled = ctx.turns.cancel(params.sessionId);
    return { ok: cancelled };
  },
});

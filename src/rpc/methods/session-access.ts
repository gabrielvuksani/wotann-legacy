import { z } from "zod";
import { defineMethod } from "../method";
import { appendEvent } from "../../sessions/store";
import { ACCESS_SET } from "../../access/level";

/**
 * Set a conversation's access level (Ask first / Read only / Full access / Autopilot). Writes an `access_set`
 * event to the session's log, the same append-only source of truth the driver reads to decide how
 * much the conversation may do on its own. Settable before a chat's first message (from the first
 * screen) or mid-conversation (from the composer).
 */
export const method = defineMethod({
  name: "session.access",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    level: z.enum(["ask", "read", "full", "autopilot"]),
  }),
  async handle(params, ctx) {
    await appendEvent(ctx.services.sessionsDir, params.sessionId, { kind: ACCESS_SET, data: { level: params.level } });
    return { ok: true, sessionId: params.sessionId, level: params.level };
  },
});

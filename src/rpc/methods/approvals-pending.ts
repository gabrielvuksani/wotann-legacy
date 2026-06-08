import { z } from "zod";
import { defineMethod } from "../method";

/** Every consent request currently parked, across all sessions, for the Needs-you surface. Read-only. */
export const method = defineMethod({
  name: "approvals.pending",
  params: z.object({}),
  handle(_params, ctx) {
    return {
      approvals: ctx.turns.pendingApprovals().map((a) => ({
        sessionId: a.sessionId,
        turnId: a.turnId,
        callId: a.callId,
        name: a.name,
        risk: a.risk,
        arguments: a.arguments,
        humanLoopReason: a.humanLoopReason,
      })),
    };
  },
});

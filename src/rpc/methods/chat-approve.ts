import { z } from "zod";
import { defineMethod } from "../method";

/**
 * Answer a pending consent request (consent-over-RPC). The daemon parked the turn when it hit
 * a caution action and streamed an `approval_request`; this settles it by `callId`. `ok:false`
 * means no approval was waiting on that id (already answered, cancelled, or unknown).
 */
export const method = defineMethod({
  name: "chat.approve",
  params: z.object({
    callId: z.string().min(1),
    decision: z.enum(["approve", "deny"]),
  }),
  handle(params, ctx) {
    const settled = ctx.turns.resolveApproval(params.callId, params.decision === "approve");
    return { ok: settled };
  },
});

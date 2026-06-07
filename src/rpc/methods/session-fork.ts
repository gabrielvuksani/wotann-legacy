import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { forkSession } from "../../sessions/fork";

/** Copy a conversation into a new branch, optionally only through a given event sequence. */
export const method = defineMethod({
  name: "session.fork",
  params: z.object({
    sourceSessionId: z.string().min(1).max(128),
    upToSeq: z.number().int().positive().optional(),
    newSessionId: z.string().min(1).max(128).optional(),
  }),
  async handle(params, ctx) {
    try {
      const result = await forkSession(ctx.services.sessionsDir, params.sourceSessionId, {
        upToSeq: params.upToSeq,
        newSessionId: params.newSessionId,
      });
      return { ok: true, sourceSessionId: params.sourceSessionId, sessionId: result.sessionId, copied: result.copied };
    } catch (err) {
      throw new RpcInvalidParams(err instanceof Error ? err.message : String(err));
    }
  },
});

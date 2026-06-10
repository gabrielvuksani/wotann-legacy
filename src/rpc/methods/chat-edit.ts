import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { startTurn } from "../start-turn";
import { forkBeforeUserMessage } from "../../sessions/fork";

/**
 * Edit a prior user message by creating a new branch before that message, then running the edited
 * text as the next turn. The source session is never rewritten.
 */
export const method = defineMethod({
  name: "chat.edit",
  params: z.object({
    sourceSessionId: z.string().min(1).max(128),
    userSeq: z.number().int().positive(),
    text: z.string().min(1),
    newSessionId: z.string().min(1).max(128).optional(),
    artifactId: z.string().optional(),
  }),
  async handle(params, ctx) {
    // A caller-chosen id that collides with a session mid-turn would interleave two histories.
    if (params.newSessionId !== undefined && ctx.turns.isActive(params.newSessionId)) {
      throw new RpcInvalidParams("that conversation is busy - wait for its turn to finish");
    }
    let forked: Awaited<ReturnType<typeof forkBeforeUserMessage>>;
    try {
      forked = await forkBeforeUserMessage(ctx.services.sessionsDir, params.sourceSessionId, params.userSeq, params.newSessionId);
    } catch (err) {
      throw new RpcInvalidParams(err instanceof Error ? err.message : String(err));
    }
    const turnId = startTurn(ctx, forked.sessionId, params.text, undefined, params.artifactId);
    return {
      accepted: true,
      queued: false,
      turnId,
      reason: null,
      sourceSessionId: params.sourceSessionId,
      sessionId: forked.sessionId,
      editedFromSeq: params.userSeq,
    };
  },
});

import { z } from "zod";
import { defineMethod } from "../method";
import type { RpcContext } from "../method";
import { runTurn } from "../../runtime/driver";

/**
 * Begin a turn and run it in the background, streaming its progress (each tagged with the turnId) over
 * the session's channel. When it settles, pull the next QUEUED message for the session and run that -
 * so a session's messages process one at a time, in order, chat-style. Returns the turnId.
 */
function startTurn(ctx: RpcContext, sessionId: string, text: string, turnId?: string): string {
  const turn = ctx.turns.begin(sessionId, turnId);
  void runTurn(
    { ...ctx.services, onEvent: turn.onEvent, onDelta: turn.onDelta, approve: turn.approve, signal: turn.signal },
    sessionId,
    text,
  )
    .then((result) => ctx.turns.publish(sessionId, "done", { turnId: turn.turnId, ...result }))
    .catch((err) =>
      ctx.turns.publish(sessionId, "error", {
        turnId: turn.turnId,
        message: err instanceof Error ? err.message : String(err),
      }),
    )
    .finally(() => {
      ctx.turns.end(sessionId);
      const next = ctx.turns.dequeue(sessionId);
      if (next !== null) startTurn(ctx, sessionId, next.text, next.turnId); // drain the queue in order
    });
  return turn.turnId;
}

/**
 * Start (or queue) an agent turn. Returns immediately with a `turnId`; the turn runs in the background
 * and its progress + final reply (a `done` event carrying the `TurnResult`) reach the client over the
 * session's event channel. If a turn is already running for the session, the message is QUEUED to run
 * next (chat-like ordering) and the response carries `queued: true`.
 */
export const method = defineMethod({
  name: "chat.send",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    text: z.string().min(1),
  }),
  handle(params, ctx) {
    const { sessionId, text } = params;
    if (ctx.turns.isActive(sessionId)) {
      const turnId = ctx.turns.enqueue(sessionId, text);
      ctx.turns.publish(sessionId, "queued", { turnId });
      return { accepted: true, queued: true, turnId, reason: null };
    }
    const turnId = startTurn(ctx, sessionId, text);
    return { accepted: true, queued: false, turnId, reason: null };
  },
});

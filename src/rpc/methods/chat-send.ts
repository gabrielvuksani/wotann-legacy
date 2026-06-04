import { z } from "zod";
import { defineMethod } from "../method";
import { runTurn } from "../../runtime/driver";

/**
 * Start an agent turn. Returns immediately with a `turnId`; the turn runs in the background
 * and its progress — streamed answer text, each step, approval requests, and the final reply
 * (a `done` event carrying the `TurnResult`) — reaches the client over the session's event
 * channel (`GET /events`), NOT this response. This decoupling is what lets the turn survive a
 * dropped send-connection and what makes mid-turn consent (a separate `chat.approve` request)
 * possible without the send call blocking on it.
 */
export const method = defineMethod({
  name: "chat.send",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    text: z.string().min(1),
  }),
  handle(params, ctx) {
    const { sessionId, text } = params;
    const turn = ctx.turns.begin(sessionId);
    void runTurn(
      { ...ctx.services, onEvent: turn.onEvent, onDelta: turn.onDelta, approve: turn.approve, signal: turn.signal },
      sessionId,
      text,
    )
      .then((result) => ctx.turns.publish(sessionId, "done", result))
      .catch((err) =>
        ctx.turns.publish(sessionId, "error", { message: err instanceof Error ? err.message : String(err) }),
      )
      .finally(() => ctx.turns.end(sessionId));
    return { turnId: turn.turnId, accepted: true };
  },
});

import { runTurn } from "../runtime/driver";
import type { ImageInput, TextAttachment } from "../core/types";
import type { RpcContext } from "./method";
import type { RuntimeServices } from "../runtime/services";

type TurnClientMetadata = NonNullable<RuntimeServices["client"]>;

/**
 * Begin a turn and run it in the background, streaming progress over the session channel. When it
 * settles, drain the next queued message for the same session. Shared by chat.send and chat.edit.
 */
export function startTurn(
  ctx: RpcContext,
  sessionId: string,
  text: string,
  turnId?: string,
  artifactId?: string,
  images?: readonly ImageInput[],
  attachments?: readonly TextAttachment[],
  client?: TurnClientMetadata,
): string {
  const turn = ctx.turns.begin(sessionId, turnId);
  void runTurn(
    {
      ...ctx.services,
      onEvent: turn.onEvent,
      onDelta: turn.onDelta,
      approve: turn.approve,
      askUser: turn.ask,
      signal: turn.signal,
      ...(client !== undefined ? { client } : {}),
    },
    sessionId,
    text,
    artifactId,
    images,
    attachments,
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
      if (next !== null) startTurn(ctx, sessionId, next.text, next.turnId, next.artifactId, next.images, next.attachments, next.client);
    });
  return turn.turnId;
}

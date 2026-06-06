import { z } from "zod";
import { defineMethod } from "../method";
import { appendEvent } from "../../sessions/store";
import { MODEL_SET } from "../../providers/selection";
import type { Json } from "../../shared/json";

/**
 * Set a conversation's model and (optionally) its reasoning effort. Writes a `model_set` event to
 * the session's log - the same append-only source of truth the driver reads to pick the model for
 * the turn. Settable before the first message (the first screen) or mid-conversation (the composer
 * pill). The model id is the provider's namespace, not ours, so any non-empty id is accepted; an
 * unsupported one fails honestly at turn time rather than being silently rejected here.
 */
export const method = defineMethod({
  name: "session.model",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    model: z.string().min(1).max(128),
    effort: z.enum(["minimal", "low", "medium", "high", "xhigh"]).optional(),
  }),
  async handle(params, ctx) {
    const data: Record<string, Json> = { model: params.model, ...(params.effort ? { effort: params.effort } : {}) };
    await appendEvent(ctx.services.sessionsDir, params.sessionId, { kind: MODEL_SET, data });
    return { ok: true, sessionId: params.sessionId, model: params.model, effort: params.effort ?? null };
  },
});

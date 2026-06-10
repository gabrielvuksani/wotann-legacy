import { z } from "zod";
import { defineMethod } from "../method";
import { RpcInvalidParams } from "../errors";
import { appendEvent } from "../../sessions/store";
import { MODEL_SET } from "../../providers/selection";
import { PLAN_KIND, readProviderStoreSync } from "../../providers/store";
import type { Json } from "../../shared/json";

/**
 * Set a conversation's model and (optionally) its reasoning effort and provider. Writes a
 * `model_set` event to the session's log - the same append-only source of truth the driver reads to
 * pick the model for the turn. Settable before the first message (the first screen) or
 * mid-conversation (the composer pill). The model id is the provider's namespace, not ours, so any
 * non-empty id is accepted; an unsupported one fails honestly at turn time rather than being
 * silently rejected here. A `provider` pins THIS conversation to one configured provider (the
 * grouped menu sends it when the pick is outside the active group) - it must already be set up, so
 * a typo can't quietly route a chat nowhere; the plan is always pinnable and fails honestly at turn
 * time when signed out, matching auth.setActive.
 */
export const method = defineMethod({
  name: "session.model",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    model: z.string().min(1).max(128),
    effort: z.enum(["minimal", "low", "medium", "high", "xhigh"]).optional(),
    provider: z.string().min(1).max(64).optional(),
  }),
  async handle(params, ctx) {
    if (params.provider !== undefined && params.provider !== PLAN_KIND) {
      const path = ctx.services.providerChoicePath;
      const store = path !== undefined ? readProviderStoreSync(path) : null;
      if (store?.providers[params.provider] === undefined) {
        throw new RpcInvalidParams("that provider isn't set up yet - add it in Settings first");
      }
    }
    const data: Record<string, Json> = {
      model: params.model,
      ...(params.effort ? { effort: params.effort } : {}),
      ...(params.provider !== undefined ? { provider: params.provider } : {}),
    };
    await appendEvent(ctx.services.sessionsDir, params.sessionId, { kind: MODEL_SET, data });
    return {
      ok: true,
      sessionId: params.sessionId,
      model: params.model,
      effort: params.effort ?? null,
      provider: params.provider ?? null,
    };
  },
});

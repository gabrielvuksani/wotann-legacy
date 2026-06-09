import { z } from "zod";

import { defineMethod } from "../method";
import { memoryScanSessionIdSchema, scanSessionMemories } from "../memory-scan";


/**
 * Explicit user-controlled memory capture for an existing conversation. It reuses the same deterministic
 * and model-assisted extractors as turn-end capture, but runs only when the user asks from a review UI.
 */
export const method = defineMethod({
  name: "memory.scanSession",
  params: z.object({
    sessionId: memoryScanSessionIdSchema,
    limit: z.number().int().min(1).max(20).optional(),
  }),
  async handle(params, ctx) {
    return scanSessionMemories(ctx, { sessionId: params.sessionId, turnLimit: params.limit });
  },
});

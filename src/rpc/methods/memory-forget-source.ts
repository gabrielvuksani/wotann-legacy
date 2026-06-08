import { z } from "zod";
import { defineMethod } from "../method";

/**
 * Forget every memory learned from the same provenance source. This gives the review UI a safe
 * "remove everything this conversation taught me" control without needing to infer rows client-side.
 */
export const method = defineMethod({
  name: "memory.forgetSource",
  params: z.object({ source: z.string().trim().min(1).max(500) }),
  async handle(params, ctx) {
    const forgotten = ctx.services.memory?.forgetSource(params.source) ?? 0;
    return { forgotten };
  },
});

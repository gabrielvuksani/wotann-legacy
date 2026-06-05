import { z } from "zod";
import { defineMethod } from "../method";

/**
 * Forget one memory by id, so the user can prune what the agent keeps about them. Returns whether the
 * memory existed. A no-op (false) when durable memory is disabled.
 */
export const method = defineMethod({
  name: "memory.forget",
  params: z.object({ id: z.string().min(1) }),
  async handle(params, ctx) {
    const store = ctx.services.memory;
    const forgotten = store ? store.forget(params.id) : false;
    return { forgotten };
  },
});

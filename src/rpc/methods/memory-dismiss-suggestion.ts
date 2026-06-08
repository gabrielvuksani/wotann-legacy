import { z } from "zod";
import { defineMethod } from "../method";

/** Drop one pending memory candidate without saving it. */
export const method = defineMethod({
  name: "memory.dismissSuggestion",
  params: z.object({ id: z.string().min(1) }).strict(),
  async handle(params, ctx) {
    return { dismissed: ctx.services.memory?.dismissSuggestion(params.id) ?? false };
  },
});

import { z } from "zod";
import { defineMethod } from "../method";
import { runTurn } from "../../runtime/driver";

/** Send a user message; drive a full agent turn; return the reply. */
export const method = defineMethod({
  name: "chat.send",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    text: z.string().min(1),
  }),
  async handle(params, ctx) {
    const result = await runTurn(ctx.services, params.sessionId, params.text);
    return { ok: result.ok, reply: result.reply, steps: result.steps };
  },
});

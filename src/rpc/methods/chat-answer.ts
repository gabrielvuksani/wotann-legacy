import { z } from "zod";
import { defineMethod } from "../method";

/**
 * Answer a question the agent asked (question-over-RPC, the sibling of chat.approve). The daemon
 * parked the turn when the agent called ask_question and streamed a `question_request`; this settles
 * it by `callId` with the user's reply, and the turn resumes with that answer as the tool's result.
 * `ok:false` means no question was waiting on that id (already answered, cancelled, or unknown).
 */
export const method = defineMethod({
  name: "chat.answer",
  params: z.object({
    callId: z.string().min(1),
    answer: z.string().min(1).max(4000),
  }),
  handle(params, ctx) {
    const settled = ctx.turns.resolveQuestion(params.callId, params.answer);
    return { ok: settled };
  },
});

import { z } from "zod";
import { defineTool } from "../define";

/**
 * Ask the user one specific question and wait for their answer - the structured way to get a decision
 * or a missing detail, instead of burying the question in a paragraph and hoping they notice. The
 * daemon parks the turn (the same way it parks a consent request), shows it as a question card with
 * tappable options and a free-text field, and resumes the turn with the reply, which comes back as
 * this tool's result.
 *
 * Safe by design: asking crosses no boundary (it changes nothing, reaches nowhere), so it is offered
 * at every access level - even a read-only conversation can ask the user to disambiguate, and full
 * autonomy never suppresses a genuine question (a question is not an approval). The danger is ever
 * acting without asking, never the asking itself.
 */
export const askQuestion = defineTool({
  name: "ask_question",
  description:
    "Ask the user ONE short, specific question and wait for their answer. Use this only when you " +
    "genuinely cannot proceed without their input - a real choice between options, a missing detail, " +
    "or a judgment call only they can make - never to offload something you could reasonably decide, " +
    "and never by burying the question in your prose. Prefer acting on a sensible default when you " +
    "can. When the answer is a choice, give 2 to 6 short options; for anything open-ended, omit " +
    "options and they will type a reply. Their answer comes back to you as the result of this call.",
  risk: "safe",
  schema: z.object({
    question: z.string().min(1).max(500).describe("The single, specific question to ask the user."),
    options: z
      .array(z.string().min(1).max(80))
      .max(6)
      .optional()
      .describe("2 to 6 short choices when the answer is a selection; omit for a free-text question."),
  }),
  async run(args, ctx) {
    if (!ctx.askUser) {
      return { ok: false, content: "Cannot ask the user a question in this context." };
    }
    const answer = await ctx.askUser(args.question, args.options ?? []);
    if (answer === null) {
      return {
        ok: true,
        content:
          "The user did not answer (they may be away, or they dismissed the question). Proceed with " +
          "your best judgment if it is safe to do so, or briefly say what you still need and stop.",
      };
    }
    return { ok: true, content: answer, data: { question: args.question, answer } };
  },
});

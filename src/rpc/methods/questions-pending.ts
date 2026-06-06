import { z } from "zod";
import { defineMethod } from "../method";

/**
 * Every question the agent has asked and is currently waiting on, across all sessions, for the
 * Needs-you surface (the sibling of approvals.pending). So a question the agent asked while you had
 * the app closed is still there when you come back, not lost with the live frame. Read-only.
 */
export const method = defineMethod({
  name: "questions.pending",
  params: z.object({}),
  handle(_params, ctx) {
    return {
      questions: ctx.turns.pendingQuestions().map((q) => ({
        sessionId: q.sessionId,
        turnId: q.turnId,
        callId: q.callId,
        question: q.question,
        options: q.options,
      })),
    };
  },
});

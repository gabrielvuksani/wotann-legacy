import { z } from "zod";

import { listGoalRuns } from "../../autonomy/goals/store";
import { goalIdSchema, requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "goals.runs",
  params: z.object({
    goalId: goalIdSchema.optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }).strict().optional(),
  async handle(params, ctx) {
    return {
      runs: await listGoalRuns(requireAutonomyPath(ctx), {
        goalId: params?.goalId,
        limit: params?.limit,
      }),
    };
  },
});

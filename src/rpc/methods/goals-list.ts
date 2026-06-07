import { z } from "zod";

import { listGoals } from "../../autonomy/goals/store";
import { requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "goals.list",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    return { goals: await listGoals(requireAutonomyPath(ctx)) };
  },
});

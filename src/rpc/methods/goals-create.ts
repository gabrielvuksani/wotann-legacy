import { createGoal } from "../../autonomy/goals/store";
import { goalCreateParamsSchema, requireAutonomyPath, validateGoalProject } from "../goal-methods";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "goals.create",
  params: goalCreateParamsSchema,
  async handle(params, ctx) {
    await validateGoalProject(ctx, params.projectId);
    const goal = await createGoal(requireAutonomyPath(ctx), params, new Date().toISOString());
    return { goal };
  },
});

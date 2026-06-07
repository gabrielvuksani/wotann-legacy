import { updateGoal } from "../../autonomy/goals/store";
import { RpcInvalidParams } from "../errors";
import { goalUpdateParamsSchema, requireAutonomyPath, validateGoalProject } from "../goal-methods";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "goals.update",
  params: goalUpdateParamsSchema,
  async handle(params, ctx) {
    await validateGoalProject(ctx, params.projectId);
    const { id, ...patch } = params;
    const goal = await updateGoal(requireAutonomyPath(ctx), id, patch, new Date().toISOString());
    if (goal === null) throw new RpcInvalidParams(`unknown goal: ${id}`);
    return { goal };
  },
});

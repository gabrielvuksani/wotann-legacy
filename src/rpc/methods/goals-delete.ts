import { z } from "zod";

import { deleteGoal } from "../../autonomy/goals/store";
import { goalIdSchema, requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "goals.delete",
  params: z.object({ id: goalIdSchema }).strict(),
  async handle(params, ctx) {
    return { deleted: await deleteGoal(requireAutonomyPath(ctx), params.id) };
  },
});

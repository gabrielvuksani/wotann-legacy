import { z } from "zod";

import { reviewGoalRun } from "../../autonomy/goals/store";
import { RpcInvalidParams } from "../errors";
import { goalRunIdSchema, requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

export const method = defineMethod({
  name: "goals.reviewRun",
  params: z.object({
    id: goalRunIdSchema,
  }).strict(),
  async handle(params, ctx) {
    const run = await reviewGoalRun(requireAutonomyPath(ctx), params.id, new Date().toISOString());
    if (run === null) throw new RpcInvalidParams(`unknown goal run: ${params.id}`);
    if (run.outcome !== "blocked" && run.outcome !== "failed") {
      throw new RpcInvalidParams(`goal run is not reviewable: ${params.id}`);
    }
    return { run };
  },
});

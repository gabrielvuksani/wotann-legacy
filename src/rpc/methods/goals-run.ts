import { randomUUID } from "node:crypto";
import { z } from "zod";

import { prepareGoalRun, preapprovedRecipeScopeForGoal } from "../../autonomy/goals/run";
import { findGoal, markGoalStarted } from "../../autonomy/goals/store";
import { readAutonomyState } from "../../autonomy/store";
import { RpcInvalidParams } from "../errors";
import { goalIdSchema, requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";
import { startTurn } from "../start-turn";

export const method = defineMethod({
  name: "goals.run",
  params: z.object({
    id: goalIdSchema,
    sessionId: z.string().min(1).max(128).optional(),
  }).strict(),
  async handle(params, ctx) {
    const path = requireAutonomyPath(ctx);
    const state = await readAutonomyState(path);
    const goal = await findGoal(path, params.id);
    if (goal === null) throw new RpcInvalidParams(`unknown goal: ${params.id}`);
    if (goal.status !== "active") throw new RpcInvalidParams(`goal is not active: ${params.id}`);
    if (goal.mode === "act" && state.settings.mode !== "on" && state.settings.mode !== "autopilot") {
      throw new RpcInvalidParams("world-acting goals require autonomy mode on or autopilot");
    }

    const sessionId = params.sessionId ?? `goal-${randomUUID()}`;
    const prepared = await prepareGoalRun(
      ctx.services,
      goal,
      sessionId,
      "rpc",
      undefined,
      await preapprovedRecipeScopeForGoal(ctx.services, goal),
    );
    const queued = ctx.turns.isActive(sessionId);
    const turnId = queued ? ctx.turns.enqueue(sessionId, prepared.prompt) : startTurn(ctx, sessionId, prepared.prompt);
    if (queued) ctx.turns.publish(sessionId, "queued", { turnId });
    await markGoalStarted(path, goal.id, new Date().toISOString(), sessionId, "rpc");
    return { accepted: true, queued, turnId, sessionId, goalId: goal.id };
  },
});

import { z } from "zod";

import { knownAppEventKeys, recordObservedAppEvents } from "../../autonomy/app-event-log";
import { goalCanRunWithSettings, runGoalDirect } from "../../autonomy/goals/run";
import { autopilotRunsRemaining } from "../../autonomy/scheduler";
import { mutateAutonomyState, readAutonomyState } from "../../autonomy/store";
import type { Json } from "../../shared/json";
import { requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  event: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(10).optional(),
}).strict();

/** Inject an observed app event into standing goals. This is the local event-ingestion point for future
 * Calendar/app/watchers; matching goals still use the existing autonomy mode and access gates. */
export const method = defineMethod({
  name: "goals.triggerEvent",
  params: paramsSchema,
  async handle(params, ctx) {
    const statePath = requireAutonomyPath(ctx);
    const state = await readAutonomyState(statePath);
    const event = params.event;
    const now = new Date();
    // Same durable dedup the scheduler uses: an event key that already triggered does not run
    // matching goals again on every identical call.
    if (knownAppEventKeys(state).has(event.trim())) {
      return { event, matched: 0, runs: [], alreadySeen: true };
    }
    await mutateAutonomyState(statePath, (current) => recordObservedAppEvents(current, [{ event }], now.toISOString()));
    const remaining = autopilotRunsRemaining(state, now);
    const limit = Math.max(0, Math.min(params.limit ?? 3, Number.isFinite(remaining) ? remaining : 3));
    const goals = state.goals.filter((goal) =>
      goal.trigger.kind === "app_event" &&
      goal.trigger.event === event &&
      goalCanRunWithSettings(goal, state.settings)
    ).slice(0, limit);
    const runs: Json[] = [];
    for (const goal of goals) {
      const result = await runGoalDirect({
        services: ctx.services,
        statePath,
        goal,
        now,
        nightBudget: state.settings.nightBudget,
        source: "trigger",
        triggerReason: `App event: ${event}`,
        autopilot: state.settings.mode === "autopilot",
      });
      runs.push({ goalId: result.goalId, sessionId: result.sessionId, ok: result.ok });
    }
    return { event, matched: goals.length, runs, alreadySeen: false };
  },
});

import { z } from "zod";

import type { AutonomyBriefing } from "../../autonomy/briefing";
import { makeAutonomyBriefing } from "../../autonomy/briefing";
import { readAutonomyState } from "../../autonomy/store";
import type { Json } from "../../shared/json";
import { requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

function briefingJson(briefing: AutonomyBriefing): Json {
  return {
    mode: briefing.mode,
    hourLocal: briefing.hourLocal,
    nightBudget: briefing.nightBudget,
    autopilotDailyLimit: briefing.autopilotDailyLimit,
    proactiveRunsToday: briefing.proactiveRunsToday,
    autopilotRunsRemaining: briefing.autopilotRunsRemaining,
    activeGoalCount: briefing.activeGoalCount,
    activeActGoalCount: briefing.activeActGoalCount,
    dueNow: briefing.dueNow.map((goal) => ({
      id: goal.id,
      title: goal.title,
      mode: goal.mode,
      cadence: goal.cadence,
      triggerKind: goal.triggerKind,
      triggerTitle: goal.triggerTitle,
      detail: goal.detail,
      reason: goal.reason,
    })),
    waitingOnEvents: briefing.waitingOnEvents.map((goal) => ({
      id: goal.id,
      title: goal.title,
      mode: goal.mode,
      cadence: goal.cadence,
      triggerKind: goal.triggerKind,
      triggerTitle: goal.triggerTitle,
      detail: goal.detail,
      reason: goal.reason,
    })),
    recentBlockedRuns: briefing.recentBlockedRuns.map((run) => ({
      id: run.id,
      goalId: run.goalId,
      goalTitle: run.goalTitle,
      sessionId: run.sessionId,
      mode: run.mode,
      source: run.source,
      outcome: run.outcome,
      note: run.note,
      ranAt: run.ranAt,
    })),
    recentAppEvents: briefing.recentAppEvents.map((event) => ({
      id: event.id,
      event: event.event,
      observedAt: event.observedAt,
      seenCount: event.seenCount,
    })),
  };
}

/** Return the daemon's current autonomy queue/cap briefing for review surfaces. */
export const method = defineMethod({
  name: "autonomy.briefing",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const state = await readAutonomyState(requireAutonomyPath(ctx));
    return {
      briefing: briefingJson(makeAutonomyBriefing(state, new Date(), ctx.services.workspaceRoot)),
    };
  },
});

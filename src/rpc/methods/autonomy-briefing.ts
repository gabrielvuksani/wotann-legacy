import { z } from "zod";

import type { AutonomyBriefing, AutonomyBriefingRecipeApproval } from "../../autonomy/briefing";
import { makeAutonomyBriefing } from "../../autonomy/briefing";
import { readAutonomyState } from "../../autonomy/store";
import { readRecipes } from "../../recipes/store";
import type { Json } from "../../shared/json";
import { requireAutonomyPath } from "../goal-methods";
import { defineMethod } from "../method";

async function preapprovedRecipes(path: string | undefined): Promise<ReadonlyMap<string, AutonomyBriefingRecipeApproval>> {
  if (path === undefined) return new Map();
  const approved = new Map<string, AutonomyBriefingRecipeApproval>();
  for (const recipe of await readRecipes(path)) {
    if (recipe.status !== "active" || recipe.preapprovedAt === null) continue;
    approved.set(recipe.id, {
      id: recipe.id,
      name: recipe.name,
      preapprovedAt: recipe.preapprovedAt,
    });
  }
  return approved;
}

function goalJson(goal: AutonomyBriefing["dueNow"][number]): Json {
  return {
    id: goal.id,
    title: goal.title,
    mode: goal.mode,
    cadence: goal.cadence,
    triggerKind: goal.triggerKind,
    triggerTitle: goal.triggerTitle,
    detail: goal.detail,
    reason: goal.reason,
    autopilotLane: goal.autopilotLane,
    queueLabel: goal.queueLabel,
    queueDetail: goal.queueDetail,
    recipeName: goal.recipeName,
    recipePreapprovedAt: goal.recipePreapprovedAt,
  };
}

function runJson(run: AutonomyBriefing["recentBlockedRuns"][number]): Json {
  return {
    id: run.id,
    goalId: run.goalId,
    goalTitle: run.goalTitle,
    sessionId: run.sessionId,
    mode: run.mode,
    source: run.source,
    outcome: run.outcome,
    note: run.note,
    ranAt: run.ranAt,
  };
}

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
    readyToRunCount: briefing.readyToRunCount,
    needsReviewCount: briefing.needsReviewCount,
    blockedReviewCount: briefing.blockedReviewCount,
    failedRunCount: briefing.failedRunCount,
    waitingCount: briefing.waitingCount,
    heldByLimitCount: briefing.heldByLimitCount,
    preapprovedRecipeCount: briefing.preapprovedRecipeCount,
    dueNow: briefing.dueNow.map(goalJson),
    heldByAutopilotLimit: briefing.heldByAutopilotLimit.map(goalJson),
    waitingOnEvents: briefing.waitingOnEvents.map(goalJson),
    recentReviewRuns: briefing.recentReviewRuns.map(runJson),
    recentFailedRuns: briefing.recentFailedRuns.map(runJson),
    recentBlockedRuns: briefing.recentBlockedRuns.map(runJson),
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
    const recipes = await preapprovedRecipes(ctx.services.recipesPath);
    return {
      briefing: briefingJson(makeAutonomyBriefing(state, new Date(), ctx.services.workspaceRoot, recipes)),
    };
  },
});

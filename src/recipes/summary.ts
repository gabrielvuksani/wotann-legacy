import type { Json } from "../shared/json";
import type { Recipe } from "./types";

export function recipeSummary(recipe: Recipe): Json {
  const recentRuns = recipe.runs.slice(0, 5).map((run) => ({
    sessionId: run.sessionId,
    ranAt: run.ranAt,
  }));
  return {
    id: recipe.id,
    name: recipe.name,
    description: recipe.description,
    status: recipe.status,
    sourceSessionId: recipe.sourceSessionId,
    stepCount: recipe.steps.length,
    stepsPreview: recipe.steps.slice(0, 4),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
    runCount: recipe.runCount,
    lastRunAt: recipe.lastRunAt,
    lastRunSessionId: recentRuns[0]?.sessionId ?? null,
    recentRuns,
    preapprovedAt: recipe.preapprovedAt,
  };
}

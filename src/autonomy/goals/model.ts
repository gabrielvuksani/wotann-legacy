import { randomUUID } from "node:crypto";

import type { AutonomyGoal, GoalCadence, GoalRunMode, GoalStatus } from "./types";

export interface GoalCreateInput {
  readonly title: string;
  readonly prompt: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
  readonly id?: string;
}

export interface GoalPatchInput {
  readonly title?: string;
  readonly prompt?: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function makeGoal(input: GoalCreateInput, now: string): AutonomyGoal {
  return {
    id: input.id ?? `goal_${randomUUID()}`,
    title: clean(input.title),
    prompt: input.prompt.trim(),
    status: input.status ?? "active",
    cadence: input.cadence ?? "daily",
    mode: input.mode ?? "prepare",
    projectId: input.projectId ?? null,
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
    lastSessionId: null,
    runCount: 0,
  };
}

export function goalById(goals: readonly AutonomyGoal[], id: string): AutonomyGoal | undefined {
  return goals.find((goal) => goal.id === id);
}

export function patchGoal(goal: AutonomyGoal, patch: GoalPatchInput, now: string): AutonomyGoal {
  return {
    ...goal,
    ...(patch.title !== undefined ? { title: clean(patch.title) } : {}),
    ...(patch.prompt !== undefined ? { prompt: patch.prompt.trim() } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.cadence !== undefined ? { cadence: patch.cadence } : {}),
    ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
    updatedAt: now,
  };
}

export function markGoalRun(goal: AutonomyGoal, now: string, sessionId: string): AutonomyGoal {
  return {
    ...goal,
    lastRunAt: now,
    lastSessionId: sessionId,
    runCount: goal.runCount + 1,
    updatedAt: now,
  };
}

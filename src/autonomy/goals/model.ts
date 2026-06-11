import { randomUUID } from "node:crypto";

import { goalTriggerSchema } from "./types";
import type {
  AutonomyGoal,
  AutonomyGoalRun,
  GoalCadence,
  GoalRunAccessLevel,
  GoalRunMode,
  GoalRunOutcome,
  GoalRunSource,
  GoalStatus,
  GoalTrigger,
  GoalTriggerInput,
} from "./types";

export const MAX_GOAL_RUN_RECORDS = 50;

export interface GoalCreateInput {
  readonly title: string;
  readonly prompt: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly trigger?: GoalTriggerInput;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
  readonly recipeId?: string | null;
  readonly id?: string;
}

export interface GoalPatchInput {
  readonly title?: string;
  readonly prompt?: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly trigger?: GoalTriggerInput;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
  readonly recipeId?: string | null;
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clipNote(text: string): string {
  return clean(text).slice(0, 500);
}

function normalizeTrigger(trigger: GoalTriggerInput | undefined): GoalTrigger {
  return goalTriggerSchema.parse(trigger ?? { kind: "schedule" });
}

export function makeGoal(input: GoalCreateInput, now: string): AutonomyGoal {
  return {
    id: input.id ?? `goal_${randomUUID()}`,
    title: clean(input.title),
    prompt: input.prompt.trim(),
    status: input.status ?? "active",
    cadence: input.cadence ?? "daily",
    trigger: normalizeTrigger(input.trigger),
    mode: input.mode ?? "prepare",
    projectId: input.projectId ?? null,
    recipeId: input.recipeId ?? null,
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
    ...(patch.trigger !== undefined ? { trigger: normalizeTrigger(patch.trigger) } : {}),
    ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
    ...(patch.recipeId !== undefined ? { recipeId: patch.recipeId } : {}),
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

export function makeGoalRunRecord(
  goal: AutonomyGoal,
  now: string,
  sessionId: string,
  source: GoalRunSource,
  accessLevel: GoalRunAccessLevel = goal.mode === "act" ? "full" : "read",
  resumedRunId: string | null = null,
): AutonomyGoalRun {
  return {
    id: `goalrun_${randomUUID()}`,
    goalId: goal.id,
    goalTitle: goal.title,
    sessionId,
    mode: goal.mode,
    cadence: goal.cadence,
    trigger: goal.trigger,
    source,
    accessLevel,
    resumedRunId,
    outcome: "running",
    finishedAt: null,
    note: "",
    ranAt: now,
    reviewedAt: null,
  };
}

export function finishGoalRunRecord(
  record: AutonomyGoalRun,
  outcome: GoalRunOutcome,
  finishedAt: string,
  note: string,
): AutonomyGoalRun {
  return {
    ...record,
    outcome,
    finishedAt,
    note: clipNote(note),
  };
}

export function reviewGoalRunRecord(record: AutonomyGoalRun, reviewedAt: string): AutonomyGoalRun {
  return {
    ...record,
    reviewedAt,
  };
}

export function prependGoalRunRecord(
  runs: readonly AutonomyGoalRun[],
  record: AutonomyGoalRun,
): AutonomyGoalRun[] {
  return [record, ...runs].slice(0, MAX_GOAL_RUN_RECORDS);
}

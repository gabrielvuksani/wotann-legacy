import { mutateAutonomyState, readAutonomyState } from "../store";
import {
  finishGoalRunRecord,
  goalById,
  makeGoal,
  makeGoalRunRecord,
  markGoalRun,
  patchGoal,
  prependGoalRunRecord,
  reviewGoalRunRecord,
} from "./model";
import type {
  AutonomyGoal,
  AutonomyGoalRun,
  GoalCadence,
  GoalRunAccessLevel,
  GoalRunMode,
  GoalRunOutcome,
  GoalRunSource,
  GoalStatus,
  GoalTriggerInput,
} from "./types";

export interface CreateGoalInput {
  readonly title: string;
  readonly prompt: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly trigger?: GoalTriggerInput;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
  readonly recipeId?: string | null;
}

export interface UpdateGoalInput {
  readonly title?: string;
  readonly prompt?: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly trigger?: GoalTriggerInput;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
  readonly recipeId?: string | null;
}

export async function listGoals(path: string): Promise<AutonomyGoal[]> {
  return (await readAutonomyState(path)).goals;
}

export async function listGoalRuns(
  path: string,
  input: { readonly goalId?: string; readonly limit?: number } = {},
): Promise<AutonomyGoalRun[]> {
  const state = await readAutonomyState(path);
  const filtered = input.goalId === undefined
    ? state.goalRuns
    : state.goalRuns.filter((run) => run.goalId === input.goalId);
  return filtered.slice(0, input.limit ?? 20);
}

export async function createGoal(path: string, input: CreateGoalInput, now: string): Promise<AutonomyGoal> {
  const goal = makeGoal(input, now);
  await mutateAutonomyState(path, (state) => ({ ...state, goals: [goal, ...state.goals] }));
  return goal;
}

export async function updateGoal(path: string, id: string, input: UpdateGoalInput, now: string): Promise<AutonomyGoal | null> {
  let updated: AutonomyGoal | undefined;
  await mutateAutonomyState(path, (state) => ({
    ...state,
    goals: state.goals.map((goal) => {
      if (goal.id !== id) return goal;
      updated = patchGoal(goal, input, now);
      return updated;
    }),
  }));
  return updated ?? null;
}

export async function deleteGoal(path: string, id: string): Promise<boolean> {
  let deleted = false;
  await mutateAutonomyState(path, (state) => {
    const goals = state.goals.filter((goal) => {
      const keep = goal.id !== id;
      if (!keep) deleted = true;
      return keep;
    });
    return { ...state, goals };
  });
  return deleted;
}

export async function markGoalStarted(
  path: string,
  id: string,
  now: string,
  sessionId: string,
  source: GoalRunSource,
  accessLevel?: GoalRunAccessLevel,
  resumedRunId: string | null = null,
): Promise<AutonomyGoal | null> {
  let updated: AutonomyGoal | undefined;
  await mutateAutonomyState(path, (state) => {
    let record: AutonomyGoalRun | undefined;
    const goals = state.goals.map((goal) => {
      if (goal.id !== id) return goal;
      record = makeGoalRunRecord(goal, now, sessionId, source, accessLevel, resumedRunId);
      updated = markGoalRun(goal, now, sessionId);
      return updated;
    });
    return {
      ...state,
      goals,
      goalRuns: record === undefined ? state.goalRuns : prependGoalRunRecord(state.goalRuns, record),
    };
  });
  return updated ?? null;
}

export async function finishGoalRun(
  path: string,
  input: {
    readonly goalId: string;
    readonly sessionId: string;
    readonly outcome: GoalRunOutcome;
    readonly finishedAt: string;
    readonly note: string;
    readonly pauseGoal?: boolean;
  },
): Promise<void> {
  await mutateAutonomyState(path, (state) => ({
    ...state,
    goals: state.goals.map((goal) => {
      if (goal.id !== input.goalId || input.pauseGoal !== true) return goal;
      return { ...goal, status: "paused", updatedAt: input.finishedAt };
    }),
    goalRuns: state.goalRuns.map((run) => {
      if (run.goalId !== input.goalId || run.sessionId !== input.sessionId) return run;
      return finishGoalRunRecord(run, input.outcome, input.finishedAt, input.note);
    }),
  }));
}

export async function reviewGoalRun(path: string, id: string, reviewedAt: string): Promise<AutonomyGoalRun | null> {
  let reviewed: AutonomyGoalRun | undefined;
  await mutateAutonomyState(path, (state) => ({
    ...state,
    goalRuns: state.goalRuns.map((run) => {
      if (run.id !== id) return run;
      if (run.outcome !== "blocked" && run.outcome !== "failed") {
        reviewed = run;
        return run;
      }
      if (run.reviewedAt !== null) {
        reviewed = run;
        return run;
      }
      reviewed = reviewGoalRunRecord(run, reviewedAt);
      return reviewed;
    }),
  }));
  return reviewed ?? null;
}

export async function recoverInterruptedGoalRuns(
  path: string,
  now: string,
  opts: { readonly note?: string; readonly startedBefore?: string } = {},
): Promise<number> {
  const note =
    opts.note ??
    "Interrupted before completion. Review the conversation, then resume the goal if it is still useful.";
  let recovered = 0;
  await mutateAutonomyState(path, (state) => {
    const interruptedGoalIds = new Set<string>();
    const goalRuns = state.goalRuns.map((run) => {
      if (run.outcome !== "running") return run;
      // A run started THIS boot (e.g. over RPC moments after startup) is live, not a crash
      // leftover - blank-pausing it would park healthy in-flight work. ISO strings order lexically.
      if (opts.startedBefore !== undefined && run.ranAt >= opts.startedBefore) return run;
      recovered += 1;
      interruptedGoalIds.add(run.goalId);
      return finishGoalRunRecord(run, "blocked", now, note);
    });
    if (recovered === 0) return state;
    const goals = state.goals.map((goal) => {
      if (!interruptedGoalIds.has(goal.id)) return goal;
      return { ...goal, status: "paused" as const, updatedAt: now };
    });
    return { ...state, goals, goalRuns };
  });
  return recovered;
}

export async function findGoal(path: string, id: string): Promise<AutonomyGoal | null> {
  return goalById(await listGoals(path), id) ?? null;
}

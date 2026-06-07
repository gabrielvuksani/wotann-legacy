import { mutateAutonomyState, readAutonomyState } from "../store";
import { goalById, makeGoal, markGoalRun, patchGoal } from "./model";
import type { AutonomyGoal, GoalCadence, GoalRunMode, GoalStatus } from "./types";

export interface CreateGoalInput {
  readonly title: string;
  readonly prompt: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
}

export interface UpdateGoalInput {
  readonly title?: string;
  readonly prompt?: string;
  readonly status?: GoalStatus;
  readonly cadence?: GoalCadence;
  readonly mode?: GoalRunMode;
  readonly projectId?: string | null;
}

export async function listGoals(path: string): Promise<AutonomyGoal[]> {
  return (await readAutonomyState(path)).goals;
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

export async function markGoalStarted(path: string, id: string, now: string, sessionId: string): Promise<AutonomyGoal | null> {
  let updated: AutonomyGoal | undefined;
  await mutateAutonomyState(path, (state) => ({
    ...state,
    goals: state.goals.map((goal) => {
      if (goal.id !== id) return goal;
      updated = markGoalRun(goal, now, sessionId);
      return updated;
    }),
  }));
  return updated ?? null;
}

export async function findGoal(path: string, id: string): Promise<AutonomyGoal | null> {
  return goalById(await listGoals(path), id) ?? null;
}

import { randomUUID } from "node:crypto";

import { ACCESS_SET } from "../../access/level";
import { PROJECT_ASSIGNED } from "../../projects/assignment";
import { runTurn } from "../../runtime/driver";
import type { RuntimeServices } from "../../runtime/services";
import { appendEvent } from "../../sessions/store";
import type { AutonomySettings } from "../store";
import { markGoalStarted } from "./store";
import type { AutonomyGoal } from "./types";

export type GoalRunSource = "scheduler" | "rpc";

export interface PreparedGoalRun {
  readonly sessionId: string;
  readonly prompt: string;
}

export interface DirectGoalRunResult {
  readonly sessionId: string;
  readonly goalId: string;
  readonly ok: boolean;
}

function safeSegment(text: string): string {
  const cleaned = text.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 40) || "goal";
}

export function goalPrompt(goal: AutonomyGoal): string {
  return (
    `Continue this standing goal: ${goal.title}\n\n` +
    `${goal.prompt}\n\n` +
    "Work within the current access level. If you are in prepare mode, produce useful research, " +
    "planning, drafts, or next-step recommendations without taking irreversible action."
  );
}

export function goalCanRunWithSettings(goal: AutonomyGoal, settings: AutonomySettings): boolean {
  if (goal.status !== "active") return false;
  if (goal.mode === "act") return settings.mode === "on";
  return settings.mode !== "off";
}

export async function prepareGoalRun(
  services: RuntimeServices,
  goal: AutonomyGoal,
  sessionId: string,
  source: GoalRunSource,
): Promise<PreparedGoalRun> {
  if (goal.projectId !== null) {
    await appendEvent(services.sessionsDir, sessionId, {
      kind: PROJECT_ASSIGNED,
      data: { projectId: goal.projectId },
    });
  }
  await appendEvent(services.sessionsDir, sessionId, {
    kind: ACCESS_SET,
    data: { level: goal.mode === "act" ? "full" : "read" },
  });
  await appendEvent(services.sessionsDir, sessionId, {
    kind: "goal_run",
    data: {
      goalId: goal.id,
      title: goal.title,
      mode: goal.mode,
      cadence: goal.cadence,
      source,
    },
  });
  return { sessionId, prompt: goalPrompt(goal) };
}

export async function runGoalDirect(input: {
  readonly services: RuntimeServices;
  readonly statePath: string;
  readonly goal: AutonomyGoal;
  readonly now: Date;
  readonly nightBudget: number;
  readonly source: "scheduler";
}): Promise<DirectGoalRunResult> {
  const sessionId = `goal-${input.now.toISOString().slice(0, 10)}-${safeSegment(input.goal.id)}-${randomUUID()}`;
  const prepared = await prepareGoalRun(input.services, input.goal, sessionId, input.source);
  await markGoalStarted(input.statePath, input.goal.id, input.now.toISOString(), sessionId);
  const result = await runTurn(
    {
      ...input.services,
      approve: () => false,
      askUser: undefined,
      maxModelCalls: Math.max(1, Math.min(input.services.maxModelCalls ?? 8, input.nightBudget)),
    },
    sessionId,
    prepared.prompt,
  );
  return { sessionId, goalId: input.goal.id, ok: result.ok };
}

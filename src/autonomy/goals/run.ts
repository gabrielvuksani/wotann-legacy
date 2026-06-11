import { randomUUID } from "node:crypto";

import { ACCESS_SET, type PreapprovedRecipeScope } from "../../access/level";
import { PROJECT_ASSIGNED } from "../../projects/assignment";
import { recipeById } from "../../recipes/model";
import { readRecipes } from "../../recipes/store";
import { runTurn } from "../../runtime/driver";
import type { RuntimeServices } from "../../runtime/services";
import { appendEvent } from "../../sessions/store";
import type { AutonomySettings } from "../store";
import { finishGoalRun, markGoalStarted } from "./store";
import type { AutonomyGoal, GoalRunAccessLevel, GoalRunOutcome, GoalRunSource } from "./types";

export interface PreparedGoalRun {
  readonly sessionId: string;
  readonly prompt: string;
}

export interface GoalResumeContext {
  readonly runId: string;
  readonly sessionId: string;
  readonly outcome: GoalRunOutcome;
  readonly ranAt: string;
  readonly finishedAt: string | null;
  readonly note: string;
}

export interface GoalPromptContext {
  readonly triggerReason?: string;
  readonly resume?: GoalResumeContext;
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

export function goalPrompt(goal: AutonomyGoal, context: GoalPromptContext = {}): string {
  const trigger = context.triggerReason === undefined ? "" : `Trigger: ${context.triggerReason}\n\n`;
  const resume = context.resume === undefined
    ? ""
    : (
        "Resume context:\n" +
        `Previous run: ${context.resume.outcome} (${context.resume.runId})\n` +
        `Previous session: ${context.resume.sessionId}\n` +
        `Previous ran at: ${context.resume.ranAt}\n` +
        (context.resume.finishedAt === null ? "" : `Previous finished at: ${context.resume.finishedAt}\n`) +
        `Previous note: ${context.resume.note.trim() || "No note recorded."}\n\n` +
        "Continue from that blocker instead of restarting from scratch. Inspect the previous conversation if useful, " +
        "avoid repeating completed work, and stop cleanly if the same blocker still needs the user.\n\n"
      );
  return (
    `Continue this standing goal: ${goal.title}\n\n` +
    trigger +
    resume +
    `${goal.prompt}\n\n` +
    "Work within the current access level. If you are in prepare mode, produce useful research, " +
    "planning, drafts, or next-step recommendations without taking irreversible action."
  );
}

export function goalCanRunWithSettings(goal: AutonomyGoal, settings: AutonomySettings): boolean {
  if (goal.status !== "active") return false;
  if (goal.mode === "act") return settings.mode === "on" || settings.mode === "autopilot";
  return settings.mode !== "off";
}

export function accessLevelForGoalRun(goal: AutonomyGoal, autopilot = false): GoalRunAccessLevel {
  if (goal.mode !== "act") return "read";
  return autopilot ? "autopilot" : "full";
}

function outcomeForTurn(result: { readonly ok: boolean; readonly stopped?: boolean; readonly errorKind?: string }): GoalRunOutcome {
  if (result.ok) return "completed";
  if (result.errorKind !== undefined) return "failed";
  return "blocked";
}

export async function prepareGoalRun(
  services: RuntimeServices,
  goal: AutonomyGoal,
  sessionId: string,
  source: GoalRunSource,
  accessLevel: GoalRunAccessLevel = accessLevelForGoalRun(goal),
  preapprovedRecipe: PreapprovedRecipeScope | null = null,
  context: GoalPromptContext = {},
): Promise<PreparedGoalRun> {
  if (goal.projectId !== null) {
    await appendEvent(services.sessionsDir, sessionId, {
      kind: PROJECT_ASSIGNED,
      data: { projectId: goal.projectId },
    });
  }
  await appendEvent(services.sessionsDir, sessionId, {
    kind: ACCESS_SET,
    data: { level: accessLevel },
  });
  await appendEvent(services.sessionsDir, sessionId, {
    kind: "goal_run",
    data: {
      goalId: goal.id,
      title: goal.title,
      mode: goal.mode,
      cadence: goal.cadence,
      trigger: goal.trigger,
      source,
      ...(context.resume !== undefined
        ? {
            resumedRunId: context.resume.runId,
            resumeSessionId: context.resume.sessionId,
            resumeOutcome: context.resume.outcome,
            resumeNote: context.resume.note,
          }
        : {}),
      ...(preapprovedRecipe !== null
        ? {
            recipeId: preapprovedRecipe.recipeId,
            recipeName: preapprovedRecipe.recipeName,
            recipePreapprovedAt: preapprovedRecipe.preapprovedAt,
          }
        : {}),
    },
  });
  return { sessionId, prompt: goalPrompt(goal, context) };
}

export async function preapprovedRecipeScopeForGoal(services: RuntimeServices, goal: AutonomyGoal): Promise<PreapprovedRecipeScope | null> {
  if (goal.recipeId === null || services.recipesPath === undefined) return null;
  const recipe = recipeById(await readRecipes(services.recipesPath), goal.recipeId);
  if (recipe === undefined || recipe.status !== "active" || recipe.preapprovedAt === null) return null;
  return {
    recipeId: recipe.id,
    recipeName: recipe.name,
    preapprovedAt: recipe.preapprovedAt,
  };
}

export async function runGoalDirect(input: {
  readonly services: RuntimeServices;
  readonly statePath: string;
  readonly goal: AutonomyGoal;
  readonly now: Date;
  readonly nightBudget: number;
  readonly source: Exclude<GoalRunSource, "rpc">;
  readonly triggerReason?: string;
  readonly autopilot?: boolean;
}): Promise<DirectGoalRunResult> {
  const sessionId = `goal-${input.now.toISOString().slice(0, 10)}-${safeSegment(input.goal.id)}-${randomUUID()}`;
  const accessLevel = accessLevelForGoalRun(input.goal, input.autopilot === true);
  const preapprovedRecipe = await preapprovedRecipeScopeForGoal(input.services, input.goal);
  const prepared = await prepareGoalRun(
    input.services,
    input.goal,
    sessionId,
    input.source,
    accessLevel,
    preapprovedRecipe,
    input.triggerReason === undefined ? {} : { triggerReason: input.triggerReason },
  );
  await markGoalStarted(input.statePath, input.goal.id, input.now.toISOString(), sessionId, input.source, accessLevel);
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
  const outcome = outcomeForTurn(result);
  await finishGoalRun(input.statePath, {
    goalId: input.goal.id,
    sessionId,
    outcome,
    finishedAt: new Date().toISOString(),
    note: result.reply,
    pauseGoal: outcome !== "completed",
  });
  return { sessionId, goalId: input.goal.id, ok: result.ok };
}

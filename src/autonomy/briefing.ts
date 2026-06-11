import { goalCanRunWithSettings } from "./goals/run";
import type { AutonomyGoal, AutonomyGoalRun } from "./goals/types";
import type { AppEventRecord } from "./store";
import {
  autopilotRunsRemaining,
  goalDueToRun,
  proactiveRunsOnDay,
} from "./scheduler";
import type { AutonomyState } from "./store";

const MAX_BRIEFING_GOALS = 3;
const MAX_BRIEFING_RUNS = 4;
const MAX_BRIEFING_APP_EVENTS = 8;

export interface AutonomyBriefingRecipeApproval {
  readonly id: string;
  readonly name: string;
  readonly preapprovedAt: string;
}

export type AutonomyBriefingGoalLane = "prepare" | "preapproved_recipe" | "limited_act";

export interface AutonomyBriefingGoal {
  readonly id: string;
  readonly title: string;
  readonly mode: string;
  readonly cadence: string;
  readonly triggerKind: string;
  readonly triggerTitle: string;
  readonly detail: string;
  readonly reason: string;
  readonly autopilotLane: AutonomyBriefingGoalLane;
  readonly queueLabel: string;
  readonly queueDetail: string;
  readonly recipeName: string | null;
  readonly recipePreapprovedAt: string | null;
}

export interface AutonomyBriefingRun {
  readonly id: string;
  readonly goalId: string;
  readonly goalTitle: string;
  readonly sessionId: string;
  readonly mode: string;
  readonly source: string;
  readonly resumedRunId: string | null;
  readonly outcome: string;
  readonly note: string;
  readonly ranAt: string;
  readonly reviewedAt: string | null;
}

export interface AutonomyBriefingAppEvent {
  readonly id: string;
  readonly event: string;
  readonly observedAt: string;
  readonly seenCount: number;
}

export interface AutonomyBriefing {
  readonly mode: string;
  readonly hourLocal: number;
  readonly nightBudget: number;
  readonly autopilotDailyLimit: number;
  readonly proactiveRunsToday: number;
  readonly autopilotRunsRemaining: number | null;
  readonly activeGoalCount: number;
  readonly activeActGoalCount: number;
  readonly readyToRunCount: number;
  readonly needsReviewCount: number;
  readonly blockedReviewCount: number;
  readonly failedRunCount: number;
  readonly waitingCount: number;
  readonly heldByLimitCount: number;
  readonly preapprovedRecipeCount: number;
  readonly dueNow: readonly AutonomyBriefingGoal[];
  readonly heldByAutopilotLimit: readonly AutonomyBriefingGoal[];
  readonly waitingOnEvents: readonly AutonomyBriefingGoal[];
  readonly recentReviewRuns: readonly AutonomyBriefingRun[];
  readonly recentFailedRuns: readonly AutonomyBriefingRun[];
  readonly recentBlockedRuns: readonly AutonomyBriefingRun[];
  readonly recentAppEvents: readonly AutonomyBriefingAppEvent[];
}

type RecipeApprovalLookup = ReadonlyMap<string, AutonomyBriefingRecipeApproval>;

function cadenceTitle(cadence: string): string {
  switch (cadence) {
    case "manual": return "Manual";
    case "weekdays": return "Weekdays";
    case "weekends": return "Weekends";
    case "weekly": return "Weekly";
    default: return "Daily";
  }
}

function hourLabel(hour: number): string {
  const suffix = hour < 12 ? "AM" : "PM";
  const face = hour % 12 === 0 ? 12 : hour % 12;
  return `${face}:00 ${suffix}`;
}

function triggerKind(goal: AutonomyGoal): string {
  return goal.trigger.kind;
}

function triggerTitle(goal: AutonomyGoal): string {
  switch (goal.trigger.kind) {
    case "file_change":
      return "File changes";
    case "app_event":
      return "App event";
    case "schedule":
      return cadenceTitle(goal.cadence);
  }
}

function triggerDetail(goal: AutonomyGoal, hourLocal: number): string {
  switch (goal.trigger.kind) {
    case "file_change":
      return `File changes: ${goal.trigger.path}`;
    case "app_event":
      return `App event: ${goal.trigger.event}`;
    case "schedule":
      return `${cadenceTitle(goal.cadence)} at ${hourLabel(hourLocal)}`;
  }
}

function triggerReason(goal: AutonomyGoal, hourLocal: number): string {
  switch (goal.trigger.kind) {
    case "file_change":
      return `Changed and settled: ${goal.trigger.path}`;
    case "app_event":
      return `Waiting for ${goal.trigger.event}`;
    case "schedule":
      return `${cadenceTitle(goal.cadence)} schedule is due`;
  }
}

function approvedRecipeForGoal(
  goal: AutonomyGoal,
  approvals: RecipeApprovalLookup,
): AutonomyBriefingRecipeApproval | null {
  return goal.recipeId === null ? null : approvals.get(goal.recipeId) ?? null;
}

function autopilotLane(goal: AutonomyGoal, recipe: AutonomyBriefingRecipeApproval | null): AutonomyBriefingGoalLane {
  if (goal.mode !== "act") return "prepare";
  return recipe === null ? "limited_act" : "preapproved_recipe";
}

function queueLabel(lane: AutonomyBriefingGoalLane): string {
  switch (lane) {
    case "prepare": return "Ready";
    case "preapproved_recipe": return "Approved recipe";
    case "limited_act": return "Review boundary";
  }
}

function queueDetail(
  lane: AutonomyBriefingGoalLane,
  recipe: AutonomyBriefingRecipeApproval | null,
): string {
  switch (lane) {
    case "prepare":
      return "Runs read-only and cannot change the world.";
    case "preapproved_recipe":
      return `Can act through ${recipe?.name ?? "a pre-approved recipe"}; high-risk steps still stop.`;
    case "limited_act":
      return "Can start in Autopilot; external commits and high-stakes steps park for review.";
  }
}

function briefingGoal(
  goal: AutonomyGoal,
  hourLocal: number,
  approvals: RecipeApprovalLookup,
): AutonomyBriefingGoal {
  const recipe = approvedRecipeForGoal(goal, approvals);
  const lane = autopilotLane(goal, recipe);
  return {
    id: goal.id,
    title: goal.title,
    mode: goal.mode,
    cadence: goal.cadence,
    triggerKind: triggerKind(goal),
    triggerTitle: triggerTitle(goal),
    detail: triggerDetail(goal, hourLocal),
    reason: triggerReason(goal, hourLocal),
    autopilotLane: lane,
    queueLabel: queueLabel(lane),
    queueDetail: queueDetail(lane, recipe),
    recipeName: recipe?.name ?? null,
    recipePreapprovedAt: recipe?.preapprovedAt ?? null,
  };
}

function briefingRun(run: AutonomyGoalRun): AutonomyBriefingRun {
  return {
    id: run.id,
    goalId: run.goalId,
    goalTitle: run.goalTitle,
    sessionId: run.sessionId,
    mode: run.mode,
    source: run.source,
    resumedRunId: run.resumedRunId,
    outcome: run.outcome,
    note: run.note,
    ranAt: run.ranAt,
    reviewedAt: run.reviewedAt,
  };
}

function briefingAppEvent(event: AppEventRecord): AutonomyBriefingAppEvent {
  return {
    id: event.id,
    event: event.event,
    observedAt: event.observedAt,
    seenCount: event.seenCount,
  };
}

function capDueGoals(goals: readonly AutonomyGoal[], remaining: number): readonly AutonomyGoal[] {
  if (!Number.isFinite(remaining)) return goals.slice(0, MAX_BRIEFING_GOALS);
  return goals.slice(0, Math.max(0, Math.min(MAX_BRIEFING_GOALS, remaining)));
}

/** Build the inspectable autonomy queue that native clients show before trusting scheduled work. */
export function makeAutonomyBriefing(
  state: AutonomyState,
  now: Date,
  workspaceRoot?: string,
  preapprovedRecipes: RecipeApprovalLookup = new Map(),
): AutonomyBriefing {
  const proactiveToday = proactiveRunsOnDay(state, now);
  const remaining = autopilotRunsRemaining(state, now);
  const activeGoals = state.goals.filter((goal) => goal.status === "active");
  const eligibleGoals = activeGoals.filter((goal) => goalCanRunWithSettings(goal, state.settings));
  const allDueGoals = eligibleGoals.filter((goal) =>
    goal.trigger.kind !== "app_event" &&
    goalDueToRun(now, goal, state.settings.hourLocal, workspaceRoot)
  );
  const dueGoals = capDueGoals(allDueGoals, remaining);
  const heldByAutopilotLimit = Number.isFinite(remaining)
    ? allDueGoals.slice(dueGoals.length, dueGoals.length + MAX_BRIEFING_GOALS)
    : [];
  const waitingOnEvents = eligibleGoals
    .filter((goal) => goal.trigger.kind === "app_event")
    .slice(0, MAX_BRIEFING_GOALS);
  const recentReviewRuns = state.goalRuns
    .filter((run) => run.outcome === "blocked" && run.reviewedAt === null)
    .slice(0, MAX_BRIEFING_RUNS)
    .map(briefingRun);
  const recentFailedRuns = state.goalRuns
    .filter((run) => run.outcome === "failed" && run.reviewedAt === null)
    .slice(0, MAX_BRIEFING_RUNS)
    .map(briefingRun);
  const recentBlockedRuns = state.goalRuns
    .filter((run) => (run.outcome === "blocked" || run.outcome === "failed") && run.reviewedAt === null)
    .slice(0, MAX_BRIEFING_RUNS)
    .map(briefingRun);
  // Only fresh parked/failed runs count toward queue pressure; the lists keep older ones as history,
  // but a blocked or failed run from days ago is not a pending review item forever.
  const reviewCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const freshBlockedCount = recentReviewRuns.filter((run) => run.ranAt >= reviewCutoff).length;
  const freshFailedCount = recentFailedRuns.filter((run) => run.ranAt >= reviewCutoff).length;
  const recentAppEvents = state.appEvents
    .slice(0, MAX_BRIEFING_APP_EVENTS)
    .map(briefingAppEvent);
  const dueNow = dueGoals.map((goal) => briefingGoal(goal, state.settings.hourLocal, preapprovedRecipes));
  const held = heldByAutopilotLimit.map((goal) => briefingGoal(goal, state.settings.hourLocal, preapprovedRecipes));
  const waiting = waitingOnEvents.map((goal) => briefingGoal(goal, state.settings.hourLocal, preapprovedRecipes));
  const limitedActCount = dueNow.filter((goal) => goal.autopilotLane === "limited_act").length;

  return {
    mode: state.settings.mode,
    hourLocal: state.settings.hourLocal,
    nightBudget: state.settings.nightBudget,
    autopilotDailyLimit: state.settings.autopilotDailyLimit,
    proactiveRunsToday: proactiveToday,
    autopilotRunsRemaining: Number.isFinite(remaining) ? remaining : null,
    activeGoalCount: activeGoals.length,
    activeActGoalCount: activeGoals.filter((goal) => goal.mode === "act").length,
    readyToRunCount: dueNow.length - limitedActCount,
    needsReviewCount: freshBlockedCount + limitedActCount,
    blockedReviewCount: freshBlockedCount,
    failedRunCount: freshFailedCount,
    waitingCount: waiting.length,
    heldByLimitCount: held.length,
    preapprovedRecipeCount: dueNow.filter((goal) => goal.autopilotLane === "preapproved_recipe").length,
    dueNow,
    heldByAutopilotLimit: held,
    waitingOnEvents: waiting,
    recentReviewRuns,
    recentFailedRuns,
    recentBlockedRuns,
    recentAppEvents,
  };
}

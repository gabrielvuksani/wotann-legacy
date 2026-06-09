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

export interface AutonomyBriefingGoal {
  readonly id: string;
  readonly title: string;
  readonly mode: string;
  readonly cadence: string;
  readonly triggerKind: string;
  readonly triggerTitle: string;
  readonly detail: string;
  readonly reason: string;
}

export interface AutonomyBriefingRun {
  readonly id: string;
  readonly goalId: string;
  readonly goalTitle: string;
  readonly sessionId: string;
  readonly mode: string;
  readonly source: string;
  readonly outcome: string;
  readonly note: string;
  readonly ranAt: string;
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
  readonly dueNow: readonly AutonomyBriefingGoal[];
  readonly waitingOnEvents: readonly AutonomyBriefingGoal[];
  readonly recentBlockedRuns: readonly AutonomyBriefingRun[];
  readonly recentAppEvents: readonly AutonomyBriefingAppEvent[];
}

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

function briefingGoal(goal: AutonomyGoal, hourLocal: number): AutonomyBriefingGoal {
  return {
    id: goal.id,
    title: goal.title,
    mode: goal.mode,
    cadence: goal.cadence,
    triggerKind: triggerKind(goal),
    triggerTitle: triggerTitle(goal),
    detail: triggerDetail(goal, hourLocal),
    reason: triggerReason(goal, hourLocal),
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
    outcome: run.outcome,
    note: run.note,
    ranAt: run.ranAt,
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
): AutonomyBriefing {
  const proactiveToday = proactiveRunsOnDay(state, now);
  const remaining = autopilotRunsRemaining(state, now);
  const activeGoals = state.goals.filter((goal) => goal.status === "active");
  const eligibleGoals = activeGoals.filter((goal) => goalCanRunWithSettings(goal, state.settings));
  const dueGoals = capDueGoals(eligibleGoals.filter((goal) =>
    goal.trigger.kind !== "app_event" &&
    goalDueToRun(now, goal, state.settings.hourLocal, workspaceRoot)
  ), remaining);
  const waitingOnEvents = eligibleGoals
    .filter((goal) => goal.trigger.kind === "app_event")
    .slice(0, MAX_BRIEFING_GOALS);
  const recentBlockedRuns = state.goalRuns
    .filter((run) => run.outcome === "blocked" || run.outcome === "failed")
    .slice(0, MAX_BRIEFING_RUNS)
    .map(briefingRun);
  const recentAppEvents = state.appEvents
    .slice(0, MAX_BRIEFING_APP_EVENTS)
    .map(briefingAppEvent);

  return {
    mode: state.settings.mode,
    hourLocal: state.settings.hourLocal,
    nightBudget: state.settings.nightBudget,
    autopilotDailyLimit: state.settings.autopilotDailyLimit,
    proactiveRunsToday: proactiveToday,
    autopilotRunsRemaining: Number.isFinite(remaining) ? remaining : null,
    activeGoalCount: activeGoals.length,
    activeActGoalCount: activeGoals.filter((goal) => goal.mode === "act").length,
    dueNow: dueGoals.map((goal) => briefingGoal(goal, state.settings.hourLocal)),
    waitingOnEvents: waitingOnEvents.map((goal) => briefingGoal(goal, state.settings.hourLocal)),
    recentBlockedRuns,
    recentAppEvents,
  };
}

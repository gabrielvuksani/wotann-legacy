import { statSync } from "node:fs";

import type { RuntimeServices } from "../runtime/services";
import { confinePath } from "../tools/guards/path-confinement";
import { readAutonomyState } from "./store";
import { runNightlyJournal } from "./journal";
import { runSelfImprovement } from "./self-improve";
import { goalCanRunWithSettings, runGoalDirect } from "./goals/run";
import { recoverInterruptedGoalRuns } from "./goals/store";
import type { AutonomyGoal, GoalRunSource } from "./goals/types";

const MAX_GOALS_PER_TICK = 3;

export interface JournalSchedulerOptions {
  readonly services: RuntimeServices;
  readonly statePath: string;
  readonly intervalMs?: number;
  readonly now?: () => Date;
}

export interface RunningJournalScheduler {
  stop(): void;
}

function scheduledAt(now: Date, hourLocal: number): Date {
  const scheduled = new Date(now);
  scheduled.setHours(hourLocal, 0, 0, 0);
  return scheduled;
}

export function dueToRun(now: Date, lastRunAt: string | null, hourLocal: number): boolean {
  const scheduled = scheduledAt(now, hourLocal);
  if (now < scheduled) return false;
  if (lastRunAt === null) return true;
  const last = new Date(lastRunAt);
  if (Number.isNaN(last.getTime())) return true;
  return last < scheduled;
}

function localDayOfWeek(iso: string): number | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.getDay();
}

function dateMs(iso: string | null): number {
  if (iso === null) return Number.NaN;
  const date = new Date(iso);
  return date.getTime();
}

export function fileChangeDueToRun(now: Date, goal: AutonomyGoal, workspaceRoot: string): boolean {
  if (goal.trigger.kind !== "file_change") return false;
  let target: string;
  try {
    target = confinePath(workspaceRoot, goal.trigger.path);
  } catch {
    return false;
  }
  let mtimeMs: number;
  try {
    mtimeMs = statSync(target).mtimeMs;
  } catch {
    return false;
  }
  const baseline = dateMs(goal.lastRunAt) || dateMs(goal.createdAt);
  if (!Number.isFinite(baseline) || mtimeMs <= baseline) return false;
  const settledForMs = now.getTime() - mtimeMs;
  return settledForMs >= goal.trigger.settleSeconds * 1000;
}

export function goalDueToRun(now: Date, goal: AutonomyGoal, hourLocal: number, workspaceRoot?: string): boolean {
  if (goal.trigger.kind === "file_change") {
    return workspaceRoot === undefined ? false : fileChangeDueToRun(now, goal, workspaceRoot);
  }
  if (goal.trigger.kind === "app_event") return false;
  switch (goal.cadence) {
    case "manual":
      return false;
    case "daily":
      return dueToRun(now, goal.lastRunAt, hourLocal);
    case "weekdays": {
      const day = now.getDay();
      return day >= 1 && day <= 5 && dueToRun(now, goal.lastRunAt, hourLocal);
    }
    case "weekends": {
      const day = now.getDay();
      return (day === 0 || day === 6) && dueToRun(now, goal.lastRunAt, hourLocal);
    }
    case "weekly": {
      const createdDay = localDayOfWeek(goal.createdAt);
      return createdDay !== null && now.getDay() === createdDay && dueToRun(now, goal.lastRunAt, hourLocal);
    }
  }
}

function goalRunSource(goal: AutonomyGoal): Exclude<GoalRunSource, "rpc"> {
  return goal.trigger.kind === "schedule" ? "scheduler" : "trigger";
}

function triggerReason(goal: AutonomyGoal): string | undefined {
  switch (goal.trigger.kind) {
    case "schedule":
      return undefined;
    case "file_change":
      return `File changed: ${goal.trigger.path}`;
    case "app_event":
      return `App event: ${goal.trigger.event}`;
  }
}

export function startJournalScheduler(options: JournalSchedulerOptions): RunningJournalScheduler {
  const now = options.now ?? (() => new Date());
  let running = false;
  let recoveredInterruptedRuns = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const startedAt = now();
      if (!recoveredInterruptedRuns) {
        recoveredInterruptedRuns = true;
        await recoverInterruptedGoalRuns(options.statePath, startedAt.toISOString());
      }
      const state = await readAutonomyState(options.statePath);
      if (state.settings.mode === "off") return;
      const journalDue = dueToRun(startedAt, state.lastJournalRunAt, state.settings.hourLocal);
      if (journalDue) {
        await runNightlyJournal({
          services: options.services,
          statePath: options.statePath,
          now: startedAt,
          nightBudget: state.settings.nightBudget,
        });
      }
      const updated = journalDue ? await readAutonomyState(options.statePath) : state;
      if (updated.settings.mode === "on" && dueToRun(startedAt, updated.lastSelfImprovementRunAt, updated.settings.hourLocal)) {
        await runSelfImprovement({
          services: options.services,
          statePath: options.statePath,
          now: startedAt,
          nightBudget: updated.settings.nightBudget,
        });
      }
      const latest = await readAutonomyState(options.statePath);
      const dueGoals = latest.goals.filter((goal) =>
        goalCanRunWithSettings(goal, latest.settings) &&
        goalDueToRun(startedAt, goal, latest.settings.hourLocal, options.services.workspaceRoot)
      ).slice(0, MAX_GOALS_PER_TICK);
      for (const goal of dueGoals) {
        await runGoalDirect({
          services: options.services,
          statePath: options.statePath,
          goal,
          now: startedAt,
          nightBudget: latest.settings.nightBudget,
          source: goalRunSource(goal),
          triggerReason: triggerReason(goal),
        });
      }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => {
    void run().catch((err) => console.error("nightly journal failed", err));
  }, options.intervalMs ?? 15 * 60 * 1000);
  timer.unref?.();
  void run().catch((err) => console.error("nightly journal failed", err));
  return { stop: () => clearInterval(timer) };
}

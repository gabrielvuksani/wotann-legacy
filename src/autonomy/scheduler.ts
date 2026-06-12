import { statSync } from "node:fs";

import type { RuntimeServices } from "../runtime/services";
import { createModelCallBudget } from "../runtime/services";
import { memoryPrivacyAllowsWrite } from "../memory/privacy";
import { confinePath } from "../tools/guards/path-confinement";
import { knownAppEventKeys, recordObservedAppEvents } from "./app-event-log";
import { mutateAutonomyState, readAutonomyState } from "./store";
import type { AutonomyState } from "./store";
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
  readonly appEventProducers?: readonly AppEventProducer[];
}

export interface RunningJournalScheduler {
  stop(): void;
}

export interface ObservedAppEvent {
  readonly event: string;
  readonly id?: string;
}

export type AppEventProducer = (now: Date) => Promise<readonly ObservedAppEvent[]>;

function scheduledAt(now: Date, hourLocal: number): Date {
  const scheduled = new Date(now);
  scheduled.setHours(hourLocal, 0, 0, 0);
  return scheduled;
}

async function memoryWritesAllowed(services: RuntimeServices): Promise<boolean> {
  const privacy = services.memoryPrivacy ? await services.memoryPrivacy() : undefined;
  return privacy === undefined || memoryPrivacyAllowsWrite(privacy);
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

function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function proactiveRunsOnDay(state: AutonomyState, now: Date): number {
  const today = localDateKey(now);
  return state.goalRuns.filter((run) => {
    if (run.source === "rpc") return false;
    const ranAt = new Date(run.ranAt);
    return !Number.isNaN(ranAt.getTime()) && localDateKey(ranAt) === today;
  }).length;
}

export function autopilotRunsRemaining(state: AutonomyState, now: Date): number {
  if (state.settings.mode !== "autopilot") return Number.POSITIVE_INFINITY;
  return Math.max(0, state.settings.autopilotDailyLimit - proactiveRunsOnDay(state, now));
}

function capByRemaining<T>(items: readonly T[], remaining: number): readonly T[] {
  if (!Number.isFinite(remaining)) return items.slice(0, MAX_GOALS_PER_TICK);
  return items.slice(0, Math.max(0, Math.min(MAX_GOALS_PER_TICK, remaining)));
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

async function collectAppEvents(
  producers: readonly AppEventProducer[],
  now: Date,
): Promise<readonly ObservedAppEvent[]> {
  const events: ObservedAppEvent[] = [];
  for (const producer of producers) {
    try {
      const produced = await producer(now);
      for (const event of produced) {
        const cleanEvent = event.event.trim();
        if (cleanEvent.length === 0) continue;
        events.push({
          event: cleanEvent,
          ...(event.id !== undefined && event.id.trim().length > 0 ? { id: event.id.trim() } : {}),
        });
      }
    } catch (err) {
      console.error("app event producer failed", err);
    }
  }
  return events;
}

function appEventKey(event: ObservedAppEvent): string {
  return event.id ?? event.event;
}

export function startJournalScheduler(options: JournalSchedulerOptions): RunningJournalScheduler {
  const now = options.now ?? (() => new Date());
  // Captured at boot: startup recovery parks only runs that were already "running" BEFORE this
  // process started. A goal run started over RPC after boot but before the first tick is live.
  const bootedAt = now().toISOString();
  const appEventProducers = options.appEventProducers ?? [];
  const seenAppEvents = new Set<string>();
  let running = false;
  let recoveredInterruptedRuns = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const startedAt = now();
      if (!recoveredInterruptedRuns) {
        recoveredInterruptedRuns = true;
        await recoverInterruptedGoalRuns(options.statePath, startedAt.toISOString(), { startedBefore: bootedAt });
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
      let remainingAutopilotRuns = autopilotRunsRemaining(latest, startedAt);
      const dueGoals = capByRemaining(latest.goals.filter((goal) =>
        goalCanRunWithSettings(goal, latest.settings) &&
        goalDueToRun(startedAt, goal, latest.settings.hourLocal, options.services.workspaceRoot)
      ), remainingAutopilotRuns);
      // One CROSS-TURN model-call pool for everything this tick runs (scheduled goals plus the
      // app-event allowance below): each run still has its per-turn cap, but the runtime now
      // also holds a line over the batch - defense in depth against anything that would spawn
      // more runs than planned. Sized to the tick's legitimate maximum, so it only ever binds
      // when something is going wrong.
      const perRunCap = Math.max(1, Math.min(options.services.maxModelCalls ?? 8, latest.settings.nightBudget));
      const tickBudget = createModelCallBudget(perRunCap * (dueGoals.length + MAX_GOALS_PER_TICK));
      const tickServices: RuntimeServices = { ...options.services, modelCallBudget: tickBudget };
      for (const goal of dueGoals) {
        await runGoalDirect({
          services: tickServices,
          statePath: options.statePath,
          goal,
          now: startedAt,
          nightBudget: latest.settings.nightBudget,
          source: goalRunSource(goal),
          triggerReason: triggerReason(goal),
          autopilot: latest.settings.mode === "autopilot",
        });
        if (Number.isFinite(remainingAutopilotRuns)) remainingAutopilotRuns -= 1;
      }
      // App events persist raw content (mail subjects, note titles), so the learning
      // gate applies here the same way it does to the journal and self-improvement.
      if (appEventProducers.length > 0 && (await memoryWritesAllowed(options.services))) {
        const events = await collectAppEvents(appEventProducers, startedAt);
        const stateBeforeEvents = await readAutonomyState(options.statePath);
        const knownBeforeThisTick = knownAppEventKeys(stateBeforeEvents);
        if (events.length > 0) {
          await mutateAutonomyState(
            options.statePath,
            (current) => recordObservedAppEvents(current, events, startedAt.toISOString()),
          );
        }
        let remainingRuns = Number.isFinite(remainingAutopilotRuns)
          ? Math.max(0, Math.min(MAX_GOALS_PER_TICK, remainingAutopilotRuns))
          : MAX_GOALS_PER_TICK;
        for (const event of events) {
          const eventKey = appEventKey(event);
          if (knownBeforeThisTick.has(eventKey)) continue;
          if (seenAppEvents.has(eventKey)) continue;
          seenAppEvents.add(eventKey);
          if (remainingRuns <= 0) continue;
          const current = await readAutonomyState(options.statePath);
          const matches = current.goals.filter((goal) =>
            goal.trigger.kind === "app_event" &&
            goal.trigger.event === event.event &&
            goalCanRunWithSettings(goal, current.settings)
          ).slice(0, remainingRuns);
          remainingRuns -= matches.length;
          for (const goal of matches) {
            await runGoalDirect({
              services: tickServices, // app-event runs draw from the same tick pool
              statePath: options.statePath,
              goal,
              now: startedAt,
              nightBudget: current.settings.nightBudget,
              source: "trigger",
              triggerReason: `App event: ${event.event}`,
              autopilot: current.settings.mode === "autopilot",
            });
          }
        }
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

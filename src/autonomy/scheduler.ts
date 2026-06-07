import type { RuntimeServices } from "../runtime/services";
import { readAutonomyState } from "./store";
import { runNightlyJournal } from "./journal";
import { runSelfImprovement } from "./self-improve";
import { goalCanRunWithSettings, runGoalDirect } from "./goals/run";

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

export function startJournalScheduler(options: JournalSchedulerOptions): RunningJournalScheduler {
  const now = options.now ?? (() => new Date());
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const startedAt = now();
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
        goal.cadence === "daily" &&
        goalCanRunWithSettings(goal, latest.settings) &&
        dueToRun(startedAt, goal.lastRunAt, latest.settings.hourLocal)
      ).slice(0, MAX_GOALS_PER_TICK);
      for (const goal of dueGoals) {
        await runGoalDirect({
          services: options.services,
          statePath: options.statePath,
          goal,
          now: startedAt,
          nightBudget: latest.settings.nightBudget,
          source: "scheduler",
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

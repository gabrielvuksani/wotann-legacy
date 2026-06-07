import type { RuntimeServices } from "../runtime/services";
import { readAutonomyState } from "./store";
import { runNightlyJournal } from "./journal";
import { runSelfImprovement } from "./self-improve";

export interface JournalSchedulerOptions {
  readonly services: RuntimeServices;
  readonly statePath: string;
  readonly hourLocal: number;
  readonly nightBudget: number;
  readonly selfImproveEnabled?: boolean;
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
      const journalDue = dueToRun(startedAt, state.lastJournalRunAt, options.hourLocal);
      if (journalDue) {
        await runNightlyJournal({
          services: options.services,
          statePath: options.statePath,
          now: startedAt,
          nightBudget: options.nightBudget,
        });
      }
      const updated = journalDue ? await readAutonomyState(options.statePath) : state;
      if (options.selfImproveEnabled === true && dueToRun(startedAt, updated.lastSelfImprovementRunAt, options.hourLocal)) {
        await runSelfImprovement({
          services: options.services,
          statePath: options.statePath,
          now: startedAt,
          nightBudget: options.nightBudget,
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

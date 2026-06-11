import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { emptyAutonomyState, readAutonomyState, writeAutonomyState } from "./store";
import type { AutonomyState } from "./store";

describe("autonomy store", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-autonomy-store-"));
    path = join(dir, "autonomy.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("missing store reads as empty state", async () => {
    expect(await readAutonomyState(path)).toEqual(emptyAutonomyState);
  });

  test("writes and reads the latest journal atomically", async () => {
    const state: AutonomyState = {
      lastJournalRunAt: "2026-06-07T10:00:00.000Z",
      latestJournal: {
        id: "j1",
        sessionId: "autonomy-2026-06-07-demo",
        title: "Morning Briefing - Jun 7, 2026",
        summary: "One useful summary.",
        memoryId: "m1",
        artifactId: "a1",
        ranAt: "2026-06-07T10:00:00.000Z",
      },
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "journal",
        hourLocal: 7,
        nightBudget: 12,
        autopilotDailyLimit: 4,
      },
      goals: [],
      goalRuns: [],
      appEvents: [],
    };

    await writeAutonomyState(path, state);

    expect(await readAutonomyState(path)).toEqual(state);
  });

  test("old journal-only state files gain self-improvement defaults", async () => {
    await writeFile(path, JSON.stringify({ lastJournalRunAt: null, latestJournal: null }), "utf8");

    expect(await readAutonomyState(path)).toEqual(emptyAutonomyState);
  });

  test("older autonomy state files gain goal run history defaults", async () => {
    await writeFile(path, JSON.stringify({
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: { mode: "journal", hourLocal: 6, nightBudget: 12 },
      goals: [],
    }), "utf8");

    expect((await readAutonomyState(path)).goalRuns).toEqual([]);
    expect((await readAutonomyState(path)).settings.autopilotDailyLimit).toBe(6);
    expect((await readAutonomyState(path)).appEvents).toEqual([]);
  });

  test("older goal run records gain outcome defaults", async () => {
    await writeFile(path, JSON.stringify({
      ...emptyAutonomyState,
      goalRuns: [{
        id: "r1",
        goalId: "g1",
        goalTitle: "Daily research",
        sessionId: "s1",
        mode: "prepare",
        cadence: "daily",
        source: "scheduler",
        accessLevel: "read",
        ranAt: "2026-06-07T10:00:00.000Z",
      }],
    }), "utf8");

    expect((await readAutonomyState(path)).goalRuns[0]).toMatchObject({
      outcome: "completed",
      finishedAt: null,
      note: "",
      reviewedAt: null,
    });
  });

  test("corrupt JSON is surfaced loudly", async () => {
    await writeFile(path, "{not-json", "utf8");

    await expect(readAutonomyState(path)).rejects.toThrow("not valid JSON");
  });
});

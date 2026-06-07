import { test, expect, describe } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../providers/scripted";
import type { RuntimeServices } from "../runtime/services";
import { defaultRegistry } from "../tools/index";
import { dueToRun, startJournalScheduler } from "./scheduler";
import { readAutonomyState, writeAutonomyState } from "./store";

describe("journal scheduler", () => {
  test("does not run before the configured local hour", () => {
    expect(dueToRun(new Date("2026-06-07T05:59:00"), null, 6)).toBe(false);
  });

  test("runs once the configured hour has arrived and there is no prior run", () => {
    expect(dueToRun(new Date("2026-06-07T06:00:00"), null, 6)).toBe(true);
  });

  test("does not run twice after today's scheduled run", () => {
    expect(dueToRun(
      new Date("2026-06-07T15:00:00"),
      new Date("2026-06-07T06:01:00").toISOString(),
      6,
    )).toBe(false);
  });

  test("runs when the last journal was before today's scheduled time", () => {
    expect(dueToRun(
      new Date("2026-06-07T15:00:00"),
      new Date("2026-06-06T06:01:00").toISOString(),
      6,
    )).toBe(true);
  });

  test("treats an unreadable prior timestamp as due", () => {
    expect(dueToRun(new Date("2026-06-07T15:00:00"), "not-a-date", 6)).toBe(true);
  });

  test("does not run when persisted autonomy mode is off", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-off-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-off-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([{ content: "should not run", toolCalls: [] }]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "off",
        hourLocal: 6,
        nightBudget: 6,
      },
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00"),
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(provider.calls).toHaveLength(0);
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("self-improvement can run even when today's journal already ran", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([{
      content: JSON.stringify({ memories: [], personaValues: [], recipeDrafts: [] }),
      toolCalls: [],
    }]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: "2026-06-07T06:01:00.000Z",
      latestJournal: {
        id: "j1",
        sessionId: "autonomy-2026-06-07-demo",
        title: "Morning Briefing - Jun 7, 2026",
        summary: "Already ran.",
        memoryId: null,
        artifactId: null,
        ranAt: "2026-06-07T06:01:00.000Z",
      },
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "on",
        hourLocal: 6,
        nightBudget: 6,
      },
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00"),
    });
    try {
      let latest = (await readAutonomyState(statePath)).latestSelfImprovement;
      for (let i = 0; latest === null && i < 20; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        latest = (await readAutonomyState(statePath)).latestSelfImprovement;
      }
      scheduler.stop();
      expect(provider.calls).toHaveLength(1);
      expect(latest).not.toBeNull();
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });
});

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
      goals: [],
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
      goals: [],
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

  test("runs due prepare-mode daily goals as read-only continuations", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-goal-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-goal-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([{ content: "goal progress", toolCalls: [] }]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: "2026-06-07T06:01:00.000Z",
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "journal",
        hourLocal: 6,
        nightBudget: 6,
      },
      goals: [{
        id: "g1",
        title: "Research one upgrade",
        prompt: "Find one useful product improvement.",
        status: "active",
        cadence: "daily",
        mode: "prepare",
        projectId: null,
        createdAt: "2026-06-07T00:00:00.000Z",
        updatedAt: "2026-06-07T00:00:00.000Z",
        lastRunAt: null,
        lastSessionId: null,
        runCount: 0,
      }],
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00"),
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goals[0]?.runCount === 0 && i < 20; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(provider.calls).toHaveLength(1);
      expect(state.goals[0]).toMatchObject({
        runCount: 1,
        lastSessionId: expect.stringContaining("goal-2026-06-07-g1-"),
      });
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });
});

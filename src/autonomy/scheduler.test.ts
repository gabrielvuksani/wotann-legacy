import { test, expect, describe } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../providers/scripted";
import type { RuntimeServices } from "../runtime/services";
import { defaultRegistry } from "../tools/index";
import { dueToRun, goalDueToRun, startJournalScheduler } from "./scheduler";
import { readAutonomyState, writeAutonomyState } from "./store";
import type { AutonomyGoal } from "./goals/types";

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

  function goal(cadence: AutonomyGoal["cadence"], patch: Partial<AutonomyGoal> = {}): AutonomyGoal {
    return {
      id: "g1",
      title: "Trigger goal",
      prompt: "Keep an eye on the context.",
      status: "active",
      cadence,
      mode: "prepare",
      projectId: null,
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      lastRunAt: null,
      lastSessionId: null,
      runCount: 0,
      ...patch,
    };
  }

  test("manual goals are never scheduler-triggered", () => {
    expect(goalDueToRun(new Date("2026-06-07T10:00:00"), goal("manual"), 6)).toBe(false);
  });

  test("weekday and weekend goal triggers respect local day type", () => {
    expect(goalDueToRun(new Date("2026-06-08T10:00:00"), goal("weekdays"), 6)).toBe(true);
    expect(goalDueToRun(new Date("2026-06-07T10:00:00"), goal("weekdays"), 6)).toBe(false);
    expect(goalDueToRun(new Date("2026-06-07T10:00:00"), goal("weekends"), 6)).toBe(true);
    expect(goalDueToRun(new Date("2026-06-08T10:00:00"), goal("weekends"), 6)).toBe(false);
  });

  test("weekly goals run on their created local weekday and only once after the hour", () => {
    const sundayGoal = goal("weekly", { createdAt: "2026-06-07T00:00:00.000Z" });
    expect(goalDueToRun(new Date("2026-06-08T10:00:00"), sundayGoal, 6)).toBe(false);
    expect(goalDueToRun(new Date("2026-06-14T05:59:00"), sundayGoal, 6)).toBe(false);
    expect(goalDueToRun(new Date("2026-06-14T10:00:00"), sundayGoal, 6)).toBe(true);
    expect(goalDueToRun(
      new Date("2026-06-14T15:00:00"),
      { ...sundayGoal, lastRunAt: "2026-06-14T10:01:00.000Z" },
      6,
    )).toBe(false);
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
      goalRuns: [],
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
      goalRuns: [],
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

  test("runs due prepare-mode scheduled goals as read-only continuations", async () => {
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
        cadence: "weekends",
        mode: "prepare",
        projectId: null,
        createdAt: "2026-06-07T00:00:00.000Z",
        updatedAt: "2026-06-07T00:00:00.000Z",
        lastRunAt: null,
        lastSessionId: null,
        runCount: 0,
      }],
      goalRuns: [],
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00"),
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goalRuns[0]?.outcome !== "completed" && i < 30; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(provider.calls).toHaveLength(1);
      expect(state.goals[0]).toMatchObject({
        runCount: 1,
        lastSessionId: expect.stringContaining("goal-2026-06-07-g1-"),
      });
      expect(state.goalRuns[0]).toMatchObject({
        goalId: "g1",
        goalTitle: "Research one upgrade",
        mode: "prepare",
        cadence: "weekends",
        source: "scheduler",
        accessLevel: "read",
        outcome: "completed",
        finishedAt: expect.any(String),
      });
      expect(state.goalRuns[0]?.sessionId).toContain("goal-2026-06-07-g1-");
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("pauses a scheduled goal when the autonomous run blocks", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-goal-blocked-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-goal-blocked-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([{
      content: "",
      toolCalls: [{ id: "read1", name: "files_read", arguments: { path: "missing.txt" } }],
    }]);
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
      settings: { mode: "journal", hourLocal: 6, nightBudget: 1 },
      goals: [{
        id: "g-blocked",
        title: "Blocked goal",
        prompt: "This will hit the model-call budget.",
        status: "active",
        cadence: "weekends",
        mode: "prepare",
        projectId: null,
        createdAt: "2026-06-07T00:00:00.000Z",
        updatedAt: "2026-06-07T00:00:00.000Z",
        lastRunAt: null,
        lastSessionId: null,
        runCount: 0,
      }],
      goalRuns: [],
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00"),
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goalRuns[0]?.outcome !== "blocked" && i < 30; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(state.goals[0]).toMatchObject({
        status: "paused",
        runCount: 1,
      });
      expect(state.goalRuns[0]).toMatchObject({
        goalId: "g-blocked",
        outcome: "blocked",
        finishedAt: expect.any(String),
      });
      expect(state.goalRuns[0]?.note).toContain("safety backstop");
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });
});

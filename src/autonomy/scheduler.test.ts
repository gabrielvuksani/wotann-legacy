import { test, expect, describe } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../providers/scripted";
import type { RuntimeServices } from "../runtime/services";
import { readEvents } from "../sessions/store";
import { defaultRegistry } from "../tools/index";
import {
  autopilotRunsRemaining,
  dueToRun,
  fileChangeDueToRun,
  goalDueToRun,
  proactiveRunsOnDay,
  startJournalScheduler,
} from "./scheduler";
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
      trigger: { kind: "schedule" },
      mode: "prepare",
      projectId: null,
      recipeId: null,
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

  test("file-change triggers run only after the watched path changes and settles", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "agentic-trigger-file-ws-"));
    const path = join(workspace, "status.txt");
    await writeFile(path, "before", "utf8");
    const createdAt = new Date().toISOString();
    const fileGoal = goal("manual", {
      createdAt,
      trigger: { kind: "file_change", path: "status.txt", settleSeconds: 1 },
    });

    try {
      expect(fileChangeDueToRun(new Date(createdAt), fileGoal, workspace)).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await writeFile(path, "after", "utf8");
      const changedAt = new Date();
      expect(fileChangeDueToRun(changedAt, fileGoal, workspace)).toBe(false);
      expect(fileChangeDueToRun(new Date(changedAt.getTime() + 1_100), fileGoal, workspace)).toBe(true);
      expect(fileChangeDueToRun(new Date(changedAt.getTime() + 1_100), {
        ...fileGoal,
        lastRunAt: new Date(changedAt.getTime() + 2_000).toISOString(),
      }, workspace)).toBe(false);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("app-event triggers do not run from the polling scheduler", () => {
    const eventGoal = goal("manual", {
      trigger: { kind: "app_event", event: "Calendar: meeting starts" },
    });

    expect(goalDueToRun(new Date("2026-06-07T10:00:00"), eventGoal, 6, "/tmp")).toBe(false);
  });

  test("parks interrupted running goal runs on scheduler startup", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-recover-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-recover-ws-"));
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
        autopilotDailyLimit: 6,
      },
      goals: [{
        id: "g-interrupted",
        title: "Interrupted goal",
        prompt: "Keep going later.",
        status: "active",
        cadence: "daily",
        trigger: { kind: "schedule" },
        mode: "prepare",
        projectId: null,
        recipeId: null,
        createdAt: "2026-06-07T00:00:00.000Z",
        updatedAt: "2026-06-07T00:00:00.000Z",
        lastRunAt: "2026-06-07T08:00:00.000Z",
        lastSessionId: "goal-interrupted",
        runCount: 1,
      }],
      goalRuns: [{
        id: "gr-interrupted",
        goalId: "g-interrupted",
        goalTitle: "Interrupted goal",
        sessionId: "goal-interrupted",
        mode: "prepare",
        cadence: "daily",
        trigger: { kind: "schedule" },
        source: "scheduler",
        accessLevel: "read",
        outcome: "running",
        finishedAt: null,
        note: "",
        ranAt: "2026-06-07T08:00:00.000Z",
        reviewedAt: null,
      }],
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00.000Z"),
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goalRuns[0]?.outcome !== "blocked" && i < 20; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(provider.calls).toHaveLength(0);
      expect(state.goals[0]).toMatchObject({
        status: "paused",
        updatedAt: "2026-06-07T10:00:00.000Z",
      });
      expect(state.goalRuns[0]).toMatchObject({
        outcome: "blocked",
        finishedAt: "2026-06-07T10:00:00.000Z",
      });
      expect(state.goalRuns[0]?.note).toContain("Interrupted before completion");
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("startup recovery spares a run started this boot (e.g. over RPC before the first tick)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-spare-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-spare-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([{ content: "should not run", toolCalls: [] }]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    const goalShape = {
      prompt: "Keep going later.",
      status: "active" as const,
      cadence: "daily" as const,
      trigger: { kind: "schedule" as const },
      mode: "prepare" as const,
      projectId: null,
      recipeId: null,
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      runCount: 1,
    };
    const runShape = {
      mode: "prepare" as const,
      cadence: "daily" as const,
      trigger: { kind: "schedule" as const },
      source: "scheduler" as const,
      accessLevel: "read" as const,
      outcome: "running" as const,
      finishedAt: null,
      note: "",
      reviewedAt: null,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: { mode: "off", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 },
      goals: [
        { ...goalShape, id: "g-stale", title: "Stale goal", lastRunAt: "2026-06-07T07:00:00.000Z", lastSessionId: "goal-stale" },
        { ...goalShape, id: "g-fresh", title: "Fresh goal", lastRunAt: "2026-06-07T10:00:00.000Z", lastSessionId: "goal-fresh" },
      ],
      goalRuns: [
        // Started before this boot: a crash leftover, recovered as blocked (also the tick evidence).
        { ...runShape, id: "gr-stale", goalId: "g-stale", goalTitle: "Stale goal", sessionId: "goal-stale", ranAt: "2026-06-07T07:00:00.000Z" },
        // Started AT boot time (an RPC goals.run racing the first tick): live, must stay running.
        { ...runShape, id: "gr-fresh", goalId: "g-fresh", goalTitle: "Fresh goal", sessionId: "goal-fresh", ranAt: "2026-06-07T10:00:00.000Z" },
      ],
    });

    const scheduler = startJournalScheduler({
      services,
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00.000Z"),
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goalRuns.find((r) => r.id === "gr-stale")?.outcome !== "blocked" && i < 20; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(state.goalRuns.find((r) => r.id === "gr-stale")?.outcome).toBe("blocked");
      expect(state.goalRuns.find((r) => r.id === "gr-fresh")?.outcome).toBe("running");
      expect(state.goals.find((g) => g.id === "g-fresh")?.status).toBe("active");
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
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
        autopilotDailyLimit: 6,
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
        autopilotDailyLimit: 6,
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
        autopilotDailyLimit: 6,
      },
      goals: [{
        id: "g1",
        title: "Research one upgrade",
        prompt: "Find one useful product improvement.",
        status: "active",
        cadence: "weekends",
        trigger: { kind: "schedule" },
        mode: "prepare",
        projectId: null,
        recipeId: null,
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

  test("autopilot runs due act-mode scheduled goals with autopilot access", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-autopilot-act-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-autopilot-act-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([{ content: "autopilot progress", toolCalls: [] }]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: "2026-06-07T06:01:00.000Z",
      latestJournal: null,
      lastSelfImprovementRunAt: "2026-06-07T06:01:00.000Z",
      latestSelfImprovement: null,
      settings: {
        mode: "autopilot",
        hourLocal: 6,
        nightBudget: 6,
        autopilotDailyLimit: 6,
      },
      goals: [{
        id: "g-auto",
        title: "Autopilot chore",
        prompt: "Carry out the safe standing goal.",
        status: "active",
        cadence: "weekends",
        trigger: { kind: "schedule" },
        mode: "act",
        projectId: null,
        recipeId: null,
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
      expect(state.goalRuns[0]).toMatchObject({
        goalId: "g-auto",
        source: "scheduler",
        accessLevel: "autopilot",
        outcome: "completed",
      });
      const events = await readEvents(dir, state.goalRuns[0]!.sessionId);
      expect(events.find((e) => e.kind === "access_set")?.data).toEqual({ level: "autopilot" });
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("autopilot daily limit caps proactive scheduled goal runs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-autopilot-limit-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-autopilot-limit-ws-"));
    const statePath = join(dir, "autonomy.json");
    const provider = scriptedProvider([
      { content: "first autopilot run", toolCalls: [] },
      { content: "second autopilot run", toolCalls: [] },
    ]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    const goalBase = {
      title: "Autopilot research",
      prompt: "Prepare one useful update.",
      status: "active" as const,
      cadence: "weekends" as const,
      trigger: { kind: "schedule" as const },
      mode: "prepare" as const,
      projectId: null,
      recipeId: null,
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      lastRunAt: null,
      lastSessionId: null,
      runCount: 0,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: "2026-06-07T06:01:00.000Z",
      latestJournal: null,
      lastSelfImprovementRunAt: "2026-06-07T06:01:00.000Z",
      latestSelfImprovement: null,
      settings: {
        mode: "autopilot",
        hourLocal: 6,
        nightBudget: 6,
        autopilotDailyLimit: 1,
      },
      goals: [
        { ...goalBase, id: "g-limit-1" },
        { ...goalBase, id: "g-limit-2" },
      ],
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
      expect(state.goalRuns).toHaveLength(1);
      expect(proactiveRunsOnDay(state, new Date("2026-06-07T12:00:00"))).toBe(1);
      expect(autopilotRunsRemaining(state, new Date("2026-06-07T12:00:00"))).toBe(0);
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("runs file-change triggered goals as read-only continuations with trigger context", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-file-trigger-"));
    const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-file-trigger-ws-"));
    const statePath = join(dir, "autonomy.json");
    const watched = join(workspace, "inbox.md");
    await writeFile(watched, "before", "utf8");
    const createdAt = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await writeFile(watched, "after", "utf8");
    const schedulerNow = new Date(Date.now() + 10_000);
    const provider = scriptedProvider([{ content: "file-trigger progress", toolCalls: [] }]);
    const services: RuntimeServices = {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
    await writeAutonomyState(statePath, {
      lastJournalRunAt: schedulerNow.toISOString(),
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "journal",
        hourLocal: 6,
        nightBudget: 6,
        autopilotDailyLimit: 6,
      },
      goals: [{
        id: "g-file",
        title: "Process inbox",
        prompt: "Review the changed inbox file.",
        status: "active",
        cadence: "manual",
        trigger: { kind: "file_change", path: "inbox.md", settleSeconds: 0 },
        mode: "prepare",
        projectId: null,
        recipeId: null,
        createdAt,
        updatedAt: createdAt,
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
      now: () => schedulerNow,
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goalRuns[0]?.outcome !== "completed" && i < 30; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0]?.messages.at(-1)?.content).toContain("Trigger: File changed: inbox.md");
      expect(state.goals[0]).toMatchObject({
        runCount: 1,
        lastSessionId: expect.stringContaining("goal-"),
      });
      expect(state.goalRuns[0]).toMatchObject({
        goalId: "g-file",
        goalTitle: "Process inbox",
        cadence: "manual",
        source: "trigger",
        accessLevel: "read",
        outcome: "completed",
      });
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
      settings: { mode: "journal", hourLocal: 6, nightBudget: 1, autopilotDailyLimit: 6 },
      goals: [{
        id: "g-blocked",
        title: "Blocked goal",
        prompt: "This will hit the model-call budget.",
        status: "active",
        cadence: "weekends",
        trigger: { kind: "schedule" },
        mode: "prepare",
        projectId: null,
        recipeId: null,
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

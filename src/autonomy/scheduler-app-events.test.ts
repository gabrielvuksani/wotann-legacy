import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../providers/scripted";
import type { RuntimeServices } from "../runtime/services";
import { defaultMemoryPrivacy } from "../memory/privacy";
import { defaultRegistry } from "../tools/index";
import { startJournalScheduler } from "./scheduler";
import { readAutonomyState, writeAutonomyState } from "./store";
import type { AutonomyStateInput } from "./store";

describe("journal scheduler app events", () => {
  async function makeFixture(name: string) {
    const dir = await mkdtemp(join(tmpdir(), `agentic-${name}-`));
    const workspace = await mkdtemp(join(tmpdir(), `agentic-${name}-ws-`));
    const statePath = join(dir, "autonomy.json");
    return { dir, workspace, statePath };
  }

  function eventGoalState(patch: Partial<AutonomyStateInput> = {}): AutonomyStateInput {
    const state: AutonomyStateInput = {
      lastJournalRunAt: "2026-06-07T06:01:00.000Z",
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: { mode: "journal", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 },
      goals: [{
        id: "g-event",
        title: "Prep for meetings",
        prompt: "Review the current context and draft a short brief.",
        status: "active",
        cadence: "manual",
        trigger: { kind: "app_event", event: "Calendar: meeting starts" },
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
    };
    return { ...state, ...patch };
  }

  function services(dir: string, workspace: string, provider = scriptedProvider([{ content: "meeting prep", toolCalls: [] }])): RuntimeServices {
    return {
      provider,
      registry: defaultRegistry(),
      sessionsDir: dir,
      workspaceRoot: workspace,
    };
  }

  test("runs app-event producer goals once per observed event", async () => {
    const { dir, workspace, statePath } = await makeFixture("scheduler-app-event");
    const provider = scriptedProvider([{ content: "meeting prep", toolCalls: [] }]);
    await writeAutonomyState(statePath, eventGoalState());

    const scheduler = startJournalScheduler({
      services: services(dir, workspace, provider),
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00.000Z"),
      appEventProducers: [async () => [{ id: "cal-1", event: "Calendar: meeting starts" }]],
    });
    try {
      let state = await readAutonomyState(statePath);
      for (let i = 0; state.goalRuns[0]?.outcome !== "completed" && i < 30; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        state = await readAutonomyState(statePath);
      }
      scheduler.stop();
      expect(provider.calls).toHaveLength(1);
      expect(provider.calls[0]?.messages.at(-1)?.content).toContain("Trigger: App event: Calendar: meeting starts");
      expect(state.goals[0]).toMatchObject({ runCount: 1 });
      expect(state.goalRuns[0]).toMatchObject({
        goalId: "g-event",
        source: "trigger",
        outcome: "completed",
      });
      expect(state.appEvents[0]).toMatchObject({
        id: "cal-1",
        event: "Calendar: meeting starts",
        observedAt: "2026-06-07T10:00:00.000Z",
        seenCount: 1,
      });
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("skips app-event observation entirely when memory privacy disallows writes", async () => {
    const { dir, workspace, statePath } = await makeFixture("scheduler-app-event-privacy");
    const provider = scriptedProvider([{ content: "should not run", toolCalls: [] }]);
    await writeAutonomyState(statePath, eventGoalState());

    let producerCalls = 0;
    const scheduler = startJournalScheduler({
      services: {
        ...services(dir, workspace, provider),
        memoryPrivacy: async () => ({ ...defaultMemoryPrivacy, learning: "off" }),
      },
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00.000Z"),
      appEventProducers: [async () => {
        producerCalls += 1;
        return [{ id: "cal-1", event: "Calendar: meeting starts" }];
      }],
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 70));
      const state = await readAutonomyState(statePath);
      scheduler.stop();
      expect(producerCalls).toBe(0); // app content is not even read, let alone recorded
      expect(state.appEvents ?? []).toEqual([]);
      expect(state.goalRuns).toEqual([]);
      expect(provider.calls).toHaveLength(0);
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("does not retrigger app events already recorded before scheduler start", async () => {
    const { dir, workspace, statePath } = await makeFixture("scheduler-app-event-known");
    const provider = scriptedProvider([{ content: "should not run", toolCalls: [] }]);
    await writeAutonomyState(statePath, eventGoalState({
      appEvents: [{
        id: "cal-1",
        event: "Calendar: meeting starts",
        observedAt: "2026-06-07T09:55:00.000Z",
        seenCount: 1,
      }],
    }));

    const scheduler = startJournalScheduler({
      services: services(dir, workspace, provider),
      statePath,
      intervalMs: 60_000,
      now: () => new Date("2026-06-07T10:00:00.000Z"),
      appEventProducers: [async () => [{ id: "cal-1", event: "Calendar: meeting starts" }]],
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 70));
      const state = await readAutonomyState(statePath);
      scheduler.stop();
      expect(provider.calls).toHaveLength(0);
      expect(state.goals[0]).toMatchObject({ runCount: 0 });
      expect(state.goalRuns).toEqual([]);
      expect(state.appEvents[0]).toMatchObject({
        id: "cal-1",
        observedAt: "2026-06-07T10:00:00.000Z",
        seenCount: 2,
      });
    } finally {
      scheduler.stop();
      await rm(dir, { recursive: true, force: true });
      await rm(workspace, { recursive: true, force: true });
    }
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeGoal } from "../../autonomy/goals/model";
import { writeAutonomyState } from "../../autonomy/store";
import type { AutonomyState } from "../../autonomy/store";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc autonomy briefing", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-autonomy-briefing-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-autonomy-briefing-ws-"));
    autonomyPath = join(dir, "autonomy.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  function ctx(withStore = true): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: workspace,
        ...(withStore ? { autonomyPath } : {}),
      },
      turns: createTurnHub(),
    };
  }

  test("returns an empty local autonomy briefing by default", async () => {
    const res = await dispatch({ id: 1, method: "autonomy.briefing", params: {} }, ctx());

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.result).toMatchObject({
      briefing: {
        mode: "off",
        hourLocal: 6,
        autopilotDailyLimit: 6,
        autopilotRunsRemaining: null,
        activeGoalCount: 0,
        activeActGoalCount: 0,
        dueNow: [],
        waitingOnEvents: [],
        recentBlockedRuns: [],
        recentAppEvents: [],
      },
    });
  });

  test("projects capped due work, event waiters, and blocked receipts", async () => {
    const now = new Date();
    const today = now.toISOString();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const duePrepare = makeGoal({
      id: "goal_prepare",
      title: "Prepare inbox",
      prompt: "Summarize the inbox.",
      mode: "prepare",
      cadence: "daily",
    }, yesterday);
    const dueAct = makeGoal({
      id: "goal_act",
      title: "File receipts",
      prompt: "Move new receipts.",
      mode: "act",
      cadence: "daily",
    }, yesterday);
    const eventGoal = makeGoal({
      id: "goal_event",
      title: "Meeting brief",
      prompt: "Prepare notes when a meeting starts.",
      mode: "prepare",
      cadence: "manual",
      trigger: { kind: "app_event", event: "Calendar: meeting starts" },
    }, yesterday);
    const pausedGoal = makeGoal({
      id: "goal_paused",
      title: "Paused goal",
      prompt: "Should not count.",
      status: "paused",
    }, yesterday);
    const state: AutonomyState = {
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "autopilot",
        hourLocal: 0,
        nightBudget: 25,
        autopilotDailyLimit: 2,
      },
      goals: [duePrepare, dueAct, eventGoal, pausedGoal],
      goalRuns: [
        {
          id: "run_today",
          goalId: "old",
          goalTitle: "Old scheduled run",
          sessionId: "s_today",
          mode: "prepare",
          cadence: "daily",
          trigger: { kind: "schedule" },
          source: "scheduler",
          accessLevel: "read",
          outcome: "completed",
          finishedAt: today,
          note: "",
          ranAt: today,
        },
        {
          id: "run_blocked",
          goalId: "goal_act",
          goalTitle: "File receipts",
          sessionId: "s_blocked",
          mode: "act",
          cadence: "daily",
          trigger: { kind: "schedule" },
          source: "scheduler",
          accessLevel: "autopilot",
          outcome: "blocked",
          finishedAt: yesterday,
          note: "Needs permission.",
          ranAt: yesterday,
        },
      ],
      appEvents: [
        {
          id: "mail:linus:sender",
          event: "Mail: Linus unread",
          observedAt: today,
          seenCount: 2,
        },
      ],
    };
    await writeAutonomyState(autonomyPath, state);

    const res = await dispatch({ id: 2, method: "autonomy.briefing", params: {} }, ctx());

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const briefing = (res.result as { briefing: Record<string, unknown> }).briefing;
    expect(briefing).toMatchObject({
      mode: "autopilot",
      autopilotDailyLimit: 2,
      proactiveRunsToday: 1,
      autopilotRunsRemaining: 1,
      activeGoalCount: 3,
      activeActGoalCount: 1,
    });
    expect((briefing["dueNow"] as Array<{ id: string }>).map((goal) => goal.id)).toEqual(["goal_prepare"]);
    expect((briefing["waitingOnEvents"] as Array<{ id: string }>).map((goal) => goal.id)).toEqual(["goal_event"]);
    expect((briefing["recentBlockedRuns"] as Array<{ id: string; note: string }>)[0]).toMatchObject({
      id: "run_blocked",
      note: "Needs permission.",
    });
    expect((briefing["recentAppEvents"] as Array<{ id: string; event: string; observedAt: string; seenCount: number }>)[0]).toEqual({
      id: "mail:linus:sender",
      event: "Mail: Linus unread",
      observedAt: today,
      seenCount: 2,
    });
  });

  test("rejects briefing when the autonomy store is unavailable", async () => {
    const res = await dispatch({ id: 3, method: "autonomy.briefing", params: {} }, ctx(false));

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});

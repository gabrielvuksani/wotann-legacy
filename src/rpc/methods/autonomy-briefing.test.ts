import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeGoal } from "../../autonomy/goals/model";
import { writeAutonomyState } from "../../autonomy/store";
import type { AutonomyState } from "../../autonomy/store";
import { scriptedProvider } from "../../providers/scripted";
import { writeRecipes } from "../../recipes/store";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc autonomy briefing", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;
  let recipesPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-autonomy-briefing-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-autonomy-briefing-ws-"));
    autonomyPath = join(dir, "autonomy.json");
    recipesPath = join(dir, "recipes.json");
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
        recipesPath,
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
        readyToRunCount: 0,
        needsReviewCount: 0,
        waitingCount: 0,
        heldByLimitCount: 0,
        preapprovedRecipeCount: 0,
        dueNow: [],
        heldByAutopilotLimit: [],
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
    // bun test pins TZ=UTC; just after UTC midnight a plain now-2h lands on yesterday's
    // calendar day and breaks the runs-today counts, so clamp to today's first second.
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 1);
    const earlierToday = new Date(Math.max(now.getTime() - 2 * 60 * 60 * 1000, startOfToday.getTime())).toISOString();
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();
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
        autopilotDailyLimit: 4,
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
          resumedRunId: null,
          outcome: "completed",
          finishedAt: today,
          note: "",
          ranAt: today,
          reviewedAt: null,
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
          resumedRunId: null,
          outcome: "blocked",
          finishedAt: earlierToday,
          note: "Needs permission.",
          ranAt: earlierToday,
          reviewedAt: null,
        },
        {
          id: "run_failed",
          goalId: "goal_act",
          goalTitle: "File receipts",
          sessionId: "s_failed",
          mode: "act",
          cadence: "daily",
          trigger: { kind: "schedule" },
          source: "scheduler",
          accessLevel: "autopilot",
          resumedRunId: null,
          outcome: "failed",
          finishedAt: earlierToday,
          note: "Tool crashed.",
          ranAt: earlierToday,
          reviewedAt: null,
        },
        {
          id: "run_blocked_reviewed",
          goalId: "goal_act",
          goalTitle: "File receipts",
          sessionId: "s_blocked_reviewed",
          mode: "act",
          cadence: "daily",
          trigger: { kind: "schedule" },
          source: "rpc",
          accessLevel: "autopilot",
          resumedRunId: null,
          outcome: "blocked",
          finishedAt: earlierToday,
          note: "Already acknowledged.",
          ranAt: earlierToday,
          reviewedAt: today,
        },
        {
          // Old blocked runs stay listed as history but no longer count as pending review.
          id: "run_blocked_stale",
          goalId: "goal_act",
          goalTitle: "File receipts",
          sessionId: "s_blocked_old",
          mode: "act",
          cadence: "daily",
          trigger: { kind: "schedule" },
          source: "scheduler",
          accessLevel: "autopilot",
          resumedRunId: null,
          outcome: "blocked",
          finishedAt: threeDaysAgo,
          note: "Old failure.",
          ranAt: threeDaysAgo,
          reviewedAt: null,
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
      autopilotDailyLimit: 4,
      proactiveRunsToday: 3,
      autopilotRunsRemaining: 1,
      activeGoalCount: 3,
      activeActGoalCount: 1,
      readyToRunCount: 1,
      needsReviewCount: 1,
      blockedReviewCount: 1,
      failedRunCount: 1,
      waitingCount: 1,
      heldByLimitCount: 1,
      preapprovedRecipeCount: 0,
    });
    expect((briefing["dueNow"] as Array<{ id: string; autopilotLane: string; queueLabel: string }>)).toEqual([
      expect.objectContaining({ id: "goal_prepare", autopilotLane: "prepare", queueLabel: "Ready" }),
    ]);
    expect((briefing["heldByAutopilotLimit"] as Array<{ id: string; queueLabel: string }>)).toEqual([
      expect.objectContaining({ id: "goal_act", queueLabel: "Review boundary" }),
    ]);
    expect((briefing["waitingOnEvents"] as Array<{ id: string }>).map((goal) => goal.id)).toEqual(["goal_event"]);
    const blockedRuns = briefing["recentBlockedRuns"] as Array<{ id: string; note: string }>;
    expect(blockedRuns[0]).toMatchObject({ id: "run_blocked", note: "Needs permission." });
    expect(blockedRuns.map((run) => run.id)).toContain("run_failed");
    expect(blockedRuns.map((run) => run.id)).toContain("run_blocked_stale"); // listed, but not counted above
    expect(blockedRuns.map((run) => run.id)).not.toContain("run_blocked_reviewed");
    expect((briefing["recentReviewRuns"] as Array<{ id: string; note: string }>)[0]).toMatchObject({ id: "run_blocked", note: "Needs permission." });
    expect((briefing["recentFailedRuns"] as Array<{ id: string; note: string }>)[0]).toMatchObject({ id: "run_failed", note: "Tool crashed." });
    expect((briefing["recentAppEvents"] as Array<{ id: string; event: string; observedAt: string; seenCount: number }>)[0]).toEqual({
      id: "mail:linus:sender",
      event: "Mail: Linus unread",
      observedAt: today,
      seenCount: 2,
    });
  });

  test("distinguishes pre-approved recipe act goals from limited act goals", async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    await writeRecipes(recipesPath, [{
      id: "recipe_approved",
      name: "Submit support ticket",
      description: "",
      status: "active",
      sourceSessionId: "demo",
      prompt: "Submit the support ticket.",
      steps: ["Open the ticket form", "Submit the ticket"],
      createdAt: yesterday,
      updatedAt: yesterday,
      runCount: 0,
      lastRunAt: null,
      runs: [],
      preapprovedAt: "2026-06-07T01:00:00.000Z",
    }]);
    await writeAutonomyState(autonomyPath, {
      lastJournalRunAt: null,
      latestJournal: null,
      lastSelfImprovementRunAt: null,
      latestSelfImprovement: null,
      settings: {
        mode: "autopilot",
        hourLocal: 0,
        nightBudget: 25,
        autopilotDailyLimit: 6,
      },
      goals: [
        makeGoal({
          id: "goal_prepare",
          title: "Prepare inbox",
          prompt: "Summarize the inbox.",
          mode: "prepare",
          cadence: "daily",
        }, yesterday),
        makeGoal({
          id: "goal_recipe",
          title: "Submit support ticket",
          prompt: "Run the approved recipe.",
          mode: "act",
          cadence: "daily",
          recipeId: "recipe_approved",
        }, yesterday),
        makeGoal({
          id: "goal_limited",
          title: "Cancel subscription",
          prompt: "Cancel the old subscription.",
          mode: "act",
          cadence: "daily",
        }, yesterday),
      ],
      goalRuns: [],
      appEvents: [],
    });

    const res = await dispatch({ id: 4, method: "autonomy.briefing", params: {} }, ctx());

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const briefing = (res.result as { briefing: Record<string, unknown> }).briefing;
    expect(briefing).toMatchObject({
      readyToRunCount: 2,
      needsReviewCount: 1,
      heldByLimitCount: 0,
      preapprovedRecipeCount: 1,
    });
    expect((briefing["dueNow"] as Array<Record<string, unknown>>)).toEqual([
      expect.objectContaining({ id: "goal_prepare", autopilotLane: "prepare", queueLabel: "Ready", recipeName: null }),
      expect.objectContaining({
        id: "goal_recipe",
        autopilotLane: "preapproved_recipe",
        queueLabel: "Approved recipe",
        recipeName: "Submit support ticket",
      }),
      expect.objectContaining({
        id: "goal_limited",
        autopilotLane: "limited_act",
        queueLabel: "Review boundary",
      }),
    ]);
  });

  test("rejects briefing when the autonomy store is unavailable", async () => {
    const res = await dispatch({ id: 3, method: "autonomy.briefing", params: {} }, ctx(false));

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});

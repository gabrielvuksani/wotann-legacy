import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readAutonomyState, writeAutonomyState } from "../../autonomy/store";
import { readEvents } from "../../sessions/store";
import { writeProjects } from "../../projects/store";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc goals", () => {
  let dir: string;
  let workspace: string;
  let autonomyPath: string;
  let projectsPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-goals-"));
    workspace = await mkdtemp(join(tmpdir(), "agentic-rpc-goals-ws-"));
    autonomyPath = join(dir, "autonomy.json");
    projectsPath = join(dir, "projects.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([{ content: "goal ran", toolCalls: [] }]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: workspace,
        autonomyPath,
        projectsPath,
      },
      turns: createTurnHub(),
    };
  }

  async function createGoal(c: RpcContext): Promise<string> {
    const res = await dispatch({
      id: 1,
      method: "goals.create",
      params: { title: "Daily research", prompt: "Find one useful improvement." },
    }, c);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    return (res.result as { goal: { id: string } }).goal.id;
  }

  test("creates, lists, updates, and deletes a standing goal", async () => {
    const c = ctx();
    const id = await createGoal(c);

    const list = await dispatch({ id: 2, method: "goals.list", params: {} }, c);
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("unreachable");
    expect((list.result as { goals: Array<{ id: string; mode: string }> }).goals[0]).toMatchObject({ id, mode: "prepare" });

    const updated = await dispatch({
      id: 3,
      method: "goals.update",
      params: { id, title: "Daily research v2", cadence: "weekdays" },
    }, c);
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error("unreachable");
    expect((updated.result as { goal: { title: string; cadence: string } }).goal).toMatchObject({
      title: "Daily research v2",
      cadence: "weekdays",
    });

    const deleted = await dispatch({ id: 4, method: "goals.delete", params: { id } }, c);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) throw new Error("unreachable");
    expect((deleted.result as { deleted: boolean }).deleted).toBe(true);
  });

  test("creates file-change triggered standing goals with normalized trigger defaults", async () => {
    const c = ctx();
    const created = await dispatch({
      id: 41,
      method: "goals.create",
      params: {
        title: "Process inbox changes",
        prompt: "Review inbox.md when it changes.",
        cadence: "manual",
        trigger: { kind: "file_change", path: "inbox.md" },
      },
    }, c);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("unreachable");
    expect((created.result as { goal: { cadence: string; trigger: unknown } }).goal).toMatchObject({
      cadence: "manual",
      trigger: { kind: "file_change", path: "inbox.md", settleSeconds: 5 },
    });
  });

  test("creates app-event triggered standing goals", async () => {
    const c = ctx();
    const created = await dispatch({
      id: 42,
      method: "goals.create",
      params: {
        title: "Prepare when a meeting starts",
        prompt: "Draft useful meeting notes.",
        cadence: "manual",
        trigger: { kind: "app_event", event: "Calendar: meeting starts" },
      },
    }, c);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("unreachable");
    expect((created.result as { goal: { cadence: string; trigger: unknown } }).goal).toMatchObject({
      cadence: "manual",
      trigger: { kind: "app_event", event: "Calendar: meeting starts" },
    });
  });

  test("validates project assignment when creating goals", async () => {
    const c = ctx();
    await writeProjects(projectsPath, [{
      id: "p1",
      name: "Wotann",
      color: "#B0552F",
      instructions: "",
      folder: null,
      branch: null,
      order: 0,
      createdAt: "2026-06-07T00:00:00.000Z",
    }]);

    const ok = await dispatch({
      id: 5,
      method: "goals.create",
      params: { title: "Project goal", prompt: "Continue project.", projectId: "p1" },
    }, c);
    expect(ok.ok).toBe(true);

    const bad = await dispatch({
      id: 6,
      method: "goals.create",
      params: { title: "Bad goal", prompt: "Continue project.", projectId: "missing" },
    }, c);
    expect(bad.ok).toBe(false);
    if (bad.ok) throw new Error("unreachable");
    expect(bad.error.code).toBe("invalid_params");
  });

  test("goals.run starts a read-only continuation turn and records run metadata", async () => {
    const c = ctx();
    const id = await createGoal(c);
    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("goal-run", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });

    const run = await dispatch({ id: 7, method: "goals.run", params: { id, sessionId: "goal-run" } }, c);
    expect(run.ok).toBe(true);
    await done;

    const events = await readEvents(dir, "goal-run");
    expect(events.map((e) => e.kind).slice(0, 3)).toEqual(["access_set", "goal_run", "user_message"]);
    expect(events.find((e) => e.kind === "access_set")?.data).toEqual({ level: "read" });
    expect(events.some((e) => e.kind === "user_message" && JSON.stringify(e.data).includes("Daily research"))).toBe(true);

    const list = await dispatch({ id: 8, method: "goals.list", params: {} }, c);
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("unreachable");
    expect((list.result as { goals: Array<{ runCount: number; lastSessionId: string | null }> }).goals[0]).toMatchObject({
      runCount: 1,
      lastSessionId: "goal-run",
    });

    const runs = await dispatch({ id: 9, method: "goals.runs", params: {} }, c);
    expect(runs.ok).toBe(true);
    if (!runs.ok) throw new Error("unreachable");
    expect((runs.result as { runs: Array<Record<string, unknown>> }).runs[0]).toMatchObject({
      goalId: id,
      goalTitle: "Daily research",
      sessionId: "goal-run",
      mode: "prepare",
      cadence: "daily",
      source: "rpc",
      accessLevel: "read",
      outcome: "running",
      finishedAt: null,
    });

    const filtered = await dispatch({ id: 10, method: "goals.runs", params: { goalId: "missing" } }, c);
    expect(filtered.ok).toBe(true);
    if (!filtered.ok) throw new Error("unreachable");
    expect((filtered.result as { runs: unknown[] }).runs).toEqual([]);
  });

  test("a paused goal can be reactivated and run again from a blocked receipt", async () => {
    const c = ctx();
    const id = await createGoal(c);

    const paused = await dispatch({ id: 91, method: "goals.update", params: { id, status: "paused" } }, c);
    expect(paused.ok).toBe(true);
    const pausedState = await readAutonomyState(autonomyPath);
    await writeAutonomyState(autonomyPath, {
      ...pausedState,
      goalRuns: [{
        id: "run_blocked",
        goalId: id,
        goalTitle: "Daily research",
        sessionId: "blocked-session",
        mode: "prepare",
        cadence: "daily",
        trigger: { kind: "schedule" },
        source: "scheduler",
        accessLevel: "read",
        resumedRunId: null,
        outcome: "blocked",
        finishedAt: "2026-06-07T07:05:00.000Z",
        note: "Needed user approval for a native app action.",
        ranAt: "2026-06-07T07:00:00.000Z",
        reviewedAt: null,
      }],
    });

    const refused = await dispatch({ id: 92, method: "goals.run", params: { id, sessionId: "resume-refused" } }, c);
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("unreachable");
    expect(refused.error.code).toBe("invalid_params");

    const active = await dispatch({ id: 93, method: "goals.update", params: { id, status: "active" } }, c);
    expect(active.ok).toBe(true);
    if (!active.ok) throw new Error("unreachable");
    expect((active.result as { goal: { status: string } }).goal.status).toBe("active");

    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("resume-run", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });

    const run = await dispatch({ id: 94, method: "goals.run", params: { id, sessionId: "resume-run", resumeRunId: "run_blocked" } }, c);
    expect(run.ok).toBe(true);
    await done;

    const events = await readEvents(dir, "resume-run");
    expect(events.find((e) => e.kind === "goal_run")?.data).toMatchObject({
      resumedRunId: "run_blocked",
      resumeSessionId: "blocked-session",
      resumeOutcome: "blocked",
    });
    const sentPrompt = events.find((e) => e.kind === "user_message")?.data;
    expect(JSON.stringify(sentPrompt)).toContain("Previous session: blocked-session");
    expect(JSON.stringify(sentPrompt)).toContain("Needed user approval");

    const runs = await dispatch({ id: 95, method: "goals.runs", params: { goalId: id } }, c);
    expect(runs.ok).toBe(true);
    if (!runs.ok) throw new Error("unreachable");
    expect((runs.result as { runs: Array<Record<string, unknown>> }).runs[0]).toMatchObject({
      goalId: id,
      sessionId: "resume-run",
      source: "rpc",
      resumedRunId: "run_blocked",
      outcome: "running",
    });
  });

  test("goals.run validates resume run anchors", async () => {
    const c = ctx();
    const id = await createGoal(c);
    const otherId = await createGoal(c);
    const state = await readAutonomyState(autonomyPath);
    const baseRun = {
      goalTitle: "Daily research",
      sessionId: "anchor-session",
      mode: "prepare" as const,
      cadence: "daily" as const,
      trigger: { kind: "schedule" as const },
      source: "scheduler" as const,
      accessLevel: "read" as const,
      resumedRunId: null,
      finishedAt: "2026-06-07T07:05:00.000Z",
      note: "Needs a human decision.",
      ranAt: "2026-06-07T07:00:00.000Z",
      reviewedAt: null,
    };
    await writeAutonomyState(autonomyPath, {
      ...state,
      goalRuns: [
        { ...baseRun, id: "run_completed", goalId: id, outcome: "completed" as const },
        { ...baseRun, id: "run_other", goalId: otherId, outcome: "blocked" as const },
      ],
    });

    for (const [resumeRunId, expected] of [
      ["missing", "unknown goal run"],
      ["run_completed", "only blocked or failed"],
      ["run_other", "does not belong"],
    ] as const) {
      const result = await dispatch({ id: `bad-${resumeRunId}`, method: "goals.run", params: { id, resumeRunId } }, c);
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("unreachable");
      expect(result.error.code).toBe("invalid_params");
      expect(result.error.message).toContain(expected);
    }
  });

  test("goals.reviewRun marks blocked runs reviewed and refuses non-review runs", async () => {
    const c = ctx();
    const goalId = await createGoal(c);
    const state = await readAutonomyState(autonomyPath);
    const baseRun = {
      goalId,
      goalTitle: "Daily research",
      sessionId: "review-run-session",
      mode: "prepare" as const,
      cadence: "daily" as const,
      trigger: { kind: "schedule" as const },
      source: "scheduler" as const,
      accessLevel: "read" as const,
      finishedAt: "2026-06-07T07:05:00.000Z",
      note: "Needs a human decision.",
      ranAt: "2026-06-07T07:00:00.000Z",
      reviewedAt: null,
    };
    await writeAutonomyState(autonomyPath, {
      ...state,
      goalRuns: [
        { ...baseRun, id: "run_blocked", outcome: "blocked" as const },
        { ...baseRun, id: "run_completed", outcome: "completed" as const, note: "" },
      ],
    });

    const reviewed = await dispatch({ id: 96, method: "goals.reviewRun", params: { id: "run_blocked" } }, c);
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) throw new Error("unreachable");
    expect((reviewed.result as { run: { id: string; reviewedAt: string | null } }).run).toMatchObject({
      id: "run_blocked",
    });
    const firstReviewedAt = (reviewed.result as { run: { reviewedAt: string | null } }).run.reviewedAt;
    expect(firstReviewedAt).toBeString();

    const reviewedAgain = await dispatch({ id: 100, method: "goals.reviewRun", params: { id: "run_blocked" } }, c);
    expect(reviewedAgain.ok).toBe(true);
    if (!reviewedAgain.ok) throw new Error("unreachable");
    expect((reviewedAgain.result as { run: { reviewedAt: string | null } }).run.reviewedAt).toBe(firstReviewedAt);

    const runs = await dispatch({ id: 97, method: "goals.runs", params: {} }, c);
    expect(runs.ok).toBe(true);
    if (!runs.ok) throw new Error("unreachable");
    expect((runs.result as { runs: Array<{ id: string; reviewedAt: string | null }> }).runs.find((run) => run.id === "run_blocked")?.reviewedAt).toBeString();

    const notReviewable = await dispatch({ id: 98, method: "goals.reviewRun", params: { id: "run_completed" } }, c);
    expect(notReviewable.ok).toBe(false);
    if (notReviewable.ok) throw new Error("unreachable");
    expect(notReviewable.error.code).toBe("invalid_params");

    const unknown = await dispatch({ id: 99, method: "goals.reviewRun", params: { id: "missing" } }, c);
    expect(unknown.ok).toBe(false);
    if (unknown.ok) throw new Error("unreachable");
    expect(unknown.error.code).toBe("invalid_params");
  });

  test("goals.run refuses world-acting goals unless autonomy mode is on or autopilot", async () => {
    const c = ctx();
    const created = await dispatch({
      id: 9,
      method: "goals.create",
      params: { title: "Act later", prompt: "Do the thing.", mode: "act" },
    }, c);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("unreachable");
    const id = (created.result as { goal: { id: string } }).goal.id;

    const run = await dispatch({ id: 10, method: "goals.run", params: { id, sessionId: "act-run" } }, c);

    expect(run.ok).toBe(false);
    if (run.ok) throw new Error("unreachable");
    expect(run.error.code).toBe("invalid_params");
  });

  test("goals.run allows world-acting goals in autopilot mode as a manual full-access run", async () => {
    const c = ctx();
    const mode = await dispatch({ id: 1001, method: "autonomy.updateSettings", params: { mode: "autopilot" } }, c);
    expect(mode.ok).toBe(true);
    const created = await dispatch({
      id: 1002,
      method: "goals.create",
      params: { title: "Act now", prompt: "Do the thing.", mode: "act" },
    }, c);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("unreachable");
    const id = (created.result as { goal: { id: string } }).goal.id;

    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("manual-act-run", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });

    const run = await dispatch({ id: 1003, method: "goals.run", params: { id, sessionId: "manual-act-run" } }, c);
    expect(run.ok).toBe(true);
    await done;

    const events = await readEvents(dir, "manual-act-run");
    expect(events.find((e) => e.kind === "access_set")?.data).toEqual({ level: "full" });
    const runs = await dispatch({ id: 1004, method: "goals.runs", params: { goalId: id } }, c);
    expect(runs.ok).toBe(true);
    if (!runs.ok) throw new Error("unreachable");
    expect((runs.result as { runs: Array<Record<string, unknown>> }).runs[0]).toMatchObject({
      source: "rpc",
      accessLevel: "full",
    });
  });

  test("goals.triggerEvent runs matching app-event goals through the trigger path", async () => {
    const c = ctx();
    const settings = await dispatch({ id: 101, method: "autonomy.updateSettings", params: { mode: "journal" } }, c);
    expect(settings.ok).toBe(true);
    const created = await dispatch({
      id: 102,
      method: "goals.create",
      params: {
        title: "Prepare for meeting",
        prompt: "Review context and draft a quick agenda.",
        cadence: "manual",
        trigger: { kind: "app_event", event: "Calendar: meeting starts" },
      },
    }, c);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("unreachable");
    const goalId = (created.result as { goal: { id: string } }).goal.id;

    const triggered = await dispatch({
      id: 103,
      method: "goals.triggerEvent",
      params: { event: "Calendar: meeting starts" },
    }, c);
    expect(triggered.ok).toBe(true);
    if (!triggered.ok) throw new Error("unreachable");
    expect((triggered.result as { matched: number; runs: Array<{ goalId: string; sessionId: string; ok: boolean }> }).matched).toBe(1);
    const run = (triggered.result as { runs: Array<{ goalId: string; sessionId: string; ok: boolean }> }).runs[0]!;
    expect(run).toMatchObject({ goalId, ok: true });

    const events = await readEvents(dir, run.sessionId);
    expect(events.find((e) => e.kind === "goal_run")?.data).toMatchObject({
      goalId,
      source: "trigger",
      trigger: { kind: "app_event", event: "Calendar: meeting starts" },
    });
    expect(events.some((e) => e.kind === "user_message" && JSON.stringify(e.data).includes("Trigger: App event: Calendar: meeting starts"))).toBe(true);

    const runs = await dispatch({ id: 104, method: "goals.runs", params: { goalId } }, c);
    expect(runs.ok).toBe(true);
    if (!runs.ok) throw new Error("unreachable");
    expect((runs.result as { runs: Array<Record<string, unknown>> }).runs[0]).toMatchObject({
      goalId,
      sessionId: run.sessionId,
      source: "trigger",
      outcome: "completed",
    });
  });
});

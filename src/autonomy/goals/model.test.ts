import { describe, expect, test } from "bun:test";

import { finishGoalRunRecord, makeGoal, makeGoalRunRecord, markGoalRun, patchGoal } from "./model";
import { accessLevelForGoalRun, goalCanRunWithSettings, goalPrompt } from "./run";

const now = "2026-06-07T10:00:00.000Z";

describe("autonomy goals model", () => {
  test("creates prepare-mode daily goals by default", () => {
    const goal = makeGoal({
      id: "g1",
      title: "  Learn my email workflow  ",
      prompt: "  Review recent work and propose next steps.  ",
    }, now);

    expect(goal).toMatchObject({
      id: "g1",
      title: "Learn my email workflow",
      prompt: "Review recent work and propose next steps.",
      status: "active",
      cadence: "daily",
      trigger: { kind: "schedule" },
      mode: "prepare",
      projectId: null,
      recipeId: null,
      createdAt: now,
      updatedAt: now,
      lastRunAt: null,
      lastSessionId: null,
      runCount: 0,
    });
  });

  test("patches fields without mutating run metadata", () => {
    const goal = makeGoal({ id: "g1", title: "Old", prompt: "Old prompt" }, now);
    const patched = patchGoal(goal, { title: " New title ", cadence: "manual", mode: "act", projectId: "p1" }, "2026-06-07T11:00:00.000Z");

    expect(patched).toMatchObject({
      title: "New title",
      prompt: "Old prompt",
      cadence: "manual",
      mode: "act",
      projectId: "p1",
      runCount: 0,
      updatedAt: "2026-06-07T11:00:00.000Z",
    });
  });

  test("normalizes app-event triggers", () => {
    const goal = makeGoal({
      id: "g1",
      title: "React to calendar",
      prompt: "Prepare for the meeting.",
      cadence: "manual",
      trigger: { kind: "app_event", event: "Calendar: meeting starts" },
    }, now);

    expect(goal.trigger).toEqual({ kind: "app_event", event: "Calendar: meeting starts" });
    expect(goal.cadence).toBe("manual");
  });

  test("marks a run with the latest session id", () => {
    const goal = makeGoal({ id: "g1", title: "Goal", prompt: "Prompt" }, now);
    const ran = markGoalRun(goal, "2026-06-07T12:00:00.000Z", "s1");

    expect(ran.lastRunAt).toBe("2026-06-07T12:00:00.000Z");
    expect(ran.lastSessionId).toBe("s1");
    expect(ran.runCount).toBe(1);
  });

  test("goal run records start running and finish with a bounded note", () => {
    const goal = makeGoal({ id: "g1", title: "Goal", prompt: "Prompt" }, now);
    const record = makeGoalRunRecord(goal, now, "s1", "scheduler");

    expect(record).toMatchObject({
      outcome: "running",
      finishedAt: null,
      note: "",
    });

    const finished = finishGoalRunRecord(record, "blocked", "2026-06-07T12:00:00.000Z", "  Needs user input.  ");

    expect(finished).toMatchObject({
      outcome: "blocked",
      finishedAt: "2026-06-07T12:00:00.000Z",
      note: "Needs user input.",
    });
  });

  test("settings gate scheduled world-acting goals", () => {
    const prepare = makeGoal({ id: "g1", title: "Prepare", prompt: "Prompt", mode: "prepare" }, now);
    const act = makeGoal({ id: "g2", title: "Act", prompt: "Prompt", mode: "act" }, now);

    expect(goalCanRunWithSettings(prepare, { mode: "journal", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 })).toBe(true);
    expect(goalCanRunWithSettings(prepare, { mode: "off", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 })).toBe(false);
    expect(goalCanRunWithSettings(act, { mode: "journal", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 })).toBe(false);
    expect(goalCanRunWithSettings(act, { mode: "on", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 })).toBe(true);
    expect(goalCanRunWithSettings(act, { mode: "autopilot", hourLocal: 6, nightBudget: 6, autopilotDailyLimit: 6 })).toBe(true);
    expect(accessLevelForGoalRun(act, true)).toBe("autopilot");
  });

  test("renders a continuation prompt with the goal title", () => {
    const goal = makeGoal({ id: "g1", title: "Ship app", prompt: "Close the next useful task." }, now);

    expect(goalPrompt(goal)).toContain("Continue this standing goal: Ship app");
    expect(goalPrompt(goal)).toContain("Close the next useful task.");
  });

  test("renders resume context for a blocked run", () => {
    const goal = makeGoal({ id: "g1", title: "Ship app", prompt: "Close the next useful task." }, now);
    const prompt = goalPrompt(goal, {
      resume: {
        runId: "run_blocked",
        sessionId: "old-session",
        outcome: "blocked",
        ranAt: "2026-06-07T08:00:00.000Z",
        finishedAt: "2026-06-07T08:03:00.000Z",
        note: "Needed user approval for a native app action.",
      },
    });

    expect(prompt).toContain("Resume context:");
    expect(prompt).toContain("Previous run: blocked (run_blocked)");
    expect(prompt).toContain("Previous session: old-session");
    expect(prompt).toContain("Needed user approval");
    expect(prompt).toContain("avoid repeating completed work");
  });
});

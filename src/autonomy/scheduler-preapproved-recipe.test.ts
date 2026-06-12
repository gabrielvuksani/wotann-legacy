import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { scriptedProvider } from "../providers/scripted";
import type { RuntimeServices } from "../runtime/services";
import { readEvents } from "../sessions/store";
import { createRegistry } from "../tools/registry";
import { writeRecipes } from "../recipes/store";
import { readAutonomyState, writeAutonomyState } from "./store";
import { startJournalScheduler } from "./scheduler";

test("autopilot preapproved recipes can carry out narrow browser submissions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agentic-scheduler-autopilot-preapproved-recipe-"));
  const workspace = await mkdtemp(join(tmpdir(), "agentic-scheduler-autopilot-preapproved-recipe-ws-"));
  const statePath = join(dir, "autonomy.json");
  const recipesPath = join(dir, "recipes.json");
  const provider = scriptedProvider([
    {
      content: "",
      toolCalls: [{
        id: "submit-ticket",
        name: "browse_execute",
        arguments: {
          intent: "Send the support ticket",
          steps: [{ action: "click", role: "button", name: "Send ticket" }],
        },
      }],
    },
    { content: "ticket submitted", toolCalls: [] },
  ]);
  const registry = createRegistry([{
    name: "browse_execute",
    description: "Run a browser action plan.",
    risk: "caution",
    parallelizable: false,
    schema: z.any(),
    invoke: async () => ({ ok: true, content: "submitted support ticket" }),
  }]);
  const services: RuntimeServices = {
    provider,
    registry,
    sessionsDir: dir,
    workspaceRoot: workspace,
    recipesPath,
  };
  await writeRecipes(recipesPath, [{
    id: "r1",
    name: "Submit support ticket",
    description: "",
    status: "active",
    sourceSessionId: "demo",
    prompt: "Submit the support ticket.",
    steps: ["Submit the support ticket"],
    createdAt: "2026-06-07T00:00:00.000Z",
    updatedAt: "2026-06-07T00:00:00.000Z",
    runCount: 0,
    lastRunAt: null,
    runs: [],
    preapprovedAt: "2026-06-07T01:00:00.000Z",
  }]);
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
      id: "g-recipe",
      title: "Submit support ticket",
      prompt: "Run the preapproved recipe.",
      status: "active",
      cadence: "weekends",
      trigger: { kind: "schedule" },
      mode: "act",
      projectId: null,
      recipeId: "r1",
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
    expect(state.goalRuns[0]).toMatchObject({
      goalId: "g-recipe",
      accessLevel: "autopilot",
      outcome: "completed",
    });
    const events = await readEvents(dir, state.goalRuns[0]!.sessionId);
    expect(events.find((e) => e.kind === "goal_run")?.data).toMatchObject({
      recipeId: "r1",
      recipeName: "Submit support ticket",
      recipePreapprovedAt: "2026-06-07T01:00:00.000Z",
    });
    expect(events.find((e) => e.kind === "approval")?.data).toMatchObject({
      id: "submit-ticket",
      decision: "approve",
      humanLoopReason: "external browser commit",
    });
    expect(events.find((e) => e.kind === "tool_result")?.data).toMatchObject({
      id: "submit-ticket",
      ok: true,
    });
  } finally {
    scheduler.stop();
    await rm(dir, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  }
});

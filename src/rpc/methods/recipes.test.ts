import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { appendEvent, readEvents } from "../../sessions/store";
import { writeRecipes } from "../../recipes/store";

describe("rpc recipes", () => {
  let dir: string;
  let ws: string;
  let recipesPath: string;
  let autonomyPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-recipes-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-rpc-recipes-ws-"));
    recipesPath = join(dir, "recipes.json");
    autonomyPath = join(dir, "autonomy.json");
    await appendEvent(dir, "demo", { kind: "user_message", data: { text: "Prepare my weekly summary" } });
    await appendEvent(dir, "demo", { kind: "tool_call", data: { id: "x", name: "files_write", arguments: { path: "summary.md" } } });
    await appendEvent(dir, "demo", { kind: "assistant_message", data: { text: "Summary ready." } });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([{ content: "recipe ran", toolCalls: [] }]),
        registry: defaultRegistry(),
        sessionsDir: dir,
        workspaceRoot: ws,
        recipesPath,
        autonomyPath,
      },
      turns: createTurnHub(),
    };
  }

  async function createRecipe(c: RpcContext): Promise<string> {
    const res = await dispatch({ id: 1, method: "recipes.create", params: { sessionId: "demo", name: "Weekly summary" } }, c);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    return ((res.result as { recipe: { id: string } }).recipe).id;
  }

  test("create, list, get, and delete a recipe", async () => {
    const c = ctx();
    const id = await createRecipe(c);

    const list = await dispatch({ id: 2, method: "recipes.list", params: {} }, c);
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("unreachable");
    expect((list.result as { recipes: Array<{ id: string; preapprovedAt: string | null; stepsPreview: string[] }> }).recipes[0]).toMatchObject({
      id,
      preapprovedAt: null,
    });
    expect((list.result as { recipes: Array<{ stepsPreview: string[] }> }).recipes[0]?.stepsPreview).toEqual([
      "User asked: Prepare my weekly summary",
      "Agent action: wrote summary.md",
      "Agent replied: Summary ready.",
    ]);

    const got = await dispatch({ id: 3, method: "recipes.get", params: { id } }, c);
    expect(got.ok).toBe(true);
    if (!got.ok) throw new Error("unreachable");
    expect(JSON.stringify(got.result)).toContain("normal consent gate");

    const deleted = await dispatch({ id: 4, method: "recipes.delete", params: { id } }, c);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) throw new Error("unreachable");
    expect((deleted.result as { deleted: boolean }).deleted).toBe(true);
  });

  test("recipes.export returns a shareable envelope without local history", async () => {
    const c = ctx();
    const id = await createRecipe(c);

    const exported = await dispatch({ id: 9, method: "recipes.export", params: { id } }, c);

    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error("unreachable");
    const result = exported.result as { share: Record<string, unknown>; shareText: string };
    expect(result.share).toMatchObject({ type: "wotann.recipe", version: 1, name: "Weekly summary" });
    expect(result.share).not.toHaveProperty("id");
    expect(result.share).not.toHaveProperty("sourceSessionId");
    expect(result.share).not.toHaveProperty("runCount");
    expect(result.share).not.toHaveProperty("preapprovedAt");
    expect(result.shareText).toContain('"type": "wotann.recipe"');
  });

  test("recipes.import creates a fresh active recipe from a shared envelope", async () => {
    const c = ctx();
    const imported = await dispatch({
      id: 10,
      method: "recipes.import",
      params: {
        share: {
          type: "wotann.recipe",
          version: 1,
          name: "Shared weekly summary",
          description: "Imported recipe",
          prompt: "Repeat the summary workflow.",
          steps: ["User asked: Prepare my weekly summary"],
        },
      },
    }, c);

    expect(imported.ok).toBe(true);
    if (!imported.ok) throw new Error("unreachable");
    const recipe = (imported.result as { recipe: { id: string; sourceSessionId: string; status: string; preapprovedAt: string | null } }).recipe;
    expect(recipe.id).toStartWith("rcp_");
    expect(recipe.sourceSessionId).toBe("");
    expect(recipe.status).toBe("active");
    expect(recipe.preapprovedAt).toBe(null);
  });

  test("recipes.schedule creates a prepare-mode standing goal from an active recipe", async () => {
    const c = ctx();
    const id = await createRecipe(c);

    const scheduled = await dispatch({
      id: 11,
      method: "recipes.schedule",
      params: { id, cadence: "weekdays" },
    }, c);

    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) throw new Error("unreachable");
    const result = scheduled.result as { goal: { title: string; prompt: string; cadence: string; mode: string }; recipeId: string };
    expect(result.recipeId).toBe(id);
    expect(result.goal.title).toBe("Weekly summary");
    expect(result.goal.cadence).toBe("weekdays");
    expect(result.goal.mode).toBe("prepare");
    expect(result.goal.prompt).toContain("scheduled run of the saved recipe");
    expect(result.goal.prompt).toContain("Repeat this saved recipe");

    const goals = await dispatch({ id: 12, method: "goals.list", params: {} }, c);
    expect(goals.ok).toBe(true);
    if (!goals.ok) throw new Error("unreachable");
    expect((goals.result as { goals: Array<{ title: string; cadence: string; mode: string }> }).goals[0]).toMatchObject({
      title: "Weekly summary",
      cadence: "weekdays",
      mode: "prepare",
    });
  });

  test("recipes.schedule can create a file-change triggered standing goal", async () => {
    const c = ctx();
    const id = await createRecipe(c);

    const scheduled = await dispatch({
      id: 121,
      method: "recipes.schedule",
      params: { id, cadence: "daily", trigger: { kind: "file_change", path: "inbox.md" } },
    }, c);

    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) throw new Error("unreachable");
    expect((scheduled.result as { goal: { cadence: string; trigger: unknown; mode: string } }).goal).toMatchObject({
      cadence: "manual",
      trigger: { kind: "file_change", path: "inbox.md", settleSeconds: 5 },
      mode: "prepare",
    });
  });

  test("recipes.schedule can create an app-event triggered standing goal", async () => {
    const c = ctx();
    const id = await createRecipe(c);

    const scheduled = await dispatch({
      id: 122,
      method: "recipes.schedule",
      params: { id, cadence: "daily", trigger: { kind: "app_event", event: "Calendar: meeting starts" } },
    }, c);

    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) throw new Error("unreachable");
    expect((scheduled.result as { goal: { cadence: string; trigger: unknown; mode: string } }).goal).toMatchObject({
      cadence: "manual",
      trigger: { kind: "app_event", event: "Calendar: meeting starts" },
      mode: "prepare",
    });
  });

  test("recipes.schedule refuses draft recipes", async () => {
    const c = ctx();
    await writeRecipes(recipesPath, [{
      id: "draft",
      name: "Draft recipe",
      description: "",
      status: "draft",
      sourceSessionId: "demo",
      prompt: "Do the draft.",
      steps: ["Draft step"],
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      runCount: 0,
      lastRunAt: null,
      runs: [],
      preapprovedAt: null,
    }]);

    const res = await dispatch({ id: 13, method: "recipes.schedule", params: { id: "draft" } }, c);

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });

  test("recipes.schedule requires preapproval for action-mode standing goals", async () => {
    const c = ctx();
    const id = await createRecipe(c);

    const rejected = await dispatch({ id: 14, method: "recipes.schedule", params: { id, mode: "act" } }, c);
    expect(rejected.ok).toBe(false);
    if (rejected.ok) throw new Error("unreachable");
    expect(rejected.error.code).toBe("invalid_params");
    expect(rejected.error.message).toContain("pre-approved");

    const approved = await dispatch({ id: 15, method: "recipes.preapprove", params: { id, enabled: true } }, c);
    expect(approved.ok).toBe(true);
    if (!approved.ok) throw new Error("unreachable");
    const approvedRecipe = (approved.result as { preapproved: boolean; recipe: { preapprovedAt: string | null } }).recipe;
    expect(typeof approvedRecipe.preapprovedAt).toBe("string");

    const scheduled = await dispatch({ id: 16, method: "recipes.schedule", params: { id, mode: "act", cadence: "weekly" } }, c);
    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) throw new Error("unreachable");
    expect((scheduled.result as { goal: { mode: string; cadence: string; recipeId: string | null }; preapprovedAt: string | null }).goal).toMatchObject({
      mode: "act",
      cadence: "weekly",
      recipeId: id,
    });
    expect(typeof (scheduled.result as { preapprovedAt: string | null }).preapprovedAt).toBe("string");

    const triggered = await dispatch({
      id: 161,
      method: "recipes.schedule",
      params: { id, mode: "act", trigger: { kind: "file_change", path: "inbox.md", settleSeconds: 1 } },
    }, c);
    expect(triggered.ok).toBe(true);
    if (!triggered.ok) throw new Error("unreachable");
    expect((triggered.result as { goal: { mode: string; cadence: string; trigger: unknown } }).goal).toMatchObject({
      mode: "act",
      cadence: "manual",
      trigger: { kind: "file_change", path: "inbox.md", settleSeconds: 1 },
    });

    const appTriggered = await dispatch({
      id: 162,
      method: "recipes.schedule",
      params: { id, mode: "act", trigger: { kind: "app_event", event: "Mail: unread message" } },
    }, c);
    expect(appTriggered.ok).toBe(true);
    if (!appTriggered.ok) throw new Error("unreachable");
    expect((appTriggered.result as { goal: { mode: string; cadence: string; trigger: unknown } }).goal).toMatchObject({
      mode: "act",
      cadence: "manual",
      trigger: { kind: "app_event", event: "Mail: unread message" },
    });

    const cleared = await dispatch({ id: 17, method: "recipes.preapprove", params: { id, enabled: false } }, c);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) throw new Error("unreachable");
    expect((cleared.result as { preapproved: boolean; recipe: { preapprovedAt: string | null } }).preapproved).toBe(false);
    expect((cleared.result as { recipe: { preapprovedAt: string | null } }).recipe.preapprovedAt).toBe(null);
  });

  test("recipes.preapprove refuses draft recipes", async () => {
    const c = ctx();
    await writeRecipes(recipesPath, [{
      id: "draft",
      name: "Draft recipe",
      description: "",
      status: "draft",
      sourceSessionId: "demo",
      prompt: "Do the draft.",
      steps: ["Draft step"],
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      runCount: 0,
      lastRunAt: null,
      runs: [],
      preapprovedAt: null,
    }]);

    const res = await dispatch({ id: 18, method: "recipes.preapprove", params: { id: "draft", enabled: true } }, c);

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });

  test("recipes.run starts a normal turn in a new session", async () => {
    const c = ctx();
    const id = await createRecipe(c);
    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("run1", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });

    const res = await dispatch({ id: 5, method: "recipes.run", params: { id, sessionId: "run1" } }, c);
    expect(res.ok).toBe(true);
    await done;

    const events = await readEvents(dir, "run1");
    expect(events.map((e) => e.kind)).toContain("recipe_run");
    expect(events.some((e) => e.kind === "user_message" && JSON.stringify(e.data).includes("Weekly summary"))).toBe(true);

    const list = await dispatch({ id: 51, method: "recipes.list", params: {} }, c);
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("unreachable");
    expect((list.result as { recipes: Array<{ runCount: number; lastRunSessionId: string | null; recentRuns: Array<{ sessionId: string }> }> }).recipes[0]).toMatchObject({
      runCount: 1,
      lastRunSessionId: "run1",
      recentRuns: [{ sessionId: "run1" }],
    });
  });

  test("recipes.run refuses draft recipes", async () => {
    const c = ctx();
    await writeRecipes(recipesPath, [{
      id: "draft",
      name: "Draft recipe",
      description: "",
      status: "draft",
      sourceSessionId: "demo",
      prompt: "Do the draft.",
      steps: ["Draft step"],
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      runCount: 0,
      lastRunAt: null,
      runs: [],
      preapprovedAt: null,
    }]);

    const res = await dispatch({ id: 6, method: "recipes.run", params: { id: "draft", sessionId: "run-draft" } }, c);

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });

  test("recipes.activate promotes a draft so it can run", async () => {
    const c = ctx();
    await writeRecipes(recipesPath, [{
      id: "draft",
      name: "Draft recipe",
      description: "",
      status: "draft",
      sourceSessionId: "demo",
      prompt: "Do the draft.",
      steps: ["Draft step"],
      createdAt: "2026-06-07T00:00:00.000Z",
      updatedAt: "2026-06-07T00:00:00.000Z",
      runCount: 0,
      lastRunAt: null,
      runs: [],
      preapprovedAt: null,
    }]);

    const activated = await dispatch({ id: 7, method: "recipes.activate", params: { id: "draft" } }, c);

    expect(activated.ok).toBe(true);
    if (!activated.ok) throw new Error("unreachable");
    expect((activated.result as { activated: boolean; recipe: { status: string } | null }).activated).toBe(true);
    expect((activated.result as { recipe: { status: string } | null }).recipe?.status).toBe("active");

    const done = new Promise<void>((resolve, reject) => {
      c.turns.subscribe("run-activated", {
        send: (event, data) => {
          if (event === "done") resolve();
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });
    const run = await dispatch({ id: 8, method: "recipes.run", params: { id: "draft", sessionId: "run-activated" } }, c);

    expect(run.ok).toBe(true);
    await done;
  });
});

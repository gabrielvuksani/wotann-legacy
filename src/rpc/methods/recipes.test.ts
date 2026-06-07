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

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-recipes-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-rpc-recipes-ws-"));
    recipesPath = join(dir, "recipes.json");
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
    expect((list.result as { recipes: Array<{ id: string }> }).recipes[0]?.id).toBe(id);

    const got = await dispatch({ id: 3, method: "recipes.get", params: { id } }, c);
    expect(got.ok).toBe(true);
    if (!got.ok) throw new Error("unreachable");
    expect(JSON.stringify(got.result)).toContain("normal consent gate");

    const deleted = await dispatch({ id: 4, method: "recipes.delete", params: { id } }, c);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) throw new Error("unreachable");
    expect((deleted.result as { deleted: boolean }).deleted).toBe(true);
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

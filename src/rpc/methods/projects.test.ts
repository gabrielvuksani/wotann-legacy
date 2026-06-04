import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { readEvents } from "../../sessions/store";
import { projectOfSession } from "../../projects/assignment";
import type { Json } from "../../shared/json";

interface Proj {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly instructions: string;
  readonly folder: string | null;
  readonly branch: string | null;
  readonly order: number;
  readonly kind: string;
}

describe("rpc/projects methods", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-proj-rpc-"));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(home, "sessions"),
        workspaceRoot: home,
        projectsPath: join(home, "projects.json"),
      },
      turns: createTurnHub(),
    };
  }

  async function call(c: RpcContext, method: string, params: Record<string, Json>): Promise<unknown> {
    const res = await dispatch({ id: "x", method, params }, c);
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.result;
  }

  async function expectFail(c: RpcContext, method: string, params: Record<string, Json>): Promise<string> {
    const res = await dispatch({ id: "x", method, params }, c);
    if (res.ok) throw new Error(`${method} unexpectedly succeeded`);
    return res.error.code;
  }

  test("projects.create returns a project with defaults (palette color, order 0, context kind)", async () => {
    const c = ctx();
    const { project } = (await call(c, "projects.create", { name: "Lisbon trip" })) as { project: Proj };
    expect(typeof project.id).toBe("string");
    expect(project.name).toBe("Lisbon trip");
    expect(project.color).toBe("#B0552F"); // first palette tone
    expect(project.order).toBe(0);
    expect(project.kind).toBe("context");
    expect(project.instructions).toBe("");
  });

  test("projects.list returns created projects ascending by order, with distinct colors", async () => {
    const c = ctx();
    await call(c, "projects.create", { name: "First" });
    await call(c, "projects.create", { name: "Second" });
    const { projects } = (await call(c, "projects.list", {})) as { projects: Proj[] };
    expect(projects.map((p) => p.name)).toEqual(["First", "Second"]);
    expect(projects.map((p) => p.order)).toEqual([0, 1]);
    expect(projects[0]?.color).not.toBe(projects[1]?.color);
  });

  test("projects.create with a folder is a code project", async () => {
    const c = ctx();
    const { project } = (await call(c, "projects.create", {
      name: "wotann.com",
      folder: "/code/wotann",
      branch: "main",
    })) as { project: Proj };
    expect(project.kind).toBe("code");
    expect(project.folder).toBe("/code/wotann");
    expect(project.branch).toBe("main");
  });

  test("projects.update changes fields; an unknown id is invalid_params", async () => {
    const c = ctx();
    const { project } = (await call(c, "projects.create", { name: "Old" })) as { project: Proj };
    const updated = (await call(c, "projects.update", {
      id: project.id,
      name: "New",
      instructions: "be brief",
    })) as { project: Proj };
    expect(updated.project.name).toBe("New");
    expect(updated.project.instructions).toBe("be brief");
    expect(await expectFail(c, "projects.update", { id: "nope", name: "X" })).toBe("invalid_params");
  });

  test("projects.reorder rewrites order from the given id sequence", async () => {
    const c = ctx();
    const a = (await call(c, "projects.create", { name: "A" })) as { project: Proj };
    const b = (await call(c, "projects.create", { name: "B" })) as { project: Proj };
    const { projects } = (await call(c, "projects.reorder", {
      orderedIds: [b.project.id, a.project.id],
    })) as { projects: Proj[] };
    expect(projects.map((p) => p.name)).toEqual(["B", "A"]);
    expect(projects.map((p) => p.order)).toEqual([0, 1]);
  });

  test("session.assign files a chat under a project (a project_assigned event in its log)", async () => {
    const c = ctx();
    const { project } = (await call(c, "projects.create", { name: "Trip" })) as { project: Proj };
    const result = (await call(c, "session.assign", { sessionId: "s1", projectId: project.id })) as { ok: boolean };
    expect(result.ok).toBe(true);
    const events = await readEvents(join(home, "sessions"), "s1");
    expect(projectOfSession(events)).toBe(project.id);
  });

  test("session.assign to an unknown project is invalid_params (no event written)", async () => {
    const c = ctx();
    expect(await expectFail(c, "session.assign", { sessionId: "s2", projectId: "ghost" })).toBe("invalid_params");
    expect(await readEvents(join(home, "sessions"), "s2")).toEqual([]);
  });

  test("session.assign with null clears the project (a loose chat again)", async () => {
    const c = ctx();
    const { project } = (await call(c, "projects.create", { name: "Trip" })) as { project: Proj };
    await call(c, "session.assign", { sessionId: "s3", projectId: project.id });
    await call(c, "session.assign", { sessionId: "s3", projectId: null });
    const events = await readEvents(join(home, "sessions"), "s3");
    expect(projectOfSession(events)).toBeNull();
  });
});

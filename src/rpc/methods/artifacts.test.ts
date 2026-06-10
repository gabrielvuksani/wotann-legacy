import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import type { Json } from "../../shared/json";

type WireArtifact = {
  id: string;
  type: string;
  title: string;
  content: string;
  sessionId: string;
  versions?: Array<{ content: string; at: string }>;
};

describe("rpc/artifacts methods", () => {
  let home: string;
  let artifactsPath: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-artifacts-rpc-"));
    artifactsPath = join(home, "artifacts.json");
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  function ctx(withStore = true): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(home, "sessions"),
        workspaceRoot: home,
        ...(withStore ? { artifactsPath } : {}),
      },
      turns: createTurnHub(),
    };
  }

  async function call(method: string, params: Record<string, Json>): Promise<unknown> {
    const res = await dispatch({ id: "x", method, params }, ctx());
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.result;
  }

  test("upsert creates, then patches the same id and records a version", async () => {
    const created = (await call("artifacts.upsert", {
      title: "Trip plan",
      content: "Day one: Porto.",
      sessionId: "s1",
    })) as { artifact: WireArtifact | null };
    expect(created.artifact).toMatchObject({ type: "document", title: "Trip plan", content: "Day one: Porto." });
    const id = created.artifact?.id ?? "";
    expect(id).not.toBe("");

    const patched = (await call("artifacts.upsert", {
      id,
      title: "Trip plan",
      content: "Day one: Porto. Day two: Douro.",
      sessionId: "s1",
    })) as { artifact: WireArtifact | null };
    expect(patched.artifact).toMatchObject({ id, content: "Day one: Porto. Day two: Douro." });
    expect(patched.artifact?.versions?.map((v) => v.content)).toEqual(["Day one: Porto."]);
  });

  test("list and get expose the saved artifact; delete removes it", async () => {
    const created = (await call("artifacts.upsert", {
      title: "Receipt draft",
      content: "Dear support,",
      sessionId: "s2",
    })) as { artifact: WireArtifact | null };
    const id = created.artifact?.id ?? "";

    const listed = (await call("artifacts.list", {})) as { artifacts: Array<{ id: string; title: string }> };
    expect(listed.artifacts.map((a) => a.id)).toEqual([id]);

    const bySession = (await call("artifacts.list", { sessionId: "nope" })) as { artifacts: unknown[] };
    expect(bySession.artifacts).toEqual([]);

    const got = (await call("artifacts.get", { id })) as { artifact: WireArtifact | null };
    expect(got.artifact).toMatchObject({ id, title: "Receipt draft" });

    const deleted = (await call("artifacts.delete", { id })) as { deleted: boolean };
    expect(deleted.deleted).toBe(true);
    const gone = (await call("artifacts.get", { id })) as { artifact: WireArtifact | null };
    expect(gone.artifact).toBeNull();
    const again = (await call("artifacts.delete", { id })) as { deleted: boolean };
    expect(again.deleted).toBe(false);
  });

  test("upsert without a configured store is invalid_params", async () => {
    const res = await dispatch(
      { id: "u", method: "artifacts.upsert", params: { title: "x", content: "y", sessionId: "s" } },
      ctx(false),
    );
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});

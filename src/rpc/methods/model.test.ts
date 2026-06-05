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
import { modelOfSession } from "../../providers/selection";
import type { Json } from "../../shared/json";

describe("rpc/model methods", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-model-rpc-"));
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

  test("models.list returns the catalog with a default id that is in the list", async () => {
    const c = ctx();
    const r = (await call(c, "models.list", {})) as { models: { id: string }[]; defaultModel: string };
    expect(r.models.length).toBeGreaterThan(0);
    expect(r.defaultModel).toBe("gpt-5.5");
    expect(r.models.some((m) => m.id === r.defaultModel)).toBe(true);
  });

  test("session.model writes a model_set the driver projection can read back", async () => {
    const c = ctx();
    const res = (await call(c, "session.model", {
      sessionId: "s1",
      model: "gpt-5.5-codex",
      effort: "high",
    })) as { ok: boolean };
    expect(res.ok).toBe(true);
    const events = await readEvents(join(home, "sessions"), "s1");
    expect(modelOfSession(events)).toEqual({ model: "gpt-5.5-codex", effort: "high" });
  });

  test("session.model without an effort sets just the model", async () => {
    const c = ctx();
    await call(c, "session.model", { sessionId: "s2", model: "gpt-5.5" });
    expect(modelOfSession(await readEvents(join(home, "sessions"), "s2"))).toEqual({ model: "gpt-5.5" });
  });

  test("session.model rejects an empty model and an unknown effort (invalid_params)", async () => {
    const c = ctx();
    expect(await expectFail(c, "session.model", { sessionId: "s3", model: "" })).toBe("invalid_params");
    expect(await expectFail(c, "session.model", { sessionId: "s3", model: "gpt-5.5", effort: "turbo" })).toBe(
      "invalid_params",
    );
  });
});

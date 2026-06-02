import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch, methodNames } from "./dispatch";
import type { RpcContext } from "./method";
import { scriptedProvider } from "../providers/scripted";
import type { ModelProvider } from "../providers/types";
import { defaultRegistry } from "../tools/index";

describe("rpc/dispatch (generated router)", () => {
  let dir: string;
  let ws: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-"));
    ws = await mkdtemp(join(tmpdir(), "agentic-rpcws-"));
    await writeFile(join(ws, "notes.md"), "buy milk", "utf8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(ws, { recursive: true, force: true });
  });

  function ctx(provider: ModelProvider): RpcContext {
    return {
      services: { provider, registry: defaultRegistry(), sessionsDir: dir, workspaceRoot: ws },
    };
  }

  test("the generated router exposes the three methods", () => {
    expect(methodNames()).toEqual(["chat.send", "health", "session.history"]);
  });

  test("health returns ok", async () => {
    const res = await dispatch(
      { id: 1, method: "health", params: {} },
      ctx(scriptedProvider([])),
    );
    expect(res).toEqual({ id: 1, ok: true, result: { status: "ok" } });
  });

  test("chat.send runs a turn and returns the reply", async () => {
    const res = await dispatch(
      { id: "a", method: "chat.send", params: { sessionId: "s1", text: "hi" } },
      ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }])),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect((res.result as { reply: string }).reply).toBe("Hello!");
  });

  test("session.history returns the logged events", async () => {
    const c = ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }]));
    await dispatch({ id: 1, method: "chat.send", params: { sessionId: "s2", text: "hi" } }, c);
    const res = await dispatch({ id: 2, method: "session.history", params: { sessionId: "s2" } }, c);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const events = (res.result as { events: { kind: string }[] }).events;
    expect(events.map((e) => e.kind)).toContain("assistant_message");
  });

  test("an unknown method becomes a method_not_found failure", async () => {
    const res = await dispatch({ id: 1, method: "nope", params: {} }, ctx(scriptedProvider([])));
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("method_not_found");
  });

  test("invalid params become an invalid_params failure", async () => {
    const res = await dispatch(
      { id: 1, method: "chat.send", params: { sessionId: "s" } },
      ctx(scriptedProvider([])),
    );
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});

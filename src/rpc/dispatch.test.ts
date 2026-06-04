import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch, methodNames } from "./dispatch";
import type { RpcContext } from "./method";
import { createTurnHub } from "./turns";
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
      turns: createTurnHub(),
    };
  }

  // chat.send now streams: it returns {turnId, accepted} immediately, and the turn runs in the
  // background, publishing its progress and a final `done` event (the TurnResult) to the hub.
  async function sendAndAwaitDone(
    c: RpcContext,
    sessionId: string,
    text: string,
  ): Promise<{ ok?: boolean; reply?: string }> {
    const done = new Promise<{ ok?: boolean; reply?: string }>((resolve, reject) => {
      c.turns.subscribe(sessionId, {
        send: (event, data) => {
          if (event === "done") resolve(data as { ok?: boolean; reply?: string });
          if (event === "error") reject(new Error((data as { message?: string }).message ?? "turn error"));
        },
        close: () => {},
      });
    });
    const res = await dispatch({ id: "x", method: "chat.send", params: { sessionId, text } }, c);
    expect(res.ok).toBe(true);
    return done;
  }

  test("the generated router exposes every method", () => {
    expect(methodNames()).toEqual(["chat.approve", "chat.cancel", "chat.send", "health", "session.history"]);
  });

  test("health returns ok", async () => {
    const res = await dispatch({ id: 1, method: "health", params: {} }, ctx(scriptedProvider([])));
    expect(res).toEqual({ id: 1, ok: true, result: { status: "ok" } });
  });

  test("chat.send returns a turnId immediately (fire-and-forget)", async () => {
    const res = await dispatch(
      { id: "a", method: "chat.send", params: { sessionId: "s1", text: "hi" } },
      ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }])),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(typeof (res.result as { turnId: string }).turnId).toBe("string");
    expect((res.result as { accepted: boolean }).accepted).toBe(true);
  });

  test("chat.send streams a turn whose reply arrives on the channel as a done event", async () => {
    const c = ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }]));
    const result = await sendAndAwaitDone(c, "s1b", "hi");
    expect(result.ok).toBe(true);
    expect(result.reply).toBe("Hello!");
  });

  test("session.history returns the logged events (after the streamed turn settles)", async () => {
    const c = ctx(scriptedProvider([{ content: "Hello!", toolCalls: [] }]));
    await sendAndAwaitDone(c, "s2", "hi");
    const res = await dispatch({ id: 2, method: "session.history", params: { sessionId: "s2" } }, c);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const events = (res.result as { events: { kind: string }[] }).events;
    expect(events.map((e) => e.kind)).toContain("assistant_message");
  });

  test("a second chat.send for a busy session is refused (one turn per session)", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gated: ModelProvider = {
      id: "scripted",
      async complete() {
        await gate; // park the first turn so it stays "active"
        return { content: "done", toolCalls: [] };
      },
    };
    const c = ctx(gated);
    const settled = new Promise<void>((resolve) => {
      c.turns.subscribe("busy", { send: (e) => (e === "done" ? resolve() : undefined), close: () => {} });
    });

    const first = await dispatch({ id: 1, method: "chat.send", params: { sessionId: "busy", text: "one" } }, c);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("unreachable");
    expect((first.result as { accepted?: boolean }).accepted).toBe(true);

    const second = await dispatch({ id: 2, method: "chat.send", params: { sessionId: "busy", text: "two" } }, c);
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("unreachable");
    expect((second.result as { accepted?: boolean }).accepted).toBe(false);

    release();
    await settled; // let the first turn finish before cleanup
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

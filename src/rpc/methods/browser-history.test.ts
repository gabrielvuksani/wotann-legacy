import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendEvent } from "../../sessions/store";
import { scriptedProvider } from "../../providers/scripted";
import { dispatch, methodNames } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc/browser.history", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-browser-history-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: { list: () => [], get: () => undefined, has: () => false, riskOf: () => "destructive" },
        rpcMethodNames: methodNames(),
        sessionsDir: dir,
        workspaceRoot: dir,
      },
      turns: createTurnHub(),
    };
  }

  test("returns browser-only history newest first", async () => {
    await appendEvent(dir, "old", { kind: "user_message", data: { text: "Old page" }, at: "2026-06-08T00:00:00.000Z" });
    await appendEvent(dir, "old", { kind: "tool_call", data: { id: "r", name: "browse_read", arguments: { url: "https://old.example" } }, at: "2026-06-08T00:00:01.000Z" });
    await appendEvent(dir, "old", { kind: "tool_result", data: { id: "r", ok: true, content: "old", data: { url: "https://old.example", pageState: "page-old" } }, at: "2026-06-08T00:00:02.000Z" });
    await appendEvent(dir, "new", { kind: "user_message", data: { text: "New page" }, at: "2026-06-08T00:01:00.000Z" });
    await appendEvent(dir, "new", { kind: "tool_call", data: { id: "f", name: "files_read", arguments: { path: "notes.md" } }, at: "2026-06-08T00:01:01.000Z" });
    await appendEvent(dir, "new", { kind: "tool_call", data: { id: "c", name: "browse_click", arguments: { role: "button", name: "Buy" } }, at: "2026-06-08T00:01:02.000Z" });
    await appendEvent(dir, "new", { kind: "tool_result", data: { id: "c", ok: false, content: "blocked", data: { url: "https://new.example", pageState: "page-new" } }, at: "2026-06-08T00:01:03.000Z" });

    const res = await dispatch({ id: "b", method: "browser.history", params: { limit: 10 } }, ctx());
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const history = (res.result as { history: Array<{ sessionId: string; toolName: string; ok: boolean | null }> }).history;
    expect(history.map((entry) => `${entry.sessionId}:${entry.toolName}:${entry.ok}`)).toEqual([
      "new:browse_click:false",
      "old:browse_read:true",
    ]);
  });

  test("filters browser history for app review surfaces", async () => {
    await appendEvent(dir, "docs", { kind: "user_message", data: { text: "Read the docs" }, at: "2026-06-08T00:00:00.000Z" });
    await appendEvent(dir, "docs", { kind: "tool_call", data: { id: "r", name: "browse_read", arguments: { url: "https://docs.example.com/guide" } }, at: "2026-06-08T00:00:01.000Z" });
    await appendEvent(dir, "docs", { kind: "tool_result", data: { id: "r", ok: true, content: "docs", data: { url: "https://docs.example.com/guide", pageState: "docs-page" } }, at: "2026-06-08T00:00:02.000Z" });

    await appendEvent(dir, "shop", { kind: "user_message", data: { text: "Refund the order" }, at: "2026-06-08T00:01:00.000Z" });
    await appendEvent(dir, "shop", { kind: "tool_call", data: { id: "x", name: "browse_execute", arguments: { intent: "Refund order" } }, at: "2026-06-08T00:01:01.000Z" });
    await appendEvent(dir, "shop", {
      kind: "tool_result",
      data: {
        id: "x",
        ok: false,
        content: "failed",
        data: {
          verified: false,
          url: "https://shop.example.com/orders",
          pageState: "shop-order",
          steps: [{ action: "click", intent: "Click refund order", ok: false }],
          rollback: { attempted: true, actionCount: 1, undoneCount: 0, ok: false, error: "still changed" },
        },
      },
      at: "2026-06-08T00:01:02.000Z",
    });

    await appendEvent(dir, "billing", { kind: "user_message", data: { text: "Check billing" }, at: "2026-06-08T00:02:00.000Z" });
    await appendEvent(dir, "billing", { kind: "tool_call", data: { id: "b", name: "browse_execute", arguments: { intent: "Check billing status" } }, at: "2026-06-08T00:02:01.000Z" });
    await appendEvent(dir, "billing", {
      kind: "tool_result",
      data: {
        id: "b",
        ok: true,
        content: "verified",
        data: {
          verified: true,
          url: "https://billing.example.com/status",
          pageState: "billing-status",
          steps: [{ action: "read", intent: "Read billing status", ok: true }],
          rollback: { attempted: false, actionCount: 0, undoneCount: 0, ok: true },
        },
      },
      at: "2026-06-08T00:02:02.000Z",
    });

    const actions = await dispatch({ id: "a", method: "browser.history", params: { kind: "action", limit: 10 } }, ctx());
    expect(actions.ok).toBe(true);
    if (!actions.ok) throw new Error("unreachable");
    expect((actions.result as { history: Array<{ sessionId: string }> }).history.map((entry) => entry.sessionId)).toEqual([
      "billing",
      "shop",
    ]);

    const failedShop = await dispatch({
      id: "f",
      method: "browser.history",
      params: { host: "shop.example.com", query: "refund order", ok: false, rollback: "failed", limit: 10 },
    }, ctx());
    expect(failedShop.ok).toBe(true);
    if (!failedShop.ok) throw new Error("unreachable");
    expect((failedShop.result as { history: Array<{ sessionId: string; verified: boolean | null }> }).history).toEqual([
      expect.objectContaining({ sessionId: "shop", verified: false }),
    ]);

    const verified = await dispatch({ id: "v", method: "browser.history", params: { verified: true, limit: 10 } }, ctx());
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error("unreachable");
    expect((verified.result as { history: Array<{ sessionId: string }> }).history.map((entry) => entry.sessionId)).toEqual(["billing"]);
  });
});

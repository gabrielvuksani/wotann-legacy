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
});

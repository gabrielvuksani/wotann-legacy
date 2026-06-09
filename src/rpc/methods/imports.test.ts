import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools";
import { dispatch, methodNames } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc/imports", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-rpc-imports-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        rpcMethodNames: methodNames(),
        sessionsDir: join(dir, "sessions"),
        workspaceRoot: dir,
      },
      turns: createTurnHub(),
    };
  }

  test("previews and imports a local JSONL conversation", async () => {
    const path = join(dir, "conversation.jsonl");
    await writeFile(path, [
      JSON.stringify({ role: "user", content: "Move recipes next to memory", createdAt: "2026-06-04T09:00:00.000Z" }),
      JSON.stringify({ role: "assistant", content: "I'll update the iOS IA.", createdAt: "2026-06-04T09:00:02.000Z" }),
      "",
    ].join("\n"), "utf8");

    const preview = await dispatch({ id: "p", method: "imports.preview", params: { path } }, ctx());
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error("unreachable");
    expect(preview.result).toMatchObject({
      source: "generic",
      messageCount: 2,
      firstUserText: "Move recipes next to memory",
    });

    const run = await dispatch({ id: "r", method: "imports.run", params: { path } }, ctx());
    expect(run.ok).toBe(true);
    if (!run.ok) throw new Error("unreachable");
    expect(run.result).toMatchObject({ imported: true, skippedReason: null });

    const list = await dispatch({ id: "s", method: "sessions.list", params: {} }, ctx());
    expect(list.ok).toBe(true);
    if (!list.ok) throw new Error("unreachable");
    const sessions = (list.result as { sessions: Array<{ title: string; messageCount: number }> }).sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ title: "Move recipes next", messageCount: 1 });
  });

  test("rejects relative and non-jsonl paths", async () => {
    const relative = await dispatch({ id: "p", method: "imports.preview", params: { path: "conversation.jsonl" } }, ctx());
    expect(relative.ok).toBe(false);
    if (relative.ok) throw new Error("unreachable");
    expect(relative.error.code).toBe("invalid_params");
    expect(relative.error.message).toContain("absolute");

    const nonJsonl = await dispatch({ id: "p2", method: "imports.preview", params: { path: join(dir, "conversation.txt") } }, ctx());
    expect(nonJsonl.ok).toBe(false);
    if (nonJsonl.ok) throw new Error("unreachable");
    expect(nonJsonl.error.code).toBe("invalid_params");
    expect(nonJsonl.error.message).toContain(".jsonl");
  });
});

import { afterEach, describe, expect, test, beforeEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { appendEvent } from "../../sessions/store";
import { defaultRegistry } from "../../tools/index";
import type { Json } from "../../shared/json";

type WireMemoryRecallSummary = {
  turnCount: number;
  memoryUseCount: number;
  uniqueMemoryCount: number;
  topMemories: Array<{
    id: string;
    useCount: number;
    sessionCount: number;
    lastUsedAt: string;
  }>;
  topSources: Array<{
    source: string;
    useCount: number;
    memoryCount: number;
    lastUsedAt: string;
  }>;
};

describe("rpc/memory.recallSummary", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-mem-summary-"));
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

  async function call(method: string, params: Record<string, Json>): Promise<unknown> {
    const res = await dispatch({ id: "x", method, params }, ctx());
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.result;
  }

  test("aggregates the memories and sources repeatedly used", async () => {
    await appendEvent(join(home, "sessions"), "trip-chat", {
      kind: "user_message",
      data: { text: "Plan Porto" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "trip-chat", {
      kind: "memory_recalled",
      data: {
        totalCount: 2,
        memories: [
          { id: "mem-1", kind: "profile", text: "Gabriel lives in Toronto.", source: "user", createdAt: "2026-05-31T12:00:00.000Z" },
          { id: "mem-2", kind: "preference", text: "Gabriel prefers concise status updates.", source: "manual", createdAt: "2026-06-01T09:00:00.000Z" },
        ],
      },
      at: "2026-06-01T10:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "mail-chat", {
      kind: "user_message",
      data: { text: "Draft follow up" },
      at: "2026-06-02T09:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "mail-chat", {
      kind: "memory_recalled",
      data: {
        totalCount: 1,
        memories: [
          { id: "mem-2", kind: "preference", text: "Gabriel prefers concise status updates.", source: "manual", createdAt: "2026-06-01T09:00:00.000Z" },
        ],
      },
      at: "2026-06-02T09:01:00.000Z",
    });

    const summary = (await call("memory.recallSummary", { limit: 10 })) as WireMemoryRecallSummary;

    expect(summary.turnCount).toBe(2);
    expect(summary.memoryUseCount).toBe(3);
    expect(summary.uniqueMemoryCount).toBe(2);
    expect(summary.topMemories[0]).toMatchObject({
      id: "mem-2",
      useCount: 2,
      sessionCount: 2,
      lastUsedAt: "2026-06-02T09:01:00.000Z",
    });
    expect(summary.topSources[0]).toEqual({
      source: "manual",
      useCount: 2,
      memoryCount: 1,
      lastUsedAt: "2026-06-02T09:01:00.000Z",
    });
  });
});

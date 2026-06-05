import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { defaultRegistry } from "../../tools/index";
import { openMemoryStore } from "../../memory/store";
import type { MemoryStore } from "../../memory/types";
import type { Json } from "../../shared/json";

type WireMemory = { id: string; kind: string; text: string; source: string; createdAt: string };

describe("rpc/memory methods", () => {
  let home: string;
  let memory: MemoryStore;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-mem-rpc-"));
    memory = openMemoryStore(join(home, "memory.db"));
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
        memory,
      },
      turns: createTurnHub(),
    };
  }

  async function call(method: string, params: Record<string, Json>): Promise<unknown> {
    const res = await dispatch({ id: "x", method, params }, ctx());
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.result;
  }

  test("memory.list returns what was remembered, most recent first", async () => {
    memory.remember({ kind: "fact", text: "Gabriel prefers immutable data", source: "test" });
    memory.remember({ kind: "preference", text: "Use Opus for everything", source: "test" });
    const { memories } = (await call("memory.list", {})) as { memories: WireMemory[] };
    expect(memories.length).toBe(2);
    expect(memories[0]?.text).toBe("Use Opus for everything"); // most recent first
    expect(memories[0]?.kind).toBe("preference");
    expect(typeof memories[0]?.id).toBe("string");
  });

  test("memory.forget removes a memory by id", async () => {
    const rec = memory.remember({ kind: "fact", text: "to be forgotten", source: "test" });
    const { forgotten } = (await call("memory.forget", { id: rec.id })) as { forgotten: boolean };
    expect(forgotten).toBe(true);
    const { memories } = (await call("memory.list", {})) as { memories: WireMemory[] };
    expect(memories.find((m) => m.id === rec.id)).toBeUndefined();
  });
});

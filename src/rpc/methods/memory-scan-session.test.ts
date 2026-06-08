import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeMemoryPrivacy } from "../../memory/privacy";
import { openMemoryStore } from "../../memory/store";
import type { MemoryStore } from "../../memory/types";
import { scriptedProvider } from "../../providers/scripted";
import { appendEvent, readEvents } from "../../sessions/store";
import type { Json } from "../../shared/json";
import { defaultRegistry } from "../../tools";
import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc memory.scanSession", () => {
  let home: string;
  let sessionsDir: string;
  let memoryPrivacyPath: string;
  let memory: MemoryStore;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-memory-scan-"));
    sessionsDir = join(home, "sessions");
    memoryPrivacyPath = join(home, "memory-privacy.json");
    memory = openMemoryStore(join(home, "memory.db"));
  });

  afterEach(async () => {
    memory.close();
    await rm(home, { recursive: true, force: true });
  });

  function ctx(extra: Partial<RpcContext["services"]> = {}): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir,
        workspaceRoot: home,
        memory,
        memoryPrivacyPath,
        ...extra,
      },
      turns: createTurnHub(),
    };
  }

  async function scan(extra: Partial<RpcContext["services"]> = {}): Promise<Record<string, Json>> {
    const res = await dispatch({ id: "scan", method: "memory.scanSession", params: { sessionId: "chat1" } }, ctx(extra));
    if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
    return res.result as Record<string, Json>;
  }

  async function seedConversation(): Promise<void> {
    await appendEvent(sessionsDir, "chat1", { kind: "user_message", data: { text: "My name is Gabriel." } });
    await appendEvent(sessionsDir, "chat1", { kind: "assistant_message", data: { text: "Nice to meet you." } });
  }

  test("saves memories from an existing conversation and logs a scan receipt", async () => {
    await seedConversation();
    const result = await scan({
      captureMemory: () => [{ kind: "profile", text: "Your name is Gabriel" }],
      extractMemory: async () => [{ kind: "preference", text: "You prefer aisle seats" }],
    });

    expect(result["scannedTurns"]).toBe(1);
    expect(result["capturedCount"]).toBe(2);
    expect((result["captured"] as Array<{ text: string }>).map((m) => m.text).sort()).toEqual([
      "You prefer aisle seats",
      "Your name is Gabriel",
    ]);
    expect(memory.search("aisle").map((m) => m.text)).toEqual(["You prefer aisle seats"]);

    const receipt = (await readEvents(sessionsDir, "chat1")).find((event) => event.kind === "memory_scan");
    expect(receipt?.data).toMatchObject({ scannedTurns: 1, capturedCount: 2, suggestedCount: 0 });
  });

  test("queues suggestions in review mode and respects disabled capture kinds", async () => {
    await seedConversation();
    await writeMemoryPrivacy(memoryPrivacyPath, {
      storage: "local_plaintext",
      sync: "off",
      learning: "review",
      retentionDays: null,
      captureKinds: ["preference"],
    });

    const result = await scan({
      extractMemory: async () => [
        { kind: "preference", text: "You prefer quiet hotels" },
        { kind: "fact", text: "Your renewal is due Friday" },
      ],
    });

    expect(result["capturedCount"]).toBe(0);
    expect(result["suggestedCount"]).toBe(1);
    expect(result["skippedKindCount"]).toBe(1);
    expect(memory.all()).toEqual([]);
    expect(memory.suggestions().map((m) => m.text)).toEqual(["You prefer quiet hotels"]);
  });

  test("learning paused records a no-write scan receipt", async () => {
    await seedConversation();
    await writeMemoryPrivacy(memoryPrivacyPath, {
      storage: "local_plaintext",
      sync: "off",
      learning: "off",
      retentionDays: null,
      captureKinds: ["profile", "preference", "fact", "episode"],
    });

    const result = await scan({
      captureMemory: () => [{ kind: "profile", text: "Your name is Gabriel" }],
    });

    expect(result["capturedCount"]).toBe(0);
    expect(result["skippedReason"]).toBe("learning_paused");
    expect(memory.all()).toEqual([]);
  });
});

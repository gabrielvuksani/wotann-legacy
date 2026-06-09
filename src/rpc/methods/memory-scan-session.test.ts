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

  function ctx(extra: Partial<RpcContext["services"]> = {}, turns = createTurnHub()): RpcContext {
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
      turns,
    };
  }

  async function scan(extra: Partial<RpcContext["services"]> = {}): Promise<Record<string, Json>> {
    const res = await dispatch({ id: "scan", method: "memory.scanSession", params: { sessionId: "chat1" } }, ctx(extra));
    if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
    return res.result as Record<string, Json>;
  }

  async function scanRecent(extra: Partial<RpcContext["services"]> = {}, turns = createTurnHub()): Promise<Record<string, Json>> {
    const res = await dispatch({ id: "scan-recent", method: "memory.scanRecent", params: { limit: 2 } }, ctx(extra, turns));
    if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
    return res.result as Record<string, Json>;
  }

  async function seedConversation(sessionId = "chat1", userText = "My name is Gabriel.", at = "2026-06-07T00:00:00.000Z"): Promise<void> {
    await appendEvent(sessionsDir, sessionId, { at, kind: "user_message", data: { text: userText } });
    await appendEvent(sessionsDir, sessionId, { at, kind: "assistant_message", data: { text: "Nice to meet you." } });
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

  test("scanRecent backfills newest conversations with the same privacy receipts", async () => {
    await seedConversation("older", "Remember that my passport expires in September.", "2026-06-07T00:00:00.000Z");
    await seedConversation("newer", "My name is Gabriel.", "2026-06-07T01:00:00.000Z");

    const result = await scanRecent({
      captureMemory: (text) => text.includes("passport")
        ? [{ kind: "fact", text: "Your passport expires in September" }]
        : [{ kind: "profile", text: "Your name is Gabriel" }],
    });

    expect(result["scannedSessions"]).toBe(2);
    expect(result["scannedTurns"]).toBe(2);
    expect(result["capturedCount"]).toBe(2);
    expect((result["sessions"] as Array<{ sessionId: string; capturedCount: number }>).map((s) => s.sessionId)).toEqual(["newer", "older"]);
    expect(memory.search("passport").map((m) => m.text)).toEqual(["Your passport expires in September"]);
    expect((await readEvents(sessionsDir, "newer")).some((event) => event.kind === "memory_scan")).toBe(true);
    expect((await readEvents(sessionsDir, "older")).some((event) => event.kind === "memory_scan")).toBe(true);
  });

  test("scanRecent skips active conversations instead of racing a live turn", async () => {
    await seedConversation("active", "My name is Active.", "2026-06-07T02:00:00.000Z");
    await seedConversation("next", "My name is Gabriel.", "2026-06-07T01:00:00.000Z");
    const turns = createTurnHub();
    turns.begin("active");

    const result = await scanRecent({
      captureMemory: (text) => text.includes("Active")
        ? [{ kind: "profile", text: "Your name is Active" }]
        : [{ kind: "profile", text: "Your name is Gabriel" }],
    }, turns);

    expect(result["skippedRunningCount"]).toBe(1);
    expect(result["scannedSessions"]).toBe(1);
    expect((result["sessions"] as Array<{ sessionId: string }>).map((s) => s.sessionId)).toEqual(["next"]);
    expect(memory.all().map((m) => m.text)).toEqual(["Your name is Gabriel"]);
    expect((await readEvents(sessionsDir, "active")).some((event) => event.kind === "memory_scan")).toBe(false);
  });
});

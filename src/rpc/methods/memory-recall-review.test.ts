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
import { appendEvent } from "../../sessions/store";

type WireRecalledMemory = {
  id: string;
  kind: string;
  text: string;
  source: string;
  createdAt: string;
};

type WireMemoryRecall = {
  id: string;
  sessionId: string;
  title: string;
  at: string;
  profileCount: number;
  relevantCount: number;
  totalCount: number;
  omittedCount: number;
  memories: WireRecalledMemory[];
};

type WireMemoryActivity = {
  id: string;
  sessionId: string;
  title: string;
  at: string;
  action: "saved" | "suggested" | "scanned" | "recalled";
  memoryId?: string;
  memoryKind?: string;
  text?: string;
  scannedTurns?: number;
  capturedCount?: number;
  suggestedCount?: number;
  skippedKindCount?: number;
  extractionErrorCount?: number;
  skippedReason?: string;
  profileCount?: number;
  relevantCount?: number;
  totalCount?: number;
  omittedCount?: number;
};

describe("rpc/memory recall and activity reviews", () => {
  let home: string;
  let memory: MemoryStore;
  let memoryPrivacyPath: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-mem-recall-"));
    memory = openMemoryStore(join(home, "memory.db"));
    memoryPrivacyPath = join(home, "memory-privacy.json");
  });

  afterEach(async () => {
    memory.close();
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
        memoryPrivacyPath,
      },
      turns: createTurnHub(),
    };
  }

  async function call(method: string, params: Record<string, Json>): Promise<unknown> {
    const res = await dispatch({ id: "x", method, params }, ctx());
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.result;
  }

  test("memory.recentRecall shows which memories were used across sessions", async () => {
    // A memory_recalled event always carries ids that exist in the store at recall time, so the
    // fixtures remember first and embed the real store ids the way the turn driver does.
    const toronto = memory.remember({
      kind: "profile",
      text: "Gabriel lives in Toronto.",
      source: "user",
      createdAt: "2026-05-31T12:00:00.000Z",
    });
    const porto = memory.remember({
      kind: "fact",
      text: "Gabriel is planning a Porto trip.",
      source: "porto-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    const concise = memory.remember({
      kind: "preference",
      text: "Gabriel prefers concise status updates.",
      source: "test",
      createdAt: "2026-06-02T08:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "porto-chat", {
      kind: "user_message",
      data: { text: "Plan the Porto trip" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "porto-chat", {
      kind: "memory_recalled",
      data: {
        profileCount: 1,
        relevantCount: 2,
        totalCount: 3,
        omittedCount: 1,
        memories: [
          {
            id: toronto.id,
            kind: "profile",
            text: "Gabriel lives in Toronto.",
            source: "user",
            createdAt: "2026-05-31T12:00:00.000Z",
          },
          {
            id: porto.id,
            kind: "fact",
            text: "Gabriel is planning a Porto trip.",
            source: "porto-chat",
            createdAt: "2026-06-01T10:01:00.000Z",
          },
        ],
      },
      at: "2026-06-01T10:02:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "mail-chat", {
      kind: "user_message",
      data: { text: "Draft follow up email" },
      at: "2026-06-02T09:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "mail-chat", {
      kind: "memory_recalled",
      data: {
        profileCount: 0,
        relevantCount: 1,
        totalCount: 1,
        memories: [
          {
            id: concise.id,
            kind: "preference",
            text: "Gabriel prefers concise status updates.",
            source: "test",
            createdAt: "2026-06-02T08:00:00.000Z",
          },
        ],
      },
      at: "2026-06-02T09:01:00.000Z",
    });

    const { recall } = (await call("memory.recentRecall", { limit: 10 })) as { recall: WireMemoryRecall[] };

    expect(recall.map((entry) => entry.sessionId)).toEqual(["mail-chat", "porto-chat"]);
    expect(recall[0]).toMatchObject({
      id: "mail-chat-2",
      title: "Draft follow up email",
      profileCount: 0,
      relevantCount: 1,
      totalCount: 1,
      omittedCount: 0,
    });
    expect(recall[0]?.memories).toEqual([
      {
        id: concise.id,
        kind: "preference",
        text: "Gabriel prefers concise status updates.",
        source: "test",
        createdAt: "2026-06-02T08:00:00.000Z",
      },
    ]);
    expect(recall[1]).toMatchObject({
      id: "porto-chat-2",
      title: "Plan the Porto trip",
      profileCount: 1,
      relevantCount: 2,
      totalCount: 3,
      omittedCount: 1,
    });
  });

  test("memory.recentRecall is empty before any session logs exist", async () => {
    const { recall } = (await call("memory.recentRecall", {})) as { recall: WireMemoryRecall[] };
    expect(recall).toEqual([]);
  });

  test("memory.activity shows saved, suggested, scan, and recall receipts", async () => {
    // Captured/suggested events log the ids the store just assigned, so the fixtures mirror that.
    const saved = memory.remember({ kind: "preference", text: "Gabriel prefers morning calls.", source: "learning-chat" });
    const queued = memory.suggest({ kind: "fact", text: "Gabriel is testing memory review.", source: "learning-chat" });
    if (queued === null) throw new Error("suggestion was not queued");
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "user_message",
      data: { text: "Remember that I prefer morning calls" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "memory_captured",
      data: { id: saved.id, kind: "preference", text: "Gabriel prefers morning calls." },
      at: "2026-06-01T10:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "memory_suggested",
      data: { id: queued.id, kind: "fact", text: "Gabriel is testing memory review." },
      at: "2026-06-01T10:02:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "memory_scan",
      data: {
        scannedTurns: 2,
        capturedCount: 1,
        suggestedCount: 1,
        skippedKindCount: 3,
        extractionErrorCount: 1,
        skippedReason: "capture_kinds_empty",
      },
      at: "2026-06-01T10:03:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "memory_recalled",
      data: { profileCount: 1, relevantCount: 1, totalCount: 2, omittedCount: 1 },
      at: "2026-06-01T10:04:00.000Z",
    });

    const { activity } = (await call("memory.activity", { limit: 10 })) as { activity: WireMemoryActivity[] };

    expect(activity.map((entry) => entry.action)).toEqual(["recalled", "scanned", "suggested", "saved"]);
    expect(activity[0]).toMatchObject({
      id: "learning-chat-5",
      sessionId: "learning-chat",
      title: "Remember that I prefer",
      profileCount: 1,
      relevantCount: 1,
      totalCount: 2,
      omittedCount: 1,
    });
    expect(activity[1]).toMatchObject({
      action: "scanned",
      scannedTurns: 2,
      capturedCount: 1,
      suggestedCount: 1,
      skippedKindCount: 3,
      extractionErrorCount: 1,
      skippedReason: "capture_kinds_empty",
    });
    expect(activity[2]).toMatchObject({
      action: "suggested",
      memoryId: queued.id,
      memoryKind: "fact",
      text: "Gabriel is testing memory review.",
    });
    expect(activity[3]).toMatchObject({
      action: "saved",
      memoryId: saved.id,
      memoryKind: "preference",
      text: "Gabriel prefers morning calls.",
    });
  });

  test("memory.activity can be scoped to one session", async () => {
    const older = memory.remember({ kind: "fact", text: "Older fact.", source: "older-chat" });
    const newer = memory.remember({ kind: "fact", text: "Newer fact.", source: "newer-chat" });
    await appendEvent(join(home, "sessions"), "older-chat", {
      kind: "user_message",
      data: { text: "Remember older" },
      at: "2026-06-01T09:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "older-chat", {
      kind: "memory_captured",
      data: { id: older.id, kind: "fact", text: "Older fact." },
      at: "2026-06-01T09:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "newer-chat", {
      kind: "user_message",
      data: { text: "Remember newer" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "newer-chat", {
      kind: "memory_captured",
      data: { id: newer.id, kind: "fact", text: "Newer fact." },
      at: "2026-06-01T10:01:00.000Z",
    });

    const { activity } = (await call("memory.activity", { sessionId: "older-chat", limit: 10 })) as {
      activity: WireMemoryActivity[];
    };

    expect(activity.map((entry) => entry.sessionId)).toEqual(["older-chat"]);
    expect(activity[0]?.text).toBe("Older fact.");
  });

  test("forgotten memories stop resurfacing in recall, summary, and activity reviews", async () => {
    // The session log is append-only, so recall/summary/activity replay frozen memory text. The
    // live-store cross-check must hide a memory the user forgot from all three review surfaces.
    const kept = memory.remember({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      source: "leak-chat",
      createdAt: "2026-06-01T09:00:00.000Z",
    });
    const dropped = memory.remember({
      kind: "fact",
      text: "Gabriel's door code is the move-in month.",
      source: "leak-chat",
      createdAt: "2026-06-01T09:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "leak-chat", {
      kind: "user_message",
      data: { text: "Remember my routine" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "leak-chat", {
      kind: "memory_captured",
      data: { id: dropped.id, kind: "fact", text: "Gabriel's door code is the move-in month." },
      at: "2026-06-01T10:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "leak-chat", {
      kind: "memory_recalled",
      data: {
        profileCount: 0,
        relevantCount: 2,
        totalCount: 2,
        omittedCount: 0,
        memories: [
          { id: kept.id, kind: kept.kind, text: kept.text, source: kept.source, createdAt: kept.createdAt },
          { id: dropped.id, kind: dropped.kind, text: dropped.text, source: dropped.source, createdAt: dropped.createdAt },
        ],
      },
      at: "2026-06-01T10:02:00.000Z",
    });

    const before = (await call("memory.recentRecall", { limit: 10 })) as { recall: WireMemoryRecall[] };
    expect(before.recall[0]?.memories.map((m) => m.id).sort()).toEqual([kept.id, dropped.id].sort());

    expect(memory.forget(dropped.id)).toBe(true);

    const { recall } = (await call("memory.recentRecall", { limit: 10 })) as { recall: WireMemoryRecall[] };
    expect(recall[0]?.memories.map((m) => m.id)).toEqual([kept.id]);
    expect(recall[0]).toMatchObject({ totalCount: 2, omittedCount: 1 });

    const summary = (await call("memory.recallSummary", { limit: 10 })) as {
      topMemories: Array<{ id: string }>;
      uniqueMemoryCount: number;
    };
    expect(summary.topMemories.map((m) => m.id)).toEqual([kept.id]);
    expect(summary.uniqueMemoryCount).toBe(1);

    const { activity } = (await call("memory.activity", { limit: 10 })) as { activity: WireMemoryActivity[] };
    expect(activity.some((entry) => entry.memoryId === dropped.id)).toBe(false);
    expect(activity.some((entry) => entry.text === "Gabriel's door code is the move-in month.")).toBe(false);
    expect(activity.find((entry) => entry.action === "recalled")).toMatchObject({ totalCount: 2 });
  });
});

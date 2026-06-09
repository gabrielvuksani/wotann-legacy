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

type WireMemory = {
  id: string;
  kind: string;
  text: string;
  source: string;
  createdAt: string;
  sourceKind: string;
  sourceLabel: string;
  sourceSessionId: string | null;
  sourceTitle: string | null;
};

type WireMemorySuggestion = WireMemory;

type MemoryOverviewCount = {
  label: string;
  count: number;
  kind?: string;
  sourceKind?: string;
};

type WireMemoryOverview = {
  total: number;
  pendingReview: number;
  sourceCount: number;
  byKind: MemoryOverviewCount[];
  bySourceKind: MemoryOverviewCount[];
  pendingByKind: MemoryOverviewCount[];
};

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

describe("rpc/memory methods", () => {
  let home: string;
  let memory: MemoryStore;
  let memoryPrivacyPath: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "agentic-mem-rpc-"));
    memory = openMemoryStore(join(home, "memory.db"));
    memoryPrivacyPath = join(home, "memory-privacy.json");
  });

  afterEach(async () => {
    memory.close();
    await rm(home, { recursive: true, force: true });
  });

  function ctx(withStore = true): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: defaultRegistry(),
        sessionsDir: join(home, "sessions"),
        workspaceRoot: home,
        memory,
        ...(withStore ? { memoryPrivacyPath } : {}),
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

  test("memory.list includes reviewable provenance for learned memories", async () => {
    await appendEvent(join(home, "sessions"), "porto-chat", {
      kind: "user_message",
      data: { text: "Plan the Porto trip" },
      at: "2026-06-01T10:00:00.000Z",
    });
    const fromChat = memory.remember({
      kind: "fact",
      text: "Gabriel is planning a Porto trip.",
      source: "porto-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    const scheduled = memory.remember({
      kind: "episode",
      text: "Morning journal captured yesterday's plan.",
      source: "scheduler",
      createdAt: "2026-06-01T10:02:00.000Z",
    });

    const { memories } = (await call("memory.list", {})) as { memories: WireMemory[] };

    expect(memories.find((m) => m.id === fromChat.id)).toMatchObject({
      sourceKind: "conversation",
      sourceLabel: "Plan the Porto trip",
      sourceSessionId: "porto-chat",
      sourceTitle: "Plan the Porto trip",
    });
    expect(memories.find((m) => m.id === scheduled.id)).toMatchObject({
      sourceKind: "scheduled",
      sourceLabel: "Scheduled run",
      sourceSessionId: null,
      sourceTitle: null,
    });
  });

  test("memory.overview returns durable, pending, kind, and provenance counts", async () => {
    await appendEvent(join(home, "sessions"), "pref-chat", {
      kind: "user_message",
      data: { text: "Remember my coffee setup" },
      at: "2026-06-01T10:00:00.000Z",
    });
    memory.remember({
      kind: "profile",
      text: "Gabriel lives in Toronto.",
      source: "user",
      createdAt: "2026-06-01T10:00:00.000Z",
    });
    memory.remember({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      source: "pref-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    memory.remember({
      kind: "episode",
      text: "Morning journal captured yesterday's plan.",
      source: "scheduler",
      createdAt: "2026-06-01T10:02:00.000Z",
    });
    memory.suggest({
      kind: "fact",
      text: "Gabriel is comparing memory surfaces.",
      source: "agent",
      createdAt: "2026-06-01T10:03:00.000Z",
    });

    const overview = (await call("memory.overview", {})) as WireMemoryOverview;

    expect(overview.total).toBe(3);
    expect(overview.pendingReview).toBe(1);
    expect(overview.sourceCount).toBe(3);
    expect(overview.byKind).toContainEqual({ kind: "profile", label: "About you", count: 1 });
    expect(overview.byKind).toContainEqual({ kind: "fact", label: "Facts", count: 0 });
    expect(overview.pendingByKind).toContainEqual({ kind: "fact", label: "Facts", count: 1 });
    expect(overview.bySourceKind).toContainEqual({ sourceKind: "conversation", label: "Conversations", count: 1 });
    expect(overview.bySourceKind).toContainEqual({ sourceKind: "manual", label: "Manual", count: 1 });
    expect(overview.bySourceKind).toContainEqual({ sourceKind: "scheduled", label: "Scheduled", count: 1 });
    expect(overview.bySourceKind).toContainEqual({ sourceKind: "agent", label: "Agent", count: 0 });
  });

  test("memory.recentRecall shows which memories were used across sessions", async () => {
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
            id: "mem-1",
            kind: "profile",
            text: "Gabriel lives in Toronto.",
            source: "user",
            createdAt: "2026-05-31T12:00:00.000Z",
          },
          {
            id: "mem-2",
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
            id: "mem-3",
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
        id: "mem-3",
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
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "user_message",
      data: { text: "Remember that I prefer morning calls" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "memory_captured",
      data: { id: "mem-1", kind: "preference", text: "Gabriel prefers morning calls." },
      at: "2026-06-01T10:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "learning-chat", {
      kind: "memory_suggested",
      data: { id: "sug-1", kind: "fact", text: "Gabriel is testing memory review." },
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
      memoryId: "sug-1",
      memoryKind: "fact",
      text: "Gabriel is testing memory review.",
    });
    expect(activity[3]).toMatchObject({
      action: "saved",
      memoryId: "mem-1",
      memoryKind: "preference",
      text: "Gabriel prefers morning calls.",
    });
  });

  test("memory.activity can be scoped to one session", async () => {
    await appendEvent(join(home, "sessions"), "older-chat", {
      kind: "user_message",
      data: { text: "Remember older" },
      at: "2026-06-01T09:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "older-chat", {
      kind: "memory_captured",
      data: { id: "older", kind: "fact", text: "Older fact." },
      at: "2026-06-01T09:01:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "newer-chat", {
      kind: "user_message",
      data: { text: "Remember newer" },
      at: "2026-06-01T10:00:00.000Z",
    });
    await appendEvent(join(home, "sessions"), "newer-chat", {
      kind: "memory_captured",
      data: { id: "newer", kind: "fact", text: "Newer fact." },
      at: "2026-06-01T10:01:00.000Z",
    });

    const { activity } = (await call("memory.activity", { sessionId: "older-chat", limit: 10 })) as {
      activity: WireMemoryActivity[];
    };

    expect(activity.map((entry) => entry.sessionId)).toEqual(["older-chat"]);
    expect(activity[0]?.text).toBe("Older fact.");
  });

  test("memory.list filters review memory by kind and source kind", async () => {
    await appendEvent(join(home, "sessions"), "pref-chat", {
      kind: "user_message",
      data: { text: "Remember my coffee setup" },
      at: "2026-06-01T10:00:00.000Z",
    });
    memory.remember({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      source: "pref-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    memory.remember({
      kind: "fact",
      text: "Gabriel is planning a Porto trip.",
      source: "agent",
      createdAt: "2026-06-01T10:02:00.000Z",
    });
    memory.remember({
      kind: "episode",
      text: "Morning journal captured yesterday's plan.",
      source: "scheduler",
      createdAt: "2026-06-01T10:03:00.000Z",
    });

    const byKind = (await call("memory.list", { kind: "preference" })) as { memories: WireMemory[] };
    expect(byKind.memories.map((m) => m.text)).toEqual(["Gabriel prefers espresso before deep work."]);

    const bySource = (await call("memory.list", { sourceKind: "scheduled" })) as { memories: WireMemory[] };
    expect(bySource.memories.map((m) => m.text)).toEqual(["Morning journal captured yesterday's plan."]);

    const combined = (await call("memory.list", { kind: "preference", sourceKind: "conversation" })) as {
      memories: WireMemory[];
    };
    expect(combined.memories.map((m) => m.sourceSessionId)).toEqual(["pref-chat"]);
  });

  test("memory.search returns ranked memories with the same provenance fields", async () => {
    await appendEvent(join(home, "sessions"), "coffee-chat", {
      kind: "user_message",
      data: { text: "Remember my coffee setup" },
      at: "2026-06-01T10:00:00.000Z",
    });
    memory.remember({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      source: "coffee-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    memory.remember({ kind: "fact", text: "Gabriel is planning a Porto trip.", source: "agent" });

    const { query, memories } = (await call("memory.search", { query: "espresso focus", limit: 5 })) as {
      query: string;
      memories: WireMemory[];
    };

    expect(query).toBe("espresso focus");
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      sourceKind: "conversation",
      sourceSessionId: "coffee-chat",
      sourceTitle: "Remember my coffee setup",
    });
  });

  test("memory.search includes local vector fallback results with provenance", async () => {
    await appendEvent(join(home, "sessions"), "coffee-chat", {
      kind: "user_message",
      data: { text: "Remember my deep-work drink" },
      at: "2026-06-01T10:00:00.000Z",
    });
    memory.remember({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      source: "coffee-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });

    const { memories } = (await call("memory.search", { query: "coffee focus", limit: 5 })) as {
      memories: WireMemory[];
    };

    expect(memories.map((m) => m.text)).toEqual(["Gabriel prefers espresso before deep work."]);
    expect(memories[0]?.sourceTitle).toBe("Remember my deep-work drink");
  });

  test("memory.search applies the same kind and source-kind filters", async () => {
    await appendEvent(join(home, "sessions"), "coffee-chat", {
      kind: "user_message",
      data: { text: "Remember coffee and focus" },
      at: "2026-06-01T10:00:00.000Z",
    });
    memory.remember({
      kind: "preference",
      text: "Gabriel prefers espresso before deep work.",
      source: "coffee-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    memory.remember({
      kind: "episode",
      text: "Espresso machine setup was discussed during the morning journal.",
      source: "scheduler",
      createdAt: "2026-06-01T10:02:00.000Z",
    });

    const byKind = (await call("memory.search", { query: "espresso", kind: "episode" })) as { memories: WireMemory[] };
    expect(byKind.memories.map((m) => m.kind)).toEqual(["episode"]);

    const bySource = (await call("memory.search", { query: "espresso", sourceKind: "conversation" })) as {
      memories: WireMemory[];
    };
    expect(bySource.memories.map((m) => m.sourceSessionId)).toEqual(["coffee-chat"]);
  });

  test("memory.forget removes a memory by id", async () => {
    const rec = memory.remember({ kind: "fact", text: "to be forgotten", source: "test" });
    const { forgotten } = (await call("memory.forget", { id: rec.id })) as { forgotten: boolean };
    expect(forgotten).toBe(true);
    const { memories } = (await call("memory.list", {})) as { memories: WireMemory[] };
    expect(memories.find((m) => m.id === rec.id)).toBeUndefined();
  });

  test("memory.forgetSource removes all memories from one source", async () => {
    memory.remember({ kind: "fact", text: "source fact one", source: "source-chat" });
    memory.remember({ kind: "preference", text: "source preference two", source: "source-chat" });
    memory.remember({ kind: "fact", text: "other source remains", source: "other-chat" });

    const { forgotten } = (await call("memory.forgetSource", { source: "source-chat" })) as { forgotten: number };
    expect(forgotten).toBe(2);

    const { memories } = (await call("memory.list", {})) as { memories: WireMemory[] };
    expect(memories.map((memory) => memory.text)).toEqual(["other source remains"]);
  });

  test("memory.create adds an explicit manual memory with review provenance", async () => {
    const { created, memory: row } = (await call("memory.create", {
      kind: "preference",
      text: " Gabriel prefers phone calls in the afternoon. ",
    })) as { created: boolean; memory: WireMemory | null };

    expect(created).toBe(true);
    expect(row).toMatchObject({
      kind: "preference",
      text: "Gabriel prefers phone calls in the afternoon.",
      source: "user",
      sourceKind: "manual",
      sourceLabel: "Manual note",
      sourceSessionId: null,
      sourceTitle: null,
    });
    if (row === null) throw new Error("manual memory was not returned");

    const manual = (await call("memory.list", { kind: "preference", sourceKind: "manual" })) as { memories: WireMemory[] };
    expect(manual.memories.map((m) => m.id)).toEqual([row.id]);
  });

	  test("memory.create rejects empty or secret-looking manual memories", async () => {
    for (const text of ["   ", "The password is hunter2"]) {
      const res = await dispatch({ id: "c", method: "memory.create", params: { kind: "fact", text } }, ctx());
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect(res.error.code).toBe("invalid_params");
    }

	    expect(memory.all()).toEqual([]);
	  });

  test("memory.suggestions lists pending review candidates with provenance", async () => {
    await appendEvent(join(home, "sessions"), "flight-chat", {
      kind: "user_message",
      data: { text: "Talk flights" },
      at: "2026-06-01T10:00:00.000Z",
    });
    const queued = memory.suggest({
      kind: "preference",
      text: "Gabriel prefers window seats.",
      source: "flight-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    if (queued === null) throw new Error("suggestion was not queued");

    const { suggestions } = (await call("memory.suggestions", {})) as { suggestions: WireMemorySuggestion[] };

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      id: queued.id,
      kind: "preference",
      text: "Gabriel prefers window seats.",
      sourceKind: "conversation",
      sourceLabel: "Talk flights",
      sourceSessionId: "flight-chat",
      sourceTitle: "Talk flights",
    });
    expect(memory.search("window seats")).toEqual([]);
  });

  test("memory.approveSuggestion promotes a candidate into durable memory", async () => {
    const queued = memory.suggest({
      kind: "fact",
      text: "Gabriel is planning a Lisbon trip.",
      source: "travel-chat",
      createdAt: "2026-06-01T10:02:00.000Z",
    });
    if (queued === null) throw new Error("suggestion was not queued");

    const { approved, memory: row } = (await call("memory.approveSuggestion", { id: queued.id })) as {
      approved: boolean;
      memory: WireMemory | null;
    };

    expect(approved).toBe(true);
    expect(row).toMatchObject({
      kind: "fact",
      text: "Gabriel is planning a Lisbon trip.",
      source: "travel-chat",
      createdAt: "2026-06-01T10:02:00.000Z",
    });
    expect(memory.suggestions()).toEqual([]);
    if (row === null) throw new Error("approved memory was not returned");
    expect(memory.search("Lisbon").map((m) => m.id)).toEqual([row.id]);
  });

  test("memory.dismissSuggestion removes a candidate without saving it", async () => {
    const queued = memory.suggest({ kind: "fact", text: "Do not keep this.", source: "chat" });
    if (queued === null) throw new Error("suggestion was not queued");

    const { dismissed } = (await call("memory.dismissSuggestion", { id: queued.id })) as { dismissed: boolean };

    expect(dismissed).toBe(true);
    expect(memory.suggestions()).toEqual([]);
    expect(memory.search("keep")).toEqual([]);
  });

  test("memory.update corrects a memory and returns the reviewable row", async () => {
    await appendEvent(join(home, "sessions"), "coffee-chat", {
      kind: "user_message",
      data: { text: "Remember my coffee setup" },
      at: "2026-06-01T10:00:00.000Z",
    });
    const rec = memory.remember({
      kind: "fact",
      text: "Gabriel likes espresso.",
      source: "coffee-chat",
      createdAt: "2026-06-01T10:01:00.000Z",
    });

    const { updated, memory: row } = (await call("memory.update", {
      id: rec.id,
      kind: "preference",
      text: " Gabriel prefers cortado before deep work. ",
    })) as { updated: boolean; memory: WireMemory | null };

    expect(updated).toBe(true);
    expect(row).toMatchObject({
      id: rec.id,
      kind: "preference",
      text: "Gabriel prefers cortado before deep work.",
      sourceKind: "conversation",
      sourceSessionId: "coffee-chat",
      sourceTitle: "Remember my coffee setup",
      createdAt: "2026-06-01T10:01:00.000Z",
    });
    expect(memory.search("espresso")).toEqual([]);
    expect(memory.search("cortado").map((m) => m.id)).toEqual([rec.id]);
  });

  test("memory.update rejects empty or secret-looking corrections", async () => {
    const rec = memory.remember({ kind: "fact", text: "safe memory", source: "test" });

    for (const text of ["   ", "My API key is sk-test"]) {
      const res = await dispatch({ id: "u", method: "memory.update", params: { id: rec.id, text } }, ctx());
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error("unreachable");
      expect(res.error.code).toBe("invalid_params");
    }

    expect(memory.all()[0]?.text).toBe("safe memory");
  });

  test("memory.privacy reports the locked local-only default policy", async () => {
    const { privacy } = (await call("memory.privacy", {})) as {
      privacy: { storage: string; sync: string; learning: string; retentionDays: number | null; captureKinds: string[] };
    };

    expect(privacy).toEqual({ storage: "local_plaintext", sync: "off", learning: "on", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] });
  });

	  test("memory.updatePrivacy toggles whether new learning writes are allowed", async () => {
    const { privacy } = (await call("memory.updatePrivacy", { learning: "off" })) as {
      privacy: { storage: string; sync: string; learning: string; retentionDays: number | null; captureKinds: string[] };
    };
    expect(privacy).toEqual({ storage: "local_plaintext", sync: "off", learning: "off", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] });

    const readback = (await call("memory.privacy", {})) as {
      privacy: { storage: string; sync: string; learning: string; retentionDays: number | null; captureKinds: string[] };
    };
    expect(readback.privacy.learning).toBe("off");
	  });

  test("memory.updatePrivacy can switch learning to review-first", async () => {
    const { privacy } = (await call("memory.updatePrivacy", { learning: "review" })) as {
      privacy: { storage: string; sync: string; learning: string; retentionDays: number | null; captureKinds: string[] };
    };

    expect(privacy).toEqual({ storage: "local_plaintext", sync: "off", learning: "review", retentionDays: null, captureKinds: ["profile", "preference", "fact", "episode"] });
  });

  test("memory.updatePrivacy can restrict automatic capture kinds", async () => {
    const { privacy } = (await call("memory.updatePrivacy", { captureKinds: ["profile", "preference"] })) as {
      privacy: { storage: string; sync: string; learning: string; retentionDays: number | null; captureKinds: string[] };
    };

    expect(privacy.captureKinds).toEqual(["profile", "preference"]);
    const readback = (await call("memory.privacy", {})) as {
      privacy: { captureKinds: string[] };
    };
    expect(readback.privacy.captureKinds).toEqual(["profile", "preference"]);
  });

  test("memory.updatePrivacy can set retention and immediately prune old memories", async () => {
    memory.remember({ kind: "fact", text: "old recall", source: "test", createdAt: "2025-01-01T00:00:00.000Z" });
    memory.remember({ kind: "fact", text: "fresh recall", source: "test" });

    const { privacy, pruned } = (await call("memory.updatePrivacy", { retentionDays: 30 })) as {
      privacy: { storage: string; sync: string; learning: string; retentionDays: number | null };
      pruned: number;
    };

    expect(privacy.retentionDays).toBe(30);
    expect(pruned).toBe(1);
    expect(memory.all().map((m) => m.text)).toEqual(["fresh recall"]);
  });

  test("memory privacy methods reject when the privacy store is unavailable", async () => {
    const res = await dispatch({ id: "p", method: "memory.privacy", params: {} }, ctx(false));

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error.code).toBe("invalid_params");
  });
});

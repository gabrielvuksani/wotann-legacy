import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

import { openMemoryStore, toMatchQuery } from "./store";
import type { MemoryStore } from "./types";

describe("memory/store (bun:sqlite + FTS5)", () => {
  let dir: string;
  let store: MemoryStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-mem-"));
    store = openMemoryStore(join(dir, "memory.db"));
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  test("remembers and finds a fact by full-text search", () => {
    store.remember({ kind: "fact", text: "Renew the passport before the Italy trip", source: "s1" });
    const hits = store.search("passport");
    expect(hits.length).toBe(1);
    expect(hits[0]?.text).toContain("passport");
  });

  describe("word-vector dictionary + semantic recall", () => {
    // Hand-built unit vectors: "coffee" and "espresso" point the same way, "weather" and
    // "sunny" point another, "black" sits alone - the geometry the on-device model provides
    // live, reproduced deterministically for tests.
    const unit = (x: number, y: number, z: number): Float32Array => {
      const m = Math.sqrt(x * x + y * y + z * z);
      return new Float32Array([x / m, y / m, z / m]);
    };
    const dictionary = new Map<string, Float32Array>([
      ["coffee", unit(1, 0.1, 0)],
      ["espresso", unit(0.95, 0.12, 0)],
      ["weather", unit(0, 1, 0.1)],
      ["sunny", unit(0.05, 0.97, 0.1)],
      ["black", unit(0, 0, 1)],
      ["oov", new Float32Array(0)], // a known out-of-vocabulary word
    ]);

    test("stores and returns dictionary vectors, omitting known-OOV words", () => {
      store.storeWordVectors(dictionary);
      const got = store.wordVectorsFor(["coffee", "oov", "never-asked"]);
      expect([...got.keys()]).toEqual(["coffee"]);
      expect(got.get("coffee")?.length).toBe(3);
      expect(got.get("coffee")?.[0]).toBeCloseTo(1 / Math.sqrt(1.01), 5);
    });

    test("missingWordVectors reports only never-seen words (known OOV is not re-asked)", () => {
      store.storeWordVectors(dictionary);
      expect(store.missingWordVectors(["coffee", "oov", "cortado"])).toEqual(["cortado"]);
    });

    test("a semantic-only query recalls the related memory with zero lexical overlap", () => {
      store.remember({ kind: "preference", text: "Takes the coffee black, no sugar", source: "s" });
      store.remember({ kind: "fact", text: "Prefers a sunny weather walk at noon", source: "s" });
      store.storeWordVectors(dictionary);
      // "espresso" appears in NO memory: FTS finds nothing, the lexical vector finds little -
      // only the espresso~coffee word pair can rank the right memory first.
      const hits = store.search("espresso", 2, { queryWordVectors: store.wordVectorsFor(["espresso"]) });
      expect(hits[0]?.text).toContain("coffee");
    });

    test("the semantic pass never surfaces unrelated memories (noise floor holds)", () => {
      store.remember({ kind: "fact", text: "Prefers a sunny weather walk at noon", source: "s" });
      store.storeWordVectors(dictionary);
      const hits = store.search("espresso", 4, { queryWordVectors: store.wordVectorsFor(["espresso"]) });
      expect(hits).toEqual([]);
    });

    test("forgetting a memory does not orphan recall: the dictionary is shared, not per-row", () => {
      const kept = store.remember({ kind: "preference", text: "Takes the coffee black", source: "s" });
      store.storeWordVectors(dictionary);
      store.forget(kept.id);
      const hits = store.search("espresso", 2, { queryWordVectors: store.wordVectorsFor(["espresso"]) });
      expect(hits).toEqual([]);
    });
  });

  test("search ranks the relevant memory first", () => {
    store.remember({ kind: "fact", text: "I like espresso in the morning", source: "s" });
    store.remember({ kind: "fact", text: "The car is due for service", source: "s" });
    const hits = store.search("espresso coffee");
    expect(hits[0]?.text).toContain("espresso");
  });

  test("search falls back to local vector recall when FTS has no exact token match", () => {
    store.remember({ kind: "preference", text: "Gabriel prefers espresso before deep work.", source: "s" });
    store.remember({ kind: "fact", text: "The car is due for service.", source: "s" });

    expect(store.search("coffee focus").map((m) => m.text)).toEqual([
      "Gabriel prefers espresso before deep work.",
    ]);
    expect(store.search("expresso")[0]?.text).toBe("Gabriel prefers espresso before deep work.");
  });

  test("a fresh correction outranks a stale near-tie on the same topic", () => {
    store.remember({
      kind: "preference",
      text: "Gabriel takes whole milk in his latte",
      source: "s",
      createdAt: "2025-09-01T00:00:00.000Z",
    });
    store.remember({
      kind: "preference",
      text: "Gabriel switched to oat milk in his latte",
      source: "s",
      createdAt: new Date().toISOString(),
    });
    expect(store.search("milk latte")[0]?.text).toContain("oat milk");
  });

  test("profile() returns only the always-loaded kinds", () => {
    store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s" });
    store.remember({ kind: "preference", text: "You prefer immutable data", source: "s" });
    store.remember({ kind: "episode", text: "We fixed a bug yesterday", source: "s" });
    const kinds = store.profile().map((r) => r.kind).sort();
    expect(kinds).toEqual(["preference", "profile"]);
  });

  test("dedupes an identical (kind, text) memory", () => {
    const a = store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s1" });
    const b = store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s2" });
    expect(b.id).toBe(a.id);
    expect(store.profile().length).toBe(1);
  });

  test("the same text under a different kind is a distinct memory", () => {
    store.remember({ kind: "fact", text: "espresso", source: "s" });
    store.remember({ kind: "preference", text: "espresso", source: "s" });
    expect(store.search("espresso").length).toBe(2);
  });

  test("dedupes a near-duplicate: same kind + same meaningful words, different phrasing", () => {
    // The model's phrasing vs the auto-capture backstop's phrasing of the same fact.
    store.remember({ kind: "profile", text: "The user's name is Gabriel.", source: "model" });
    store.remember({ kind: "profile", text: "Your name is Gabriel", source: "capture" });
    expect(store.profile().length).toBe(1); // one fact, kept once (the first)
    expect(store.profile()[0]?.text).toBe("The user's name is Gabriel.");
  });

  test("does NOT merge distinct facts that merely share a word", () => {
    store.remember({ kind: "fact", text: "my dentist is Dr Lee", source: "s" });
    store.remember({ kind: "fact", text: "my doctor is Dr Lee", source: "s" });
    expect(store.all().length).toBe(2);
  });

  test("compacts pre-existing near-duplicates on open (self-heals data from before dedup)", () => {
    const path = join(dir, "legacy.db");
    const s = openMemoryStore(path);
    s.remember({ kind: "profile", text: "The user's name is Gabriel.", source: "old" });
    s.close();

    // Inject a near-duplicate by raw SQL, as a pre-dedup build would have left behind. Such a
    // build also never stamped user_version, so reset it - that is what marks a legacy store.
    const raw = new Database(path);
    raw.run("INSERT INTO memories (id, kind, text, source, created_at) VALUES (?, ?, ?, ?, ?)", [
      "dup-1",
      "profile",
      "Your name is Gabriel",
      "old",
      "2099-01-01T00:00:00.000Z",
    ]);
    raw.run("PRAGMA user_version = 0");
    raw.close();

    // Reopening triggers compaction.
    const healed = openMemoryStore(path);
    try {
      expect(healed.profile().length).toBe(1);
      expect(healed.profile()[0]?.text).toBe("The user's name is Gabriel."); // the oldest is kept
    } finally {
      healed.close();
    }
  });

  test("forget removes a memory and reports whether it existed", () => {
    const r = store.remember({ kind: "fact", text: "delete me please", source: "s" });
    expect(store.forget(r.id)).toBe(true);
    expect(store.search("delete").length).toBe(0);
    expect(store.forget("nonexistent")).toBe(false);
  });

  test("forgetSource removes every memory from one provenance source", () => {
    store.remember({ kind: "fact", text: "source fact one", source: "chat-a" });
    store.remember({ kind: "preference", text: "source preference two", source: "chat-a" });
    store.remember({ kind: "fact", text: "other source remains", source: "chat-b" });

    expect(store.forgetSource("chat-a")).toBe(2);
    expect(store.search("preference").map((m) => m.text)).toEqual([]);
    expect(store.search("other").map((m) => m.source)).toEqual(["chat-b"]);
    expect(store.forgetSource("chat-a")).toBe(0);
  });

  test("all() returns every memory regardless of kind, newest first", () => {
    store.remember({ kind: "profile", text: "older", source: "s", createdAt: "2026-01-01T00:00:00.000Z" });
    store.remember({ kind: "episode", text: "newer", source: "s", createdAt: "2026-02-01T00:00:00.000Z" });
    const all = store.all();
    expect(all.map((r) => r.text)).toEqual(["newer", "older"]);
  });

  test("overview counts durable memories, sources, and pending suggestions", () => {
    store.remember({ kind: "profile", text: "Gabriel lives in Toronto.", source: "user" });
    store.remember({ kind: "preference", text: "Gabriel prefers espresso.", source: "coffee-chat" });
    store.remember({ kind: "preference", text: "Gabriel prefers quiet hotels.", source: "travel-chat" });
    store.suggest({ kind: "fact", text: "Gabriel is comparing recall surfaces.", source: "agent" });

    expect(store.overview()).toEqual({
      total: 3,
      byKind: [
        { kind: "preference", count: 2 },
        { kind: "profile", count: 1 },
      ],
      bySource: [
        { source: "coffee-chat", count: 1 },
        { source: "travel-chat", count: 1 },
        { source: "user", count: 1 },
      ],
      pendingReview: 1,
      pendingByKind: [{ kind: "fact", count: 1 }],
    });
  });

  test("update corrects kind and text while keeping provenance and FTS in sync", () => {
    const original = store.remember({
      kind: "fact",
      text: "Gabriel likes espresso.",
      source: "coffee-chat",
      createdAt: "2026-06-01T10:00:00.000Z",
    });

    const updated = store.update(original.id, {
      kind: "preference",
      text: "Gabriel prefers cortado before deep work.",
    });

    expect(updated).toMatchObject({
      id: original.id,
      kind: "preference",
      text: "Gabriel prefers cortado before deep work.",
      source: "coffee-chat",
      createdAt: "2026-06-01T10:00:00.000Z",
    });
    expect(store.search("espresso")).toEqual([]);
    expect(store.search("cortado").map((m) => m.id)).toEqual([original.id]);
    expect(store.profile().map((m) => m.id)).toEqual([original.id]);
    expect(store.update("missing", { text: "Nope" })).toBe(null);
  });

  test("suggestions stay out of recall until approved", () => {
    const suggested = store.suggest({
      kind: "preference",
      text: "Gabriel prefers morning flights.",
      source: "flight-chat",
      createdAt: "2026-06-01T10:00:00.000Z",
    });

    expect(suggested).toMatchObject({
      kind: "preference",
      text: "Gabriel prefers morning flights.",
      source: "flight-chat",
      createdAt: "2026-06-01T10:00:00.000Z",
    });
    expect(store.search("morning flights")).toEqual([]);
    expect(store.suggestions().map((s) => s.text)).toEqual(["Gabriel prefers morning flights."]);

    if (suggested === null) throw new Error("suggestion was not queued");
    const approved = store.approveSuggestion(suggested.id);
    expect(approved).toMatchObject({
      kind: "preference",
      text: "Gabriel prefers morning flights.",
      source: "flight-chat",
      createdAt: "2026-06-01T10:00:00.000Z",
    });
    expect(store.suggestions()).toEqual([]);
    if (approved === null) throw new Error("suggestion was not approved");
    expect(store.search("morning flights").map((m) => m.id)).toEqual([approved.id]);
  });

  test("suggestions dedupe against pending and durable memories", () => {
    const first = store.suggest({ kind: "profile", text: "The user's name is Gabriel.", source: "model" });
    const second = store.suggest({ kind: "profile", text: "Your name is Gabriel", source: "capture" });

    expect(second?.id).toBe(first?.id);
    if (first === null) throw new Error("suggestion was not queued");
    store.approveSuggestion(first.id);
    expect(store.suggestions()).toEqual([]);
    expect(store.suggest({ kind: "profile", text: "Your name is Gabriel", source: "later" })).toBe(null);
  });

  test("dismissSuggestion removes a candidate without saving it", () => {
    const suggested = store.suggest({ kind: "fact", text: "Skip this memory", source: "chat" });
    if (suggested === null) throw new Error("suggestion was not queued");

    expect(store.dismissSuggestion(suggested.id)).toBe(true);
    expect(store.dismissSuggestion(suggested.id)).toBe(false);
    expect(store.suggestions()).toEqual([]);
    expect(store.search("skip memory")).toEqual([]);
  });

  test("pruneOlderThan removes stale memories and keeps FTS in sync", () => {
    store.remember({ kind: "fact", text: "old passport note", source: "s", createdAt: "2026-01-01T00:00:00.000Z" });
    store.remember({ kind: "fact", text: "recent passport note", source: "s", createdAt: "2026-06-01T00:00:00.000Z" });

    expect(store.pruneOlderThan("2026-03-01T00:00:00.000Z")).toBe(1);
    expect(store.all().map((r) => r.text)).toEqual(["recent passport note"]);
    expect(store.search("old").length).toBe(0);
  });

  test("a query full of FTS5 operators does not throw - it searches the words", () => {
    store.remember({ kind: "fact", text: "the meeting is on Tuesday", source: "s" });
    const hits = store.search('"meeting" AND (Tuesday OR *');
    expect(hits.length).toBe(1);
  });

  test("an empty / punctuation-only query returns nothing rather than erroring", () => {
    store.remember({ kind: "fact", text: "something", source: "s" });
    expect(store.search("   !!!  ").length).toBe(0);
    expect(toMatchQuery("   !!!  ")).toBe(null);
  });

  test("memory persists across reopen (durable on disk)", () => {
    store.remember({ kind: "profile", text: "Your name is Gabriel", source: "s" });
    store.close();
    const reopened = openMemoryStore(join(dir, "memory.db"));
    try {
      expect(reopened.profile().length).toBe(1);
      expect(reopened.search("Gabriel").length).toBe(1);
    } finally {
      reopened.close();
    }
  });
});

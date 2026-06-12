import { test, expect, describe } from "bun:test";

import { buildMemoryContext, selectPromptMemories } from "./recall";
import { openMemoryStore } from "./store";
import type { MemoryRecord } from "./types";

function rec(partial: Partial<MemoryRecord> & { text: string }): MemoryRecord {
  return {
    id: partial.id ?? partial.text,
    kind: partial.kind ?? "fact",
    text: partial.text,
    source: partial.source ?? "test",
    createdAt: partial.createdAt ?? "2026-06-02T00:00:00.000Z",
  };
}

describe("memory/recall buildMemoryContext", () => {
  test("no memory at all -> empty string (no fabricated wrapper)", () => {
    expect(buildMemoryContext([], [])).toBe("");
  });

  test("profile-only renders the 'what I know about you' block", () => {
    const out = buildMemoryContext([rec({ kind: "profile", text: "Your name is Gabriel" })], []);
    expect(out).toContain("<memory>");
    expect(out).toContain("</memory>");
    expect(out.toLowerCase()).toContain("know about you");
    expect(out).toContain("Your name is Gabriel");
  });

  test("recall-only renders the relevant block", () => {
    const out = buildMemoryContext([], [rec({ text: "Renew passport before Italy" })]);
    expect(out).toContain("Renew passport before Italy");
    expect(out.toLowerCase()).toContain("relevant");
  });

  test("both blocks render; a recalled item already in profile is not repeated", () => {
    const shared = rec({ id: "m1", kind: "profile", text: "Your name is Gabriel" });
    const out = buildMemoryContext([shared], [shared, rec({ id: "m2", text: "You like espresso" })]);
    const occurrences = out.split("Your name is Gabriel").length - 1;
    expect(occurrences).toBe(1); // shown once, in the profile block
    expect(out).toContain("You like espresso");
  });

  test("output is a single bounded <memory> block", () => {
    const out = buildMemoryContext([rec({ kind: "profile", text: "a" })], [rec({ text: "b" })]);
    expect(out.startsWith("<memory>")).toBe(true);
    expect(out.trimEnd().endsWith("</memory>")).toBe(true);
  });

  test("any memory block carries the don't-recite usage note; empty block does not exist to carry it", () => {
    const out = buildMemoryContext([rec({ kind: "preference", text: "You take your coffee black" })], []);
    expect(out.toLowerCase()).toContain("do not recite");
    expect(buildMemoryContext([], [])).toBe("");
  });
});

describe("memory/recall selectPromptMemories", () => {
  test("tags profile entries as ambient and search hits as recall, with one shared count set", () => {
    const store = openMemoryStore(":memory:");
    try {
      store.remember({ kind: "preference", text: "You take your coffee black", source: "seed" });
      store.remember({ kind: "fact", text: "Your passport renewal is due before the Italy trip", source: "seed" });
      const selection = selectPromptMemories(store, "when do I need to renew my passport for Italy?");
      expect(selection.profileCount).toBe(1);
      expect(selection.relevantCount).toBe(1);
      expect(selection.totalCount).toBe(2);
      const origins = new Map(selection.visible.map((memory) => [memory.text, memory.origin]));
      expect(origins.get("You take your coffee black")).toBe("profile");
      expect(origins.get("Your passport renewal is due before the Italy trip")).toBe("recall");
    } finally {
      store.close();
    }
  });

  test("no store -> the empty selection (no counts, no visible rows)", () => {
    const selection = selectPromptMemories(undefined, "anything");
    expect(selection.totalCount).toBe(0);
    expect(selection.visible).toEqual([]);
  });

  test("a profile-kind record never doubles as a recall hit", () => {
    const store = openMemoryStore(":memory:");
    try {
      store.remember({ kind: "preference", text: "You love espresso in the morning", source: "seed" });
      const selection = selectPromptMemories(store, "espresso");
      expect(selection.profileCount).toBe(1);
      expect(selection.relevantCount).toBe(0);
      expect(selection.visible.filter((memory) => memory.text.includes("espresso"))).toHaveLength(1);
    } finally {
      store.close();
    }
  });
});

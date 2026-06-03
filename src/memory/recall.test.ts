import { test, expect, describe } from "bun:test";

import { buildMemoryContext } from "./recall";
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
});

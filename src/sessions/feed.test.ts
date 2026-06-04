import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { activityForSession, recentActivity } from "./feed";
import type { SessionEvent } from "./types";
import type { Json } from "../shared/json";

function ev(seq: number, at: string, kind: string, data: Json): SessionEvent {
  return { seq, at, kind, data };
}

describe("sessions/feed", () => {
  describe("activityForSession", () => {
    test("no events yields no entries", () => {
      expect(activityForSession("s1", [])).toEqual([]);
    });

    test("a consequential tool call becomes a marked action carrying the session title", () => {
      const entries = activityForSession("s1", [
        ev(1, "t1", "user_message", { text: "Save my notes" }),
        ev(2, "t2", "tool_call", { id: "c1", name: "files_write", arguments: { path: "notes.md" } }),
      ]);
      expect(entries).toEqual([
        { sessionId: "s1", title: "Save my notes", text: "Wrote notes.md", kind: "action", consequential: true, at: "t2" },
      ]);
    });

    test("a page read is an action but not consequential", () => {
      const entries = activityForSession("s1", [
        ev(1, "t1", "tool_call", { id: "c1", name: "browse_read", arguments: { url: "x.com" } }),
      ]);
      expect(entries[0]?.consequential).toBe(false);
      expect(entries[0]?.text).toBe("Read x.com");
    });

    test("memories and errors become their own entries", () => {
      const entries = activityForSession("s1", [
        ev(1, "t1", "memory_captured", { text: "Anniversary is June 10" }),
        ev(2, "t2", "error", { message: "network down" }),
      ]);
      expect(entries.map((e) => e.kind)).toEqual(["memory", "error"]);
      expect(entries[0]?.text).toContain("Anniversary");
      expect(entries[1]?.text).toContain("network down");
    });
  });

  describe("recentActivity", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "agentic-feed-"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    test("a missing directory yields nothing", async () => {
      expect(await recentActivity(join(dir, "nope"))).toEqual([]);
    });

    test("aggregates across sessions, newest first, capped", async () => {
      await writeFile(
        join(dir, "a.session.jsonl"),
        JSON.stringify(ev(1, "2026-06-01T00:00:00.000Z", "tool_call", { id: "c1", name: "files_write", arguments: { path: "old.md" } })) + "\n",
        "utf8",
      );
      await writeFile(
        join(dir, "b.session.jsonl"),
        JSON.stringify(ev(1, "2026-06-04T00:00:00.000Z", "tool_call", { id: "c2", name: "files_write", arguments: { path: "new.md" } })) + "\n",
        "utf8",
      );
      const feed = await recentActivity(dir, 10);
      expect(feed.map((e) => e.text)).toEqual(["Wrote new.md", "Wrote old.md"]);
    });

    test("the limit caps how many entries come back", async () => {
      const events = Array.from({ length: 5 }, (_, i) =>
        JSON.stringify(ev(i + 1, `2026-06-04T00:00:0${i}.000Z`, "tool_call", { id: `c${i}`, name: "files_write", arguments: { path: `f${i}.md` } })),
      ).join("\n");
      await writeFile(join(dir, "s.session.jsonl"), events + "\n", "utf8");
      expect((await recentActivity(dir, 2)).length).toBe(2);
    });
  });
});

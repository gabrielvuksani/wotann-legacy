import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { summarizeEvents, listSessionSummaries } from "./summary";
import type { SessionEvent } from "./types";
import type { Json } from "../shared/json";

function ev(seq: number, at: string, kind: string, data: Json): SessionEvent {
  return { seq, at, kind, data };
}

describe("sessions/summary", () => {
  describe("summarizeEvents", () => {
    test("an empty log has no summary", () => {
      expect(summarizeEvents("s1", [])).toBeNull();
    });

    test("title is the first user message, preview is the latest message, count is the turns", () => {
      const s = summarizeEvents("s1", [
        ev(1, "t1", "user_message", { text: "Plan my trip to Lisbon" }),
        ev(2, "t2", "assistant_message", { text: "Sure, when are you going?" }),
        ev(3, "t3", "user_message", { text: "Next weekend" }),
        ev(4, "t4", "assistant_message", { text: "I found four quiet hotels." }),
      ]);
      expect(s).toEqual({
        id: "s1",
        title: "Plan my trip",
        preview: "I found four quiet hotels.",
        messageCount: 2,
        lastActivity: "t4",
        projectId: null,
        accessLevel: "ask",
        model: null,
        effort: null,
        provider: null,
        lastClient: null,
      });
    });

    test("carries the latest client origin for cross-device pickup", () => {
      const s = summarizeEvents("s1", [
        ev(1, "t1", "user_message", { text: "Start this on my Mac", client: { surface: "macos", deviceName: "Gabriels-MacBook-Pro" } }),
        ev(2, "t2", "assistant_message", { text: "Working." }),
        ev(3, "t3", "user_message", { text: "Continue on my phone", client: { surface: "ios", deviceName: "Gabriel's iPhone" } }),
      ]);
      expect(s?.lastClient).toEqual({ surface: "ios", deviceName: "Gabriel's iPhone" });
    });

    test("carries the conversation's chosen model and effort (null when none chosen)", () => {
      const none = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "hi" })]);
      expect(none?.model).toBeNull();
      expect(none?.effort).toBeNull();
      const chosen = summarizeEvents("s2", [
        ev(1, "t1", "model_set", { model: "gpt-5.5-codex", effort: "high" }),
        ev(2, "t2", "user_message", { text: "build it" }),
      ]);
      expect(chosen?.model).toBe("gpt-5.5-codex");
      expect(chosen?.effort).toBe("high");
      const pinned = summarizeEvents("s3", [
        ev(1, "t1", "model_set", { model: "gemma4:e4b", provider: "ollama" }),
        ev(2, "t2", "user_message", { text: "run it locally" }),
      ]);
      expect(pinned?.provider).toBe("ollama");
      expect(none?.provider).toBeNull();
    });

    test("carries the conversation's access level (defaulting to ask)", () => {
      const ask = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "hi" })]);
      expect(ask?.accessLevel).toBe("ask");
      const read = summarizeEvents("s2", [
        ev(1, "t1", "access_set", { level: "read" }),
        ev(2, "t2", "user_message", { text: "look this up" }),
      ]);
      expect(read?.accessLevel).toBe("read");
    });

    test("carries the project a chat is filed under (latest project_assigned wins)", () => {
      const s = summarizeEvents("s1", [
        ev(1, "t1", "project_assigned", { projectId: "prj_1" }),
        ev(2, "t2", "user_message", { text: "find a hotel" }),
      ]);
      expect(s?.projectId).toBe("prj_1");
    });

    test("an unfiled chat has a null projectId", () => {
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "hi" })]);
      expect(s?.projectId).toBeNull();
    });

    test("a multi-line title is collapsed to a single line", () => {
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "line one\n\nline two   with   spaces" })]);
      expect(s?.title).toBe("Line one line two");
    });

    test("long prompt titles are shortened without losing the full preview", () => {
      const prompt = "Can you please summarize the documents in my Downloads and make a plan for tomorrow";
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: prompt })]);
      expect(s?.title).toBe("Summarize the documents");
      expect(s?.preview).toBe(prompt);
    });

    test("share-intake titles drop the handle-this prefix and stay whole-word short", () => {
      const prompt = "Handle this:\n\nCan you please review the exported bank statement and explain anything unusual";
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: prompt })]);
      expect(s?.title).toBe("Review the exported bank");
      expect(s?.preview).toBe("Handle this: Can you please review the exported bank statement and explain anything unusual");
    });

    test("task titles strip assistant filler and punctuation at word edges", () => {
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "Help me with: \"renewing Gabriel's passport\", then remind me" })]);
      expect(s?.title).toBe("Renewing Gabriel's passport");
    });

    test("task titles strip two leading prompt prefixes", () => {
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "Handle this: please take care of my renewal paperwork" })]);
      expect(s?.title).toBe("My renewal paperwork");
    });

    test("does not surface a config-only session as untitled work", () => {
      const s = summarizeEvents("s1", [
        ev(1, "t1", "model_set", { model: "gpt-5.5-codex", effort: "low" }),
        ev(2, "t2", "project_assigned", { projectId: "prj_1" }),
      ]);
      expect(s).toBeNull();
    });

    test("falls back to the assistant preview when a log has no user prompt", () => {
      const s = summarizeEvents("s1", [ev(1, "t1", "assistant_message", { text: "Morning briefing is ready for review." })]);
      expect(s?.title).toBe("Morning briefing is ready");
      expect(s?.preview).toBe("Morning briefing is ready for review.");
    });

    test("a session with only a user message previews that message", () => {
      const s = summarizeEvents("s1", [ev(1, "t1", "user_message", { text: "hello" })]);
      expect(s?.preview).toBe("hello");
      expect(s?.messageCount).toBe(1);
    });
  });

  describe("listSessionSummaries", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "agentic-summ-"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    test("a missing directory lists nothing", async () => {
      expect(await listSessionSummaries(join(dir, "nope"))).toEqual([]);
    });

    test("lists every session, newest first, skipping empties and non-session files", async () => {
      await writeFile(
        join(dir, "old.session.jsonl"),
        JSON.stringify(ev(1, "2026-06-01T00:00:00.000Z", "user_message", { text: "the older chat" })) + "\n",
        "utf8",
      );
      await writeFile(
        join(dir, "new.session.jsonl"),
        JSON.stringify(ev(1, "2026-06-04T00:00:00.000Z", "user_message", { text: "the newer chat" })) + "\n",
        "utf8",
      );
      await writeFile(join(dir, "blank.session.jsonl"), "", "utf8");
      await writeFile(join(dir, "notes.txt"), "ignore me", "utf8");

      const list = await listSessionSummaries(dir);
      expect(list.map((s) => s.id)).toEqual(["new", "old"]);
      expect(list[0]?.title).toBe("The newer chat");
    });
  });
});

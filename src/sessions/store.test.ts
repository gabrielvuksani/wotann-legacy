import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendEvent, readEvents, sessionPath, latestSessionId } from "./store";

describe("sessions/store", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-sessions-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("readEvents on an unknown session returns an empty list", async () => {
    expect(await readEvents(dir, "nope")).toEqual([]);
  });

  test("latestSessionId: null when empty, the only one, then the most recent", async () => {
    expect(await latestSessionId(dir)).toBe(null);
    await appendEvent(dir, "old", { kind: "x", data: 1 });
    expect(await latestSessionId(dir)).toBe("old");
    await appendEvent(dir, "new", { kind: "x", data: 1 });
    expect(await latestSessionId(dir)).toBe("new");
  });

  test("appendEvent assigns seq=1 and round-trips kind/data/at", async () => {
    const stored = await appendEvent(dir, "s1", {
      kind: "user_message",
      data: { text: "hello" },
      at: "2026-06-02T00:00:00.000Z",
    });
    expect(stored.seq).toBe(1);
    expect(stored.kind).toBe("user_message");
    expect(stored.at).toBe("2026-06-02T00:00:00.000Z");
    expect(stored.data).toEqual({ text: "hello" });

    const events = await readEvents(dir, "s1");
    expect(events).toEqual([stored]);
  });

  test("seq increments monotonically and order is preserved", async () => {
    await appendEvent(dir, "s2", { kind: "a", data: 1 });
    await appendEvent(dir, "s2", { kind: "b", data: 2 });
    await appendEvent(dir, "s2", { kind: "c", data: 3 });

    const events = await readEvents(dir, "s2");
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events.map((e) => e.kind)).toEqual(["a", "b", "c"]);
  });

  test("the log is append-only: earlier records are never rewritten", async () => {
    const first = await appendEvent(dir, "s3", { kind: "first", data: { n: 1 } });
    await appendEvent(dir, "s3", { kind: "second", data: { n: 2 } });

    const events = await readEvents(dir, "s3");
    expect(events[0]).toEqual(first); // byte-identical to what we stored
  });

  test("structured nested JSON survives a round-trip", async () => {
    const data = { a: [1, 2, { b: "c" }], d: null, e: true };
    await appendEvent(dir, "s4", { kind: "complex", data });
    const events = await readEvents(dir, "s4");
    expect(events[0]?.data).toEqual(data);
  });

  test("sessionId is validated to prevent path traversal", async () => {
    await expect(appendEvent(dir, "../escape", { kind: "x", data: 1 })).rejects.toThrow();
    await expect(appendEvent(dir, "a/b", { kind: "x", data: 1 })).rejects.toThrow();
    await expect(readEvents(dir, "..")).rejects.toThrow();
  });

  test("creates the sessions directory if it does not exist yet", async () => {
    const nested = join(dir, "does", "not", "exist", "yet");
    const stored = await appendEvent(nested, "s5", { kind: "x", data: 1 });
    expect(stored.seq).toBe(1);
    expect(await readEvents(nested, "s5")).toEqual([stored]);
  });

  test("sessionPath stays inside the sessions directory", () => {
    const p = sessionPath(dir, "ok-1");
    expect(p.startsWith(dir)).toBe(true);
    expect(p.endsWith("ok-1.session.jsonl")).toBe(true);
  });
});

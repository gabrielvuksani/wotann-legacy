import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendEvent } from "./store";
import { deriveFromSession, clearDerivedSessionCache } from "./derived";
import type { SessionEvent } from "./types";

describe("sessions/derived", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-derived-"));
    clearDerivedSessionCache();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    clearDerivedSessionCache();
  });

  function countEvents(events: readonly SessionEvent[]): number {
    return events.length;
  }

  test("an unchanged log is derived once, then served from cache", async () => {
    await appendEvent(dir, "s1", { kind: "user_message", data: { text: "hello" } });
    let derives = 0;
    const derive = (events: readonly SessionEvent[]) => {
      derives += 1;
      return countEvents(events);
    };
    expect(await deriveFromSession("test-count", dir, "s1", derive)).toBe(1);
    expect(await deriveFromSession("test-count", dir, "s1", derive)).toBe(1);
    expect(derives).toBe(1);
  });

  test("an append invalidates the cache and the new value reflects it", async () => {
    await appendEvent(dir, "s2", { kind: "user_message", data: { text: "one" } });
    expect(await deriveFromSession("test-count", dir, "s2", countEvents)).toBe(1);
    await appendEvent(dir, "s2", { kind: "assistant_message", data: { text: "two" } });
    expect(await deriveFromSession("test-count", dir, "s2", countEvents)).toBe(2);
  });

  test("a missing session derives empty and is picked up once it exists", async () => {
    expect(await deriveFromSession("test-count", dir, "s3", countEvents)).toBe(0);
    await appendEvent(dir, "s3", { kind: "user_message", data: { text: "now I exist" } });
    expect(await deriveFromSession("test-count", dir, "s3", countEvents)).toBe(1);
  });

  test("spaces are independent: the same file feeds two projections without collision", async () => {
    await appendEvent(dir, "s4", { kind: "user_message", data: { text: "hello world" } });
    const count = await deriveFromSession("test-count", dir, "s4", countEvents);
    const kinds = await deriveFromSession("test-kinds", dir, "s4", (events) => events.map((e) => e.kind));
    expect(count).toBe(1);
    expect(kinds).toEqual(["user_message"]);
  });
});

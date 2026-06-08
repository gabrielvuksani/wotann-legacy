import { test, expect, describe } from "bun:test";

import { createCalendarAppEventProducer, parseCalendarAppEvents } from "./calendar";

describe("autonomy app-events calendar", () => {
  test("parses Calendar rows into generic and title-specific app events", () => {
    expect(parseCalendarAppEvents("uid-1\tDesign Review\nuid-2\tmeeting")).toEqual([
      { id: "calendar:uid-1:meeting", event: "Calendar: meeting starts" },
      { id: "calendar:uid-1:title", event: "Calendar: Design Review starts" },
      { id: "calendar:uid-2:meeting", event: "Calendar: meeting starts" },
    ]);
  });

  test("producer uses the injected executor and returns parsed events on macOS", async () => {
    const calls: Array<{ args: readonly string[]; timeoutMs?: number }> = [];
    const producer = createCalendarAppEventProducer({
      platform: "darwin",
      lookAheadMinutes: 10,
      executor: async (_script, args, opts) => {
        calls.push({ args, timeoutMs: opts?.timeoutMs });
        return { ok: true, output: "uid-3\tStandup", error: undefined };
      },
    });

    await expect(producer(new Date("2026-06-08T09:00:00"))).resolves.toEqual([
      { id: "calendar:uid-3:meeting", event: "Calendar: meeting starts" },
      { id: "calendar:uid-3:title", event: "Calendar: Standup starts" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toHaveLength(10);
    expect(calls[0]?.timeoutMs).toBe(8_000);
  });

  test("producer is quiet off macOS or when Calendar cannot be read", async () => {
    const nonMac = createCalendarAppEventProducer({ platform: "linux" });
    await expect(nonMac(new Date("2026-06-08T09:00:00"))).resolves.toEqual([]);

    const denied = createCalendarAppEventProducer({
      platform: "darwin",
      executor: async () => ({ ok: false, output: "", error: "not authorized" }),
    });
    await expect(denied(new Date("2026-06-08T09:00:00"))).resolves.toEqual([]);
  });
});

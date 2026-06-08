import { test, expect, describe } from "bun:test";

import { createRemindersAppEventProducer, parseRemindersAppEvents } from "./reminders";

describe("autonomy app-events reminders", () => {
  test("parses Reminders rows into generic and title-specific app events", () => {
    expect(parseRemindersAppEvents("rid-1\tPay rent\nrid-2\treminder")).toEqual([
      { id: "reminders:rid-1:due", event: "Reminders: reminder due" },
      { id: "reminders:rid-1:title", event: "Reminders: Pay rent due" },
      { id: "reminders:rid-2:due", event: "Reminders: reminder due" },
    ]);
  });

  test("producer uses the injected executor and returns parsed events on macOS", async () => {
    const calls: Array<{ args: readonly string[]; timeoutMs?: number }> = [];
    const producer = createRemindersAppEventProducer({
      platform: "darwin",
      lookAheadMinutes: 10,
      executor: async (_script, args, opts) => {
        calls.push({ args, timeoutMs: opts?.timeoutMs });
        return { ok: true, output: "rid-3\tSubmit expenses", error: undefined };
      },
    });

    await expect(producer(new Date("2026-06-08T09:00:00"))).resolves.toEqual([
      { id: "reminders:rid-3:due", event: "Reminders: reminder due" },
      { id: "reminders:rid-3:title", event: "Reminders: Submit expenses due" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toHaveLength(10);
    expect(calls[0]?.timeoutMs).toBe(8_000);
  });

  test("producer is quiet off macOS or when Reminders cannot be read", async () => {
    const nonMac = createRemindersAppEventProducer({ platform: "linux" });
    await expect(nonMac(new Date("2026-06-08T09:00:00"))).resolves.toEqual([]);

    const denied = createRemindersAppEventProducer({
      platform: "darwin",
      executor: async () => ({ ok: false, output: "", error: "not authorized" }),
    });
    await expect(denied(new Date("2026-06-08T09:00:00"))).resolves.toEqual([]);
  });
});

import { describe, expect, test } from "bun:test";

import { createNotesAppEventProducer, parseNotesAppEvents } from "./notes";

describe("autonomy app-events notes", () => {
  test("parses changed Notes rows into generic and title-specific app events", () => {
    expect(parseNotesAppEvents("note-1\tTrip plan\nnote-2\tnote")).toEqual([
      { id: "notes:note-1:changed", event: "Notes: note changed" },
      { id: "notes:note-1:title", event: "Notes: Trip plan changed" },
      { id: "notes:note-2:changed", event: "Notes: note changed" },
    ]);
  });

  test("producer uses the injected executor and returns parsed events on macOS", async () => {
    const seen: { script: string; args: readonly string[]; timeoutMs?: number }[] = [];
    const producer = createNotesAppEventProducer({
      platform: "darwin",
      lookBackMinutes: 45,
      executor: async (script, args, opts) => {
        seen.push({ script, args, timeoutMs: opts?.timeoutMs });
        return { ok: true, output: "note-3\tMeeting notes", error: "" };
      },
    });
    await expect(producer(new Date("2026-06-08T09:00:00"))).resolves.toEqual([
      { id: "notes:note-3:changed", event: "Notes: note changed" },
      { id: "notes:note-3:title", event: "Notes: Meeting notes changed" },
    ]);
    expect(seen).toEqual([{ script: expect.stringContaining("tell application \"Notes\""), args: ["45"], timeoutMs: 8000 }]);
  });

  test("producer is quiet off macOS or when Notes cannot be read", async () => {
    const nonMac = createNotesAppEventProducer({ platform: "linux" });
    await expect(nonMac(new Date())).resolves.toEqual([]);

    const denied = createNotesAppEventProducer({
      platform: "darwin",
      executor: async () => ({ ok: false, output: "", error: "not authorized" }),
    });
    await expect(denied(new Date())).resolves.toEqual([]);
  });
});

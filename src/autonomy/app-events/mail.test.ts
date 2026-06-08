import { describe, expect, test } from "bun:test";

import { createMailAppEventProducer, parseMailAppEvents } from "./mail";

describe("autonomy app-events mail", () => {
  test("parses unread Mail rows into generic and sender-specific app events", () => {
    expect(parseMailAppEvents("mid-1\tAda <ada@example.com>\tDesign review\nmid-2\tGrace\tStatus")).toEqual([
      { id: "mail:mid-1:unread", event: "Mail: unread message" },
      { id: "mail:mid-1:sender", event: "Mail: Ada <ada@example.com> unread" },
      { id: "mail:mid-2:unread", event: "Mail: unread message" },
      { id: "mail:mid-2:sender", event: "Mail: Grace unread" },
    ]);
  });

  test("producer uses the injected executor and returns parsed events on macOS", async () => {
    const seen: { script: string; args: readonly string[]; timeoutMs?: number }[] = [];
    const producer = createMailAppEventProducer({
      platform: "darwin",
      lookBackMinutes: 45,
      executor: async (script, args, opts) => {
        seen.push({ script, args, timeoutMs: opts?.timeoutMs });
        return { ok: true, output: "mail-3\tLinus\tPatch notes", error: "" };
      },
    });
    await expect(producer(new Date("2026-06-08T09:00:00"))).resolves.toEqual([
      { id: "mail:mail-3:unread", event: "Mail: unread message" },
      { id: "mail:mail-3:sender", event: "Mail: Linus unread" },
    ]);
    expect(seen).toEqual([{ script: expect.stringContaining("tell application \"Mail\""), args: ["45"], timeoutMs: 8000 }]);
  });

  test("producer is quiet off macOS or when Mail cannot be read", async () => {
    const nonMac = createMailAppEventProducer({ platform: "linux" });
    await expect(nonMac(new Date())).resolves.toEqual([]);

    const denied = createMailAppEventProducer({
      platform: "darwin",
      executor: async () => ({ ok: false, output: "", error: "not authorized" }),
    });
    await expect(denied(new Date())).resolves.toEqual([]);
  });
});

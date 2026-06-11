import { describe, expect, test } from "bun:test";

import { createMusicAppEventProducer, parseMusicAppEvents } from "./music";

describe("autonomy app-events music", () => {
  test("parses now-playing rows into generic and track-specific app events", () => {
    expect(parseMusicAppEvents("playing\tABCD1234\tA Song\tAda Lovelace")).toEqual([
      { id: "music:ABCD1234:playing", event: "Music: track playing" },
      { id: "music:ABCD1234:track:playing", event: "Music: A Song by Ada Lovelace playing" },
    ]);
  });

  test("parses paused playback and ignores stopped playback", () => {
    expect(parseMusicAppEvents("paused\tABCD1234\tA Song\t")).toEqual([
      { id: "music:ABCD1234:paused", event: "Music: playback paused" },
      { id: "music:ABCD1234:track:paused", event: "Music: A Song paused" },
    ]);
    expect(parseMusicAppEvents("stopped\tABCD1234\tA Song\tAda")).toEqual([]);
    expect(parseMusicAppEvents("")).toEqual([]);
  });

  test("bounds track-specific event text to the autonomy store limit", () => {
    const [generic, specific] = parseMusicAppEvents(`playing\t\t${"A".repeat(160)}\t${"B".repeat(160)}`);

    expect(generic).toEqual({ id: expect.any(String), event: "Music: track playing" });
    expect(specific?.event.length).toBeLessThanOrEqual(200);
  });

  test("producer uses the injected executor and returns parsed events on macOS", async () => {
    const seen: Array<{ script: string; args: readonly string[]; timeoutMs?: number }> = [];
    const producer = createMusicAppEventProducer({
      platform: "darwin",
      executor: async (script, args, opts) => {
        seen.push({ script, args, timeoutMs: opts?.timeoutMs });
        return { ok: true, output: "playing\tEFGH5678\tFocus Loop\tGrace Hopper" };
      },
    });

    await expect(producer()).resolves.toEqual([
      { id: "music:EFGH5678:playing", event: "Music: track playing" },
      { id: "music:EFGH5678:track:playing", event: "Music: Focus Loop by Grace Hopper playing" },
    ]);
    expect(seen).toEqual([{ script: expect.stringContaining("tell application \"Music\""), args: [], timeoutMs: 8000 }]);
  });

  test("producer is quiet off macOS or when Music cannot be read", async () => {
    const nonMac = createMusicAppEventProducer({ platform: "linux" });
    await expect(nonMac()).resolves.toEqual([]);

    const denied = createMusicAppEventProducer({
      platform: "darwin",
      executor: async () => ({ ok: false, output: "", error: "not authorized" }),
    });
    await expect(denied()).resolves.toEqual([]);
  });
});

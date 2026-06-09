import { describe, expect, test } from "bun:test";

import { compactHistoryEvents } from "./history-compaction";
import type { SessionEvent } from "./types";

const at = "2026-06-08T00:00:00.000Z";

function ev(seq: number, kind: string, data: SessionEvent["data"]): SessionEvent {
  return { seq, at, kind, data };
}

function tool(seq: number, id: string, name: string): SessionEvent {
  return ev(seq, "tool_call", { id, name, arguments: name.startsWith("desktop_") ? { app: "Notes" } : {} });
}

function result(seq: number, id: string, content = "ok"): SessionEvent {
  return ev(seq, "tool_result", { id, ok: true, content, data: null });
}

describe("sessions/history-compaction", () => {
  test("returns the full log unless compact mode is requested", () => {
    const events = [ev(1, "user_message", { text: "hello" }), tool(2, "r1", "desktop_read"), result(3, "r1")];
    expect(compactHistoryEvents(events)).toEqual(events);
  });

  test("bounds repetitive read/perception units and inserts an audit marker", () => {
    const events: SessionEvent[] = [ev(1, "user_message", { text: "watch Notes" })];
    for (let i = 0; i < 6; i++) {
      const name = i % 2 === 0 ? "desktop_list_windows" : "desktop_read";
      events.push(tool(2 + i * 2, `r${i}`, name));
      events.push(result(3 + i * 2, `r${i}`, name === "desktop_list_windows" ? `windows ${i}` : `screen ${i}`));
    }
    events.push(ev(14, "assistant_message", { text: "Ready." }));

    const compacted = compactHistoryEvents(events, { compact: true, keepRecentUnits: 2 });
    expect(compacted.map((e) => e.kind)).toEqual([
      "user_message",
      "history_compacted",
      "tool_call",
      "tool_result",
      "tool_call",
      "tool_result",
      "assistant_message",
    ]);
    expect(compacted.find((e) => e.kind === "history_compacted")?.data).toMatchObject({
      droppedEvents: 8,
      droppedSteps: 4,
      keptRecentSteps: 2,
      fromSeq: 2,
      toSeq: 9,
    });
    expect(JSON.stringify(compacted)).toContain("screen 5");
    expect(JSON.stringify(compacted)).not.toContain("screen 0");
  });

  test("preserves consequential action calls and their results across compacted perception runs", () => {
    const events: SessionEvent[] = [
      ev(1, "user_message", { text: "operate the page" }),
      tool(2, "r1", "browse_screenshot"),
      result(3, "r1", "screenshot one"),
      tool(4, "r2", "browse_screenshot"),
      result(5, "r2", "screenshot two"),
      tool(6, "c1", "browse_click"),
      result(7, "c1", "Clicked Continue."),
      tool(8, "r3", "desktop_read"),
      result(9, "r3", "screen three"),
      tool(10, "t1", "desktop_type"),
      result(11, "t1", "Typed the text."),
      tool(12, "v1", "desktop_set_value"),
      result(13, "v1", "Set Body in Notes."),
      ev(14, "tool_call", { id: "x1", name: "desktop_execute", arguments: { intent: "Add a checklist item", steps: [{ action: "click", title: "Body" }] } }),
      result(15, "x1", "Completed desktop plan: Add a checklist item."),
      ev(16, "assistant_message", { text: "Done." }),
    ];

    const compacted = compactHistoryEvents(events, { compact: true, keepRecentUnits: 1 });
    const names = compacted
      .filter((e) => e.kind === "tool_call")
      .map((e) => (e.data as { name?: string }).name);
    expect(names).toEqual(["browse_screenshot", "browse_click", "desktop_read", "desktop_type", "desktop_set_value", "desktop_execute"]);
    expect(JSON.stringify(compacted)).toContain("Clicked Continue.");
    expect(JSON.stringify(compacted)).toContain("Typed the text.");
    expect(JSON.stringify(compacted)).toContain("Set Body in Notes.");
    expect(JSON.stringify(compacted)).toContain("Completed desktop plan: Add a checklist item.");
    expect(JSON.stringify(compacted)).not.toContain("screenshot one");
  });

  test("keeps memory writes even though read-only recall is compactable", () => {
    const events = [
      tool(1, "q", "recall"),
      result(2, "q", "memory search"),
      tool(3, "m", "remember"),
      result(4, "m", "Remembered preference."),
    ];

    const compacted = compactHistoryEvents(events, { compact: true, keepRecentUnits: 1 });
    expect(compacted.map((e) => e.kind)).toEqual(["tool_call", "tool_result", "tool_call", "tool_result"]);
    expect(JSON.stringify(compacted)).toContain("Remembered preference.");
  });
});

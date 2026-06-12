import { test, expect, describe } from "bun:test";

import { conversationFromEvents } from "./history";
import type { SessionEvent } from "../sessions/types";
import type { Json } from "../shared/json";

function ev(seq: number, kind: string, data: Json): SessionEvent {
  return { seq, at: "2026-06-04T00:00:00.000Z", kind, data };
}

describe("runtime/history", () => {
  test("no events yields no messages", () => {
    expect(conversationFromEvents([])).toEqual([]);
  });

  test("a user message becomes a user transcript message", () => {
    const msgs = conversationFromEvents([ev(1, "user_message", { text: "hello" })]);
    expect(msgs).toEqual([{ role: "user", content: "hello" }]);
  });

  test("a completed turn becomes a clean user+assistant pair (no tool plumbing)", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "go to wikipedia and read the title" }),
      ev(2, "model_response", { content: "", toolCalls: [{ id: "c1", name: "browse_read", arguments: {} }] }),
      ev(3, "tool_call", { id: "c1", name: "browse_read", arguments: {} }),
      ev(4, "tool_result", { id: "c1", ok: true, content: "Wikipedia", data: null }),
      ev(5, "model_response", { content: "The title is Wikipedia.", toolCalls: [] }),
      ev(6, "assistant_message", { text: "The title is Wikipedia." }),
    ]);
    expect(msgs).toEqual([
      { role: "user", content: "go to wikipedia and read the title" },
      { role: "assistant", content: "The title is Wikipedia.", toolCalls: [] },
    ]);
  });

  test("multiple turns are kept in order, so a later 'do the same' has a referent", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "read wikipedia's title" }),
      ev(2, "assistant_message", { text: "Wikipedia" }),
      ev(3, "user_message", { text: "now do the same for github" }),
      ev(4, "assistant_message", { text: "GitHub" }),
    ]);
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(msgs[2]).toEqual({ role: "user", content: "now do the same for github" });
  });

  test("intermediate steps (tools, retries, verification) are left out of the transcript", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "x" }),
      ev(2, "retry", { attempt: 1, of: 2, message: "503" }),
      ev(3, "tool_call", { id: "c1", name: "files_read", arguments: {} }),
      ev(4, "tool_result", { id: "c1", ok: true, content: "a long file body that should not bloat later turns", data: null }),
      ev(5, "verification", { verdict: "verified", confidence: "high", note: "ok" }),
      ev(6, "assistant_message", { text: "done" }),
    ]);
    expect(msgs).toEqual([
      { role: "user", content: "x" },
      { role: "assistant", content: "done", toolCalls: [] },
    ]);
  });

  test("a consequential action's outcome is replayed so a later turn knows it happened (#138)", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "remind me to buy milk" }),
      ev(2, "tool_call", { id: "c1", name: "add_reminder", arguments: { text: "buy milk" } }),
      ev(3, "tool_result", { id: "c1", ok: true, content: "Added a reminder: buy milk.", data: null }),
      ev(4, "assistant_message", { text: "Done." }),
    ]);
    expect(msgs).toEqual([
      { role: "user", content: "remind me to buy milk" },
      {
        role: "assistant",
        content: "Done.\n\n[Tool actions from this turn: Added a reminder: buy milk.]",
        toolCalls: [],
      },
    ]);
  });

  test("a failed consequential action is replayed as failed, not silently dropped (#138)", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "save the note" }),
      ev(2, "tool_call", { id: "c1", name: "files_write", arguments: {} }),
      ev(3, "tool_result", { id: "c1", ok: false, content: "permission denied", data: null }),
      ev(4, "assistant_message", { text: "I hit a problem." }),
    ]);
    expect(msgs[1]).toEqual({
      role: "assistant",
      content: "I hit a problem.\n\n[Tool actions from this turn: permission denied (failed)]",
      toolCalls: [],
    });
  });

  test("a read's CONTENT never rides the replay, and a target-less read stays out entirely (#138)", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "what is in notes.md" }),
      ev(2, "tool_call", { id: "c1", name: "files_read", arguments: {} }),
      ev(3, "tool_result", { id: "c1", ok: true, content: "a very long file body ".repeat(50), data: null }),
      ev(4, "assistant_message", { text: "It says hello." }),
    ]);
    expect(msgs).toEqual([
      { role: "user", content: "what is in notes.md" },
      { role: "assistant", content: "It says hello.", toolCalls: [] },
    ]);
  });

  test("successful reads leave a target REFERENCE, so 'which page did you check?' has an answer", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "compare the pricing pages" }),
      ev(2, "tool_call", { id: "c1", name: "browse_read", arguments: { url: "https://example.com/pricing" } }),
      ev(3, "tool_result", { id: "c1", ok: true, content: "a giant page body", data: null }),
      ev(4, "tool_call", { id: "c2", name: "files_read", arguments: { path: "notes/plan.md" } }),
      ev(5, "tool_result", { id: "c2", ok: true, content: "the plan", data: null }),
      ev(6, "assistant_message", { text: "Compared." }),
    ]);
    expect(msgs[1]?.content).toBe(
      "Compared.\n\n[Also looked at: read https://example.com/pricing; read notes/plan.md]",
    );
    expect(msgs[1]?.content).not.toContain("giant page body");
  });

  test("a failed read leaves no reference, and duplicates collapse with a cap", () => {
    const events = [
      ev(1, "user_message", { text: "scan everything" }),
      ev(2, "tool_call", { id: "f", name: "files_read", arguments: { path: "broken.md" } }),
      ev(3, "tool_result", { id: "f", ok: false, content: "missing", data: null }),
    ];
    // Eight distinct successful reads, the first one repeated - unique keeps 8, the cap keeps 6.
    for (let i = 1; i <= 8; i += 1) {
      events.push(ev(10 + i * 2, "tool_call", { id: `r${i}`, name: "files_read", arguments: { path: `f${i}.md` } }));
      events.push(ev(11 + i * 2, "tool_result", { id: `r${i}`, ok: true, content: "body", data: null }));
    }
    events.push(ev(40, "tool_call", { id: "dup", name: "files_read", arguments: { path: "f8.md" } }));
    events.push(ev(41, "tool_result", { id: "dup", ok: true, content: "body", data: null }));
    events.push(ev(42, "assistant_message", { text: "Scanned." }));

    const msgs = conversationFromEvents(events);
    const content = msgs[1]?.content ?? "";
    expect(content).not.toContain("broken.md");
    expect(content).toContain("read f3.md; read f4.md; read f5.md; read f6.md; read f7.md; read f8.md; and 2 more");
    expect(content.match(/read f8\.md/g)).toHaveLength(1);
  });

  test("consequential outcomes and read references ride the same fold, actions first", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "check the doc then save a summary" }),
      ev(2, "tool_call", { id: "c1", name: "files_read", arguments: { path: "doc.md" } }),
      ev(3, "tool_result", { id: "c1", ok: true, content: "doc body", data: null }),
      ev(4, "tool_call", { id: "c2", name: "files_write", arguments: { path: "summary.md" } }),
      ev(5, "tool_result", { id: "c2", ok: true, content: "Wrote summary.md", data: null }),
      ev(6, "assistant_message", { text: "Saved." }),
    ]);
    expect(msgs[1]?.content).toBe(
      "Saved.\n\n[Tool actions from this turn: Wrote summary.md]\n[Also looked at: read doc.md]",
    );
  });

  test("entries with a missing or non-string text are skipped, not crashed on", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: 123 }), // wrong type
      ev(2, "user_message", {}), // missing text
      ev(3, "user_message", "not an object"),
      ev(4, "assistant_message", { text: "ok" }),
    ]);
    expect(msgs).toEqual([{ role: "assistant", content: "ok", toolCalls: [] }]);
  });

  test("a replayed user message keeps a marker for images and named attachments", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "What is in this screenshot?", imageCount: 2 }),
      ev(2, "assistant_message", { text: "A login form." }),
      ev(3, "user_message", { text: "Summarize the report", attachmentCount: 1, attachments: [{ name: "q3.pdf", charCount: 10 }] }),
      ev(4, "assistant_message", { text: "Done." }),
    ]);
    expect(msgs[0]?.content).toContain("attached 2 images");
    expect(msgs[0]?.content).toContain("not re-shown");
    expect(msgs[2]?.content).toContain("attached files: q3.pdf");
  });

  describe("recent-context budget (keeps a long conversation from overflowing the model)", () => {
    const longChat: SessionEvent[] = [];
    for (let i = 1; i <= 10; i++) {
      longChat.push(ev(i * 2 - 1, "user_message", { text: `u${i}-${"x".repeat(20)}` }));
      longChat.push(ev(i * 2, "assistant_message", { text: `a${i}-${"y".repeat(20)}` }));
    }

    test("with no budget, the whole conversation is kept (unchanged default)", () => {
      expect(conversationFromEvents(longChat)).toHaveLength(20);
    });

    test("a budget keeps the recent tail plus the first user message as the task anchor", () => {
      // each message is ~23 chars; a 60-char budget fits the last 2 messages, not more.
      const msgs = conversationFromEvents(longChat, { maxChars: 60 });
      expect(msgs.length).toBeLessThan(20);
      // the most recent message is always present; the middle is dropped
      expect(msgs[msgs.length - 1]).toEqual({ role: "assistant", content: `a10-${"y".repeat(20)}`, toolCalls: [] });
      expect(msgs.some((m) => m.content.startsWith("u5-"))).toBe(false);
      // the FIRST user message is the task statement; losing it makes "do the same as
      // before" lose its referent, so it rides in front of the recent window.
      expect(msgs[0]!.content.startsWith("u1-")).toBe(true);
    });

    test("always keeps at least the most recent message, even if it alone exceeds the budget", () => {
      const msgs = conversationFromEvents(longChat, { maxChars: 1 });
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.content.startsWith("a10-")).toBe(true);
    });

    test("a budget larger than the whole conversation changes nothing", () => {
      expect(conversationFromEvents(longChat, { maxChars: 100_000 })).toHaveLength(20);
    });
  });
});

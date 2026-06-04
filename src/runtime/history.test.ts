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

  test("entries with a missing or non-string text are skipped, not crashed on", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: 123 }), // wrong type
      ev(2, "user_message", {}), // missing text
      ev(3, "user_message", "not an object"),
      ev(4, "assistant_message", { text: "ok" }),
    ]);
    expect(msgs).toEqual([{ role: "assistant", content: "ok", toolCalls: [] }]);
  });
});

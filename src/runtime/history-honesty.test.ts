import { describe, expect, test } from "bun:test";

import { conversationFromEvents } from "./history";
import type { SessionEvent } from "../sessions/types";
import type { Json } from "../shared/json";

const ev = (seq: number, kind: string, data: Json): SessionEvent => ({
  seq,
  at: "2026-06-21T00:00:00.000Z",
  kind,
  data,
});

const OVERCLAIM = "Done. The note was saved and the app was closed.";
const HONEST = "I could not save the note - opening the app failed, so nothing was saved.";

describe("runtime/history honesty correction replay", () => {
  // The worst gap: the NEXT turn must be told what the agent HONESTLY said, never the overclaim it
  // logged before verification. Otherwise the agent reads its own "Done ..." back and compounds the lie.
  test("replays the corrected answer, not the overclaim, into the next turn", () => {
    const msgs = conversationFromEvents([
      ev(1, "user_message", { text: "open TextEdit and save the note" }),
      ev(2, "tool_call", { id: "c1", name: "desktop_open", arguments: {} }),
      ev(3, "tool_result", { id: "c1", ok: false, content: "no such app", data: null }),
      ev(4, "assistant_message", { text: OVERCLAIM }),
      ev(5, "verification", { verdict: "contradicted" }),
      ev(6, "honesty_correction", { ok: true }),
      ev(7, "assistant_message_corrected", { text: HONEST }),
    ]);
    const assistant = msgs.find((m) => m.role === "assistant");
    expect(assistant?.content).toContain(HONEST);
    // The compounding is gone: the overclaim never re-enters the model's context.
    expect(JSON.stringify(msgs)).not.toContain("Done. The note was saved");
  });

  test("a normal (uncorrected) turn replays byte-for-byte as before", () => {
    const events: SessionEvent[] = [
      ev(1, "user_message", { text: "read the title" }),
      ev(2, "assistant_message", { text: "The title is Wikipedia." }),
    ];
    expect(conversationFromEvents(events)).toEqual([
      { role: "user", content: "read the title" },
      { role: "assistant", content: "The title is Wikipedia.", toolCalls: [] },
    ]);
  });
});

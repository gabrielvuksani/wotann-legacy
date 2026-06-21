import { describe, expect, test } from "bun:test";

import { applyHonestyCorrections } from "./corrected";
import type { SessionEvent } from "./types";
import type { Json } from "../shared/json";

const ev = (seq: number, kind: string, data: Json): SessionEvent => ({
  seq,
  at: "2026-06-21T00:00:00.000Z",
  kind,
  data,
});

describe("sessions/honesty corrections projection", () => {
  test("a log with no correction passes through with identical content", () => {
    const events = [
      ev(1, "user_message", { text: "find my notes" }),
      ev(2, "assistant_message", { text: "Found them." }),
    ];
    expect(applyHonestyCorrections(events)).toEqual(events);
  });

  test("a contradicted turn serves the corrected text and drops the correction event", () => {
    const projected = applyHonestyCorrections([
      ev(1, "user_message", { text: "open TextEdit and save the note" }),
      ev(2, "tool_call", { id: "c1", name: "desktop_open", arguments: {} }),
      ev(3, "tool_result", { id: "c1", ok: false, content: "no such app", data: null }),
      ev(4, "assistant_message", { text: "Done. The note was saved." }),
      ev(5, "verification", { verdict: "contradicted" }),
      ev(6, "honesty_correction", { ok: true }),
      ev(7, "assistant_message_corrected", { text: "I could not save the note - opening the app failed." }),
    ]);
    // The corrected text is folded onto the assistant_message it supersedes...
    const assistant = projected.find((e) => e.kind === "assistant_message");
    expect((assistant?.data as { text?: string }).text).toBe("I could not save the note - opening the app failed.");
    // ...and the now-redundant correction event is gone from the projected view.
    expect(projected.some((e) => e.kind === "assistant_message_corrected")).toBe(false);
    // The original overclaim appears nowhere in the projection.
    expect(JSON.stringify(projected)).not.toContain("Done. The note was saved.");
    // Every other (audit) event is preserved, in order.
    expect(projected.map((e) => e.kind)).toEqual([
      "user_message", "tool_call", "tool_result", "assistant_message", "verification", "honesty_correction",
    ]);
  });

  test("each turn's correction supersedes only that turn's assistant message", () => {
    const projected = applyHonestyCorrections([
      ev(1, "user_message", { text: "first" }),
      ev(2, "assistant_message", { text: "honest first answer" }),
      ev(3, "user_message", { text: "second" }),
      ev(4, "assistant_message", { text: "Done (overclaim)." }),
      ev(5, "assistant_message_corrected", { text: "Actually it failed." }),
    ]);
    const assistants = projected.filter((e) => e.kind === "assistant_message");
    expect(assistants.map((e) => (e.data as { text?: string }).text)).toEqual([
      "honest first answer",
      "Actually it failed.",
    ]);
  });

  test("the superseded assistant_message keeps its own seq", () => {
    const projected = applyHonestyCorrections([
      ev(1, "user_message", { text: "x" }),
      ev(2, "assistant_message", { text: "overclaim" }),
      ev(3, "assistant_message_corrected", { text: "honest" }),
    ]);
    const assistant = projected.find((e) => e.kind === "assistant_message");
    expect(assistant?.seq).toBe(2);
  });

  test("a correction with no assistant message in its turn is dropped without crashing", () => {
    const projected = applyHonestyCorrections([
      ev(1, "user_message", { text: "x" }),
      ev(2, "assistant_message_corrected", { text: "honest" }),
    ]);
    expect(projected.map((e) => e.kind)).toEqual(["user_message"]);
  });
});

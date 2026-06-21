import { describe, expect, test } from "bun:test";

import { correctionNotice } from "./correction-notice";

describe("cli/correction-notice", () => {
  const contradicted = { verdict: "contradicted" };

  test("returns the honest rewrite when a contradicted turn was corrected", () => {
    expect(correctionNotice("Done. Saved.", { reply: "Actually the save failed.", verdict: contradicted })).toBe(
      "Actually the save failed.",
    );
  });

  test("returns null for a normal turn, even when the streamed prose differs from the reply", () => {
    // A normal turn may stream intermediate narration before its answer; that must never trigger a notice.
    expect(correctionNotice("let me check... the title is Wikipedia.", { reply: "the title is Wikipedia.", verdict: { verdict: "verified" } })).toBeNull();
    expect(correctionNotice("answer", { reply: "answer" })).toBeNull();
  });

  test("returns null when the turn was stopped", () => {
    expect(correctionNotice("Done.", { reply: "Stopped at your request.", stopped: true, verdict: contradicted })).toBeNull();
  });

  test("returns null when the corrected reply equals what was streamed", () => {
    expect(correctionNotice("same", { reply: "same", verdict: contradicted })).toBeNull();
  });
});

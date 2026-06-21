import { expect, test } from "bun:test";

import { summarizeEvents } from "./summary";
import type { SessionEvent } from "./types";
import type { Json } from "../shared/json";

const ev = (seq: number, kind: string, data: Json): SessionEvent => ({
  seq,
  at: "2026-06-21T00:00:00.000Z",
  kind,
  data,
});

// The conversation-list preview is the most recent message. For a contradicted turn that must be the
// HONEST rewrite, so the sidebar never advertises a false "Done" the agent already walked back.
test("sessions/summary preview uses the corrected text for a contradicted turn", () => {
  const summary = summarizeEvents("s", [
    ev(1, "user_message", { text: "save the note" }),
    ev(2, "assistant_message", { text: "Done - saved." }),
    ev(3, "honesty_correction", { ok: true }),
    ev(4, "assistant_message_corrected", { text: "I could not save the note; the write failed." }),
  ]);
  expect(summary?.preview).toBe("I could not save the note; the write failed.");
  // The user turn is still counted once - the projection only rewrites the answer text.
  expect(summary?.messageCount).toBe(1);
});

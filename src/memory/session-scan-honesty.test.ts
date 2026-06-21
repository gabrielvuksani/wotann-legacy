import { expect, test } from "bun:test";

import { memoryScanTurns } from "./session-scan";
import type { SessionEvent } from "../sessions/types";
import type { Json } from "../shared/json";

const ev = (seq: number, kind: string, data: Json): SessionEvent => ({
  seq,
  at: "2026-06-21T00:00:00.000Z",
  kind,
  data,
});

// A re-scan of a contradicted turn must ground memory on the HONEST rewrite, never the overclaim the
// model first produced - otherwise a later batch scan could launder a false "Done" into durable memory.
test("memory/session-scan reads the corrected assistant text for a contradicted turn", () => {
  const turns = memoryScanTurns([
    ev(1, "user_message", { text: "save the note" }),
    ev(2, "assistant_message", { text: "Done - the note is saved." }),
    ev(3, "assistant_message_corrected", { text: "I could not save the note; the write failed." }),
  ]);
  expect(turns).toHaveLength(1);
  expect(turns[0]?.assistantText).toBe("I could not save the note; the write failed.");
  expect(turns[0]?.userSeq).toBe(1);
  expect(turns[0]?.assistantSeq).toBe(2);
});

import { expect, test } from "bun:test";

import { memoryScanTurns } from "./session-scan";
import type { SessionEvent } from "../sessions/types";

const ev = (seq: number, kind: string, data: SessionEvent["data"]): SessionEvent => ({
  seq,
  kind,
  data,
  at: "2026-06-08T00:00:00.000Z",
});

test("memory/session-scan extracts completed user-assistant turns only", () => {
  const turns = memoryScanTurns([
    ev(1, "user_message", { text: "I prefer aisle seats" }),
    ev(2, "model_response", { content: "thinking" }),
    ev(3, "assistant_message", { text: "Noted." }),
    ev(4, "user_message", { text: "incomplete" }),
    ev(5, "tool_call", { name: "files_read" }),
  ]);

  expect(turns).toEqual([{
    userSeq: 1,
    assistantSeq: 3,
    userText: "I prefer aisle seats",
    assistantText: "Noted.",
  }]);
});

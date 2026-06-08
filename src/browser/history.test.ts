import { describe, expect, test } from "bun:test";

import { browserHistoryForSession } from "./history";
import type { SessionEvent } from "../sessions/types";

const ev = (seq: number, kind: string, data: SessionEvent["data"], at = `2026-06-08T00:00:0${seq}.000Z`): SessionEvent => ({
  seq,
  at,
  kind,
  data,
});

describe("browser/history", () => {
  test("pairs browser calls with results and exposes a bounded plan receipt", () => {
    const entries = browserHistoryForSession("s1", [
      ev(1, "user_message", { text: "Book the flight and tell me what happened" }),
      ev(2, "tool_call", {
        id: "p",
        name: "browse_execute",
        arguments: { intent: "Search flights", pageState: "page-start" },
      }),
      ev(3, "tool_result", {
        id: "p",
        ok: true,
        content: "Verification passed",
        data: {
          verified: true,
          url: "https://example.com/flights",
          pageState: "page-final",
          startPageState: "page-start",
          checks: ['ok text "Flights"'],
          steps: [
            {
              index: 0,
              action: "click",
              intent: "Clicking \"Search\"",
              beforeUrl: "https://example.com",
              beforePageState: "page-start",
              afterUrl: "https://example.com/flights",
              afterPageState: "page-final",
              ok: true,
              error: null,
            },
          ],
          rollback: { attempted: false, actionCount: 1, undoneCount: 0, ok: true, url: null, pageState: null, error: null },
        },
      }),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "s1:2",
      sessionId: "s1",
      title: "Book the flight and tell me what happened",
      toolName: "browse_execute",
      kind: "action",
      ok: true,
      url: "https://example.com/flights",
      pageState: "page-final",
      verified: true,
      stepCount: 1,
      okStepCount: 1,
      rollbackAttempted: false,
    });
    expect(entries[0]?.receipt).toMatchObject({ verified: true, steps: [{ action: "click", ok: true }] });
  });

  test("keeps browser screenshot image bytes out of the history feed", () => {
    const entries = browserHistoryForSession("s2", [
      ev(1, "user_message", { text: "Look at this page" }),
      ev(2, "tool_call", { id: "shot", name: "browse_screenshot", arguments: {} }),
      ev(3, "tool_result", {
        id: "shot",
        ok: true,
        content: "Captured page",
        data: {
          url: "https://example.com",
          title: "Example",
          pageState: "page-shot",
          imageUrl: "data:image/png;base64,PRIVATE",
          width: 1200,
          height: 800,
        },
      }),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      toolName: "browse_screenshot",
      kind: "read",
      url: "https://example.com",
      pageState: "page-shot",
      receipt: null,
    });
    expect(JSON.stringify(entries[0])).not.toContain("PRIVATE");
  });
});

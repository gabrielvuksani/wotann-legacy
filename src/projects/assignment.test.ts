import { test, expect, describe } from "bun:test";

import { projectOfSession, PROJECT_ASSIGNED } from "./assignment";
import type { SessionEvent } from "../sessions/types";

let seq = 0;
function ev(kind: string, data: SessionEvent["data"]): SessionEvent {
  seq += 1;
  return { seq, at: `2026-06-04T00:00:0${seq}.000Z`, kind, data };
}

describe("projects/assignment (session -> project projection)", () => {
  test("no assignment event -> null (a loose chat)", () => {
    expect(projectOfSession([ev("user_message", { text: "hi" })])).toBeNull();
    expect(projectOfSession([])).toBeNull();
  });

  test("the latest project_assigned wins (a chat can be moved between projects)", () => {
    const events = [
      ev("user_message", { text: "hi" }),
      ev(PROJECT_ASSIGNED, { projectId: "p1" }),
      ev("assistant_message", { text: "ok" }),
      ev(PROJECT_ASSIGNED, { projectId: "p2" }),
    ];
    expect(projectOfSession(events)).toBe("p2");
  });

  test("assigning null un-files a chat (latest wins, even if it clears)", () => {
    const events = [ev(PROJECT_ASSIGNED, { projectId: "p1" }), ev(PROJECT_ASSIGNED, { projectId: null })];
    expect(projectOfSession(events)).toBeNull();
  });

  test("a malformed assignment payload is ignored, falling back to the prior valid one", () => {
    const events = [
      ev(PROJECT_ASSIGNED, { projectId: "p1" }),
      ev(PROJECT_ASSIGNED, { nope: true }), // no projectId field -> ignored
    ];
    expect(projectOfSession(events)).toBe("p1");
  });
});

import { describe, expect, test } from "bun:test";

import { recordObservedAppEvents, knownAppEventKeys } from "./app-event-log";
import { emptyAutonomyState } from "./store";

describe("autonomy app event log", () => {
  test("records observed events newest-first and increments repeated observations", () => {
    const first = recordObservedAppEvents(emptyAutonomyState, [
      { id: "cal-1", event: "Calendar: meeting starts" },
      { id: "cal-1-title", event: "Calendar: Standup starts" },
    ], "2026-06-09T10:00:00.000Z");

    const second = recordObservedAppEvents(first, [
      { id: "cal-1", event: "Calendar: meeting starts" },
      { id: "mail-1", event: "Mail: Linus unread" },
    ], "2026-06-09T10:05:00.000Z");

    expect(second.appEvents.map((event) => event.event)).toEqual([
      "Calendar: meeting starts",
      "Mail: Linus unread",
      "Calendar: Standup starts",
    ]);
    expect(second.appEvents[0]).toMatchObject({
      id: "cal-1",
      observedAt: "2026-06-09T10:05:00.000Z",
      seenCount: 2,
    });
    expect(knownAppEventKeys(second)).toEqual(new Set(["cal-1", "mail-1", "cal-1-title"]));
  });

  test("caps the review ledger to recent events", () => {
    const observed = Array.from({ length: 55 }, (_, index) => ({
      id: `event-${index}`,
      event: `Notes: Note ${index} changed`,
    }));

    const state = recordObservedAppEvents(emptyAutonomyState, observed, "2026-06-09T10:00:00.000Z");

    expect(state.appEvents).toHaveLength(50);
    expect(state.appEvents.at(-1)?.id).toBe("event-49");
  });
});

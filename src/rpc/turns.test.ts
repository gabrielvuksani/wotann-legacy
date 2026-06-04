import { test, expect, describe } from "bun:test";

import { createTurnHub } from "./turns";
import type { EventSink } from "./turns";
import type { ToolCall } from "../core/types";

const aCall = (id: string): ToolCall => ({ id, name: "files_write", arguments: {} });

function collectingSink(): { sink: EventSink; events: Array<{ event: string; data: unknown }>; state: { closed: boolean } } {
  const events: Array<{ event: string; data: unknown }> = [];
  const state = { closed: false };
  const sink: EventSink = {
    send: (event, data) => {
      events.push({ event, data });
    },
    close: () => {
      state.closed = true;
    },
  };
  return { sink, events, state };
}

describe("rpc/turns — the per-session event hub", () => {
  test("publish fans out to every subscriber; unsubscribe stops delivery", () => {
    const hub = createTurnHub();
    const a = collectingSink();
    const b = collectingSink();
    const unsubA = hub.subscribe("s1", a.sink);
    hub.subscribe("s1", b.sink);

    hub.publish("s1", "event", { kind: "x" });
    expect(a.events).toHaveLength(1);
    expect(b.events).toHaveLength(1);

    unsubA();
    hub.publish("s1", "delta", { text: "hi" });
    expect(a.events).toHaveLength(1); // a unsubscribed
    expect(b.events).toHaveLength(2);
  });

  test("events are scoped to their session", () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    hub.publish("s2", "event", { kind: "other-session" });
    expect(a.events).toHaveLength(0);
  });

  test("onEvent and onDelta publish 'event' and 'delta' frames to the session", () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    const turn = hub.begin("s1");
    turn.onEvent("tool_call", { name: "files_read" });
    turn.onDelta("hello");
    expect(a.events).toEqual([
      { event: "event", data: { kind: "tool_call", data: { name: "files_read" } } },
      { event: "delta", data: { text: "hello" } },
    ]);
  });
});

describe("rpc/turns — consent over RPC", () => {
  test("approve streams an approval_request, then resolveApproval settles it", async () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    const turn = hub.begin("s1");

    const decision = turn.approve(aCall("c1"), "caution");
    const req = a.events.find((e) => e.event === "approval_request");
    expect(req).toBeDefined();
    expect((req?.data as { callId?: string }).callId).toBe("c1");

    expect(hub.resolveApproval("c1", true)).toBe(true);
    expect(await decision).toBe(true);
  });

  test("resolveApproval(false) denies", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    const decision = turn.approve(aCall("c1"), "caution");
    hub.resolveApproval("c1", false);
    expect(await decision).toBe(false);
  });

  test("resolving an unknown approval is a no-op (returns false)", () => {
    const hub = createTurnHub();
    expect(hub.resolveApproval("nope", true)).toBe(false);
  });
});

describe("rpc/turns — abort over RPC (the kill switch reaches a parked turn)", () => {
  test("cancel denies a PENDING approval and aborts the turn signal", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    const decision = turn.approve(aCall("c1"), "caution");

    expect(hub.cancel("s1")).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect(await decision).toBe(false); // denied → the turn will not perform the action
  });

  test("approve after cancel denies immediately (already-aborted turn)", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    hub.cancel("s1");
    expect(await turn.approve(aCall("c2"), "caution")).toBe(false);
  });

  test("cancelling an idle session is a no-op (returns false)", () => {
    const hub = createTurnHub();
    expect(hub.cancel("idle")).toBe(false);
  });

  test("each begin gets a distinct turnId", () => {
    const hub = createTurnHub();
    expect(hub.begin("s1").turnId).not.toBe(hub.begin("s2").turnId);
  });
});

describe("rpc/turns — hardening (one turn per session, approval timeout)", () => {
  test("isActive reflects whether a turn is in progress", () => {
    const hub = createTurnHub();
    expect(hub.isActive("s1")).toBe(false);
    hub.begin("s1");
    expect(hub.isActive("s1")).toBe(true);
    hub.end("s1");
    expect(hub.isActive("s1")).toBe(false);
  });

  test("a parked approval auto-denies after the timeout (a vanished client can't wedge the turn)", async () => {
    const hub = createTurnHub({ approvalTimeoutMs: 30 });
    const turn = hub.begin("s1");
    expect(await turn.approve(aCall("c1"), "caution")).toBe(false);
  });

  test("an approval answered before the timeout is NOT overridden by it", async () => {
    const hub = createTurnHub({ approvalTimeoutMs: 1000 });
    const turn = hub.begin("s1");
    const decision = turn.approve(aCall("c1"), "caution");
    hub.resolveApproval("c1", true);
    expect(await decision).toBe(true);
  });
});

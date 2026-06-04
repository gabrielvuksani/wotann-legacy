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

describe("rpc/turns - the per-session event hub", () => {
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
      { event: "event", data: { turnId: turn.turnId, kind: "tool_call", data: { name: "files_read" } } },
      { event: "delta", data: { turnId: turn.turnId, text: "hello" } },
    ]);
  });
});

describe("rpc/turns - consent over RPC", () => {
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

describe("rpc/turns - abort over RPC (the kill switch reaches a parked turn)", () => {
  test("cancel denies a PENDING approval and aborts the turn signal", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    const decision = turn.approve(aCall("c1"), "caution");

    expect(hub.cancel("s1")).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect(await decision).toBe(false); // denied -> the turn will not perform the action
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

describe("rpc/turns - hardening (one turn per session, approval timeout)", () => {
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

describe("rpc/turns - pending approvals (the live Needs-you surface)", () => {
  test("a parked approval is listed with its details; settling removes it", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1", "T1");
    const decision = turn.approve({ id: "c1", name: "open_website", arguments: { host: "example.com" } }, "caution");

    const pending = hub.pendingApprovals();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toEqual({
      sessionId: "s1",
      turnId: "T1",
      callId: "c1",
      name: "open_website",
      risk: "caution",
      arguments: { host: "example.com" },
    });

    hub.resolveApproval("c1", true);
    await decision;
    expect(hub.pendingApprovals()).toHaveLength(0);
  });

  test("cancel clears a session's pending approval", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    const decision = turn.approve(aCall("c1"), "caution");
    expect(hub.pendingApprovals()).toHaveLength(1);
    hub.cancel("s1");
    await decision;
    expect(hub.pendingApprovals()).toHaveLength(0);
  });

  test("the timeout clears a pending approval", async () => {
    const hub = createTurnHub({ approvalTimeoutMs: 20 });
    const turn = hub.begin("s1");
    const decision = turn.approve(aCall("c1"), "caution");
    expect(await decision).toBe(false); // timed out -> denied
    expect(hub.pendingApprovals()).toHaveLength(0);
  });
});

describe("rpc/turns - queue (chat-like ordering)", () => {
  test("enqueue returns a stable turnId; dequeue is FIFO then null", () => {
    const hub = createTurnHub();
    const t1 = hub.enqueue("s1", "first");
    const t2 = hub.enqueue("s1", "second");
    expect(t1).not.toBe(t2);
    expect(hub.dequeue("s1")).toEqual({ turnId: t1, text: "first" });
    expect(hub.dequeue("s1")).toEqual({ turnId: t2, text: "second" });
    expect(hub.dequeue("s1")).toBeNull();
  });

  test("queues are per-session", () => {
    const hub = createTurnHub();
    hub.enqueue("s1", "a");
    expect(hub.dequeue("s2")).toBeNull();
    expect(hub.dequeue("s1")).toEqual({ turnId: expect.any(String), text: "a" });
  });

  test("begin reuses a supplied turnId (a queued turn keeps its id from enqueue to run)", () => {
    const hub = createTurnHub();
    expect(hub.begin("s1", "fixed-id").turnId).toBe("fixed-id");
  });

  test("published events carry the turnId (so a client can tell turns apart on one channel)", () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    hub.begin("s1", "T1").onDelta("hi");
    expect(a.events[0]).toEqual({ event: "delta", data: { turnId: "T1", text: "hi" } });
  });
});

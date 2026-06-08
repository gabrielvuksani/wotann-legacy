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
      { event: "event", data: { turnId: turn.turnId, kind: "tool_call", data: { name: "files_read" }, seq: 1 } },
      { event: "delta", data: { turnId: turn.turnId, text: "hello", seq: 2 } },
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
    expect((req?.data as { humanLoopReason?: string }).humanLoopReason).toBeUndefined();

    expect(hub.resolveApproval("c1", true)).toBe(true);
    expect(await decision).toBe(true);
  });

  test("approval_request carries high-stakes human-loop reasons when they apply", async () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    const turn = hub.begin("s1", "T1");
    const decision = turn.approve(
      { id: "c1", name: "browse_execute", arguments: { intent: "Submit order" } },
      "caution",
    );

    const req = a.events.find((e) => e.event === "approval_request");
    expect(req?.data).toMatchObject({
      turnId: "T1",
      callId: "c1",
      name: "browse_execute",
      humanLoopReason: "external browser commit",
    });
    expect(hub.pendingApprovals()[0]?.humanLoopReason).toBe("external browser commit");

    hub.resolveApproval("c1", false);
    expect(await decision).toBe(false);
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

describe("rpc/turns - questions over RPC (the agent asks, the user answers)", () => {
  test("ask streams a question_request, then resolveQuestion settles it with the answer text", async () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    const turn = hub.begin("s1");

    const answer = turn.ask("Which seat do you want?", ["Aisle", "Window"]);
    const req = a.events.find((e) => e.event === "question_request");
    expect(req).toBeDefined();
    const data = req?.data as { callId?: string; question?: string; options?: string[] };
    expect(data.question).toBe("Which seat do you want?");
    expect(data.options).toEqual(["Aisle", "Window"]);
    const callId = data.callId!;

    expect(hub.resolveQuestion(callId, "Window")).toBe(true);
    expect(await answer).toBe("Window");
  });

  test("resolving an unknown question is a no-op (returns false)", () => {
    const hub = createTurnHub();
    expect(hub.resolveQuestion("nope", "anything")).toBe(false);
  });

  test("a parked question auto-resolves to null after the timeout (a vanished client can't wedge the turn)", async () => {
    const hub = createTurnHub({ approvalTimeoutMs: 30 });
    const turn = hub.begin("s1");
    expect(await turn.ask("still there?", [])).toBeNull();
  });

  test("an answer given before the timeout is NOT overridden by it", async () => {
    const hub = createTurnHub({ approvalTimeoutMs: 1000 });
    const turn = hub.begin("s1");
    const answer = turn.ask("pick one", ["a", "b"]);
    const callId = hub.pendingQuestions()[0]!.callId;
    hub.resolveQuestion(callId, "a");
    expect(await answer).toBe("a");
  });

  test("cancel resolves a parked question to null and aborts the turn", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    const answer = turn.ask("which one?", ["a", "b"]);
    expect(hub.cancel("s1")).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect(await answer).toBeNull();
  });

  test("ask after cancel resolves null immediately (already-aborted turn)", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    hub.cancel("s1");
    expect(await turn.ask("late?", [])).toBeNull();
  });
});

describe("rpc/turns - pending questions (the live Needs-you surface)", () => {
  test("a parked question is listed with its details; answering removes it", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1", "T1");
    const answer = turn.ask("Pick a date", ["Thu", "Fri"]);

    const pending = hub.pendingQuestions();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toEqual({
      sessionId: "s1",
      turnId: "T1",
      callId: expect.any(String),
      question: "Pick a date",
      options: ["Thu", "Fri"],
    });

    hub.resolveQuestion(pending[0]!.callId, "Fri");
    await answer;
    expect(hub.pendingQuestions()).toHaveLength(0);
  });

  test("cancel clears a session's pending question", async () => {
    const hub = createTurnHub();
    const turn = hub.begin("s1");
    const answer = turn.ask("which?", ["a", "b"]);
    expect(hub.pendingQuestions()).toHaveLength(1);
    hub.cancel("s1");
    await answer;
    expect(hub.pendingQuestions()).toHaveLength(0);
  });

  test("the timeout clears a pending question", async () => {
    const hub = createTurnHub({ approvalTimeoutMs: 20 });
    const turn = hub.begin("s1");
    const answer = turn.ask("still there?", []);
    expect(await answer).toBeNull(); // timed out
    expect(hub.pendingQuestions()).toHaveLength(0);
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
      humanLoopReason: null,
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

  test("queued messages keep their image attachments", () => {
    const hub = createTurnHub();
    const turnId = hub.enqueue("s1", "look", undefined, [{ imageUrl: "data:image/png;base64,abc", detail: "auto" }]);
    expect(hub.dequeue("s1")).toEqual({
      turnId,
      text: "look",
      images: [{ imageUrl: "data:image/png;base64,abc", detail: "auto" }],
    });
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
    expect(a.events[0]).toEqual({ event: "delta", data: { turnId: "T1", text: "hi", seq: 1 } });
  });
});

describe("rpc/turns - seq-replay (a reconnecting client catches the gap it missed)", () => {
  const textsOf = (events: Array<{ event: string; data: unknown }>): unknown[] =>
    events.map((e) => (e.data as { text?: unknown }).text);

  test("every published frame carries a monotonically increasing per-session seq", () => {
    const hub = createTurnHub();
    const a = collectingSink();
    hub.subscribe("s1", a.sink);
    hub.publish("s1", "delta", { text: "one" });
    hub.publish("s1", "delta", { text: "two" });
    expect((a.events[0]!.data as { seq: number }).seq).toBe(1);
    expect((a.events[1]!.data as { seq: number }).seq).toBe(2);
  });

  test("reconnecting with last_seq replays only the missed frames, then resumes live", () => {
    const hub = createTurnHub();
    const first = collectingSink();
    hub.subscribe("s1", first.sink);
    hub.publish("s1", "delta", { text: "one" }); // seq 1 - this client saw it
    hub.publish("s1", "delta", { text: "two" }); // seq 2 - then it dropped
    hub.publish("s1", "delta", { text: "three" }); // seq 3 - missed while away

    const resumed = collectingSink();
    hub.subscribe("s1", resumed.sink, 1); // reconnect having last seen seq 1
    expect(textsOf(resumed.events)).toEqual(["two", "three"]); // the gap, in order

    hub.publish("s1", "delta", { text: "four" }); // and live continues
    expect(textsOf(resumed.events)).toEqual(["two", "three", "four"]);
  });

  test("buffering happens even with no live subscriber (a client gone the whole turn still catches up)", () => {
    const hub = createTurnHub();
    hub.publish("s1", "delta", { text: "while-away-1" });
    hub.publish("s1", "delta", { text: "while-away-2" });
    const late = collectingSink();
    hub.subscribe("s1", late.sink, 0); // join fresh, asking for everything
    expect(textsOf(late.events)).toEqual(["while-away-1", "while-away-2"]);
  });

  test("subscribing without last_seq replays nothing (only live frames from here on)", () => {
    const hub = createTurnHub();
    hub.publish("s1", "delta", { text: "old" });
    const b = collectingSink();
    hub.subscribe("s1", b.sink); // no sinceSeq -> no replay
    expect(b.events).toHaveLength(0);
    hub.publish("s1", "delta", { text: "new" });
    expect(textsOf(b.events)).toEqual(["new"]);
  });

  test("the per-session buffer is bounded (oldest frames fall out of the replay window)", () => {
    const hub = createTurnHub({ bufferPerSession: 3 });
    for (let i = 1; i <= 5; i++) hub.publish("s1", "delta", { text: `m${i}` });
    const b = collectingSink();
    hub.subscribe("s1", b.sink, 0); // ask for everything; only the last 3 survive
    expect(textsOf(b.events)).toEqual(["m3", "m4", "m5"]);
  });

  test("the number of buffered sessions is bounded (LRU eviction), so the daemon does not grow without limit", () => {
    const hub = createTurnHub({ maxSessions: 2 });
    hub.publish("s1", "delta", { text: "s1" });
    hub.publish("s2", "delta", { text: "s2" });
    hub.publish("s3", "delta", { text: "s3" }); // evicts s1 (least recently used)
    const back = collectingSink();
    hub.subscribe("s1", back.sink, 0); // s1's buffer was evicted -> nothing to replay
    expect(back.events).toHaveLength(0);
  });
});

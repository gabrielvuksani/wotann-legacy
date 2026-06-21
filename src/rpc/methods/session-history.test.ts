import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appendEvent } from "../../sessions/store";
import { scriptedProvider } from "../../providers/scripted";
import { dispatch, methodNames } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";

describe("rpc/session.history", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-session-history-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: { list: () => [], get: () => undefined, has: () => false, riskOf: () => "destructive" },
        rpcMethodNames: methodNames(),
        sessionsDir: dir,
        workspaceRoot: dir,
      },
      turns: createTurnHub(),
    };
  }

  async function seedLongPerceptionSession(): Promise<void> {
    await appendEvent(dir, "s", { kind: "user_message", data: { text: "watch the browser" } });
    for (let i = 0; i < 5; i++) {
      await appendEvent(dir, "s", { kind: "tool_call", data: { id: `r${i}`, name: "browse_screenshot", arguments: {} } });
      await appendEvent(dir, "s", { kind: "tool_result", data: { id: `r${i}`, ok: true, content: `screenshot ${i}`, data: null } });
    }
    await appendEvent(dir, "s", { kind: "tool_call", data: { id: "c", name: "browse_click", arguments: { role: "button", name: "Continue" } } });
    await appendEvent(dir, "s", { kind: "tool_result", data: { id: "c", ok: true, content: "Clicked Continue.", data: null } });
    await appendEvent(dir, "s", { kind: "assistant_message", data: { text: "Done." } });
  }

  test("returns full raw history by default", async () => {
    await seedLongPerceptionSession();
    const res = await dispatch({ id: "h", method: "session.history", params: { sessionId: "s" } }, ctx());
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const events = (res.result as { events: Array<{ kind: string }> }).events;
    expect(events.filter((e) => e.kind === "tool_call")).toHaveLength(6);
    expect(events.some((e) => e.kind === "history_compacted")).toBe(false);
  });

  test("compacts repetitive perception while preserving consequential actions", async () => {
    await seedLongPerceptionSession();
    const res = await dispatch(
      { id: "h", method: "session.history", params: { sessionId: "s", compact: true, keepRecentUnits: 2 } },
      ctx(),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const events = (res.result as { events: Array<{ kind: string; data: Record<string, unknown> }> }).events;
    expect(events.some((e) => e.kind === "history_compacted")).toBe(true);
    expect(JSON.stringify(events)).not.toContain("screenshot 0");
    expect(JSON.stringify(events)).toContain("screenshot 4");
    expect(JSON.stringify(events)).toContain("Clicked Continue.");
  });

  test("reopening a contradicted turn serves the corrected text, not the overclaim", async () => {
    await appendEvent(dir, "c", { kind: "user_message", data: { text: "save the note" } });
    await appendEvent(dir, "c", { kind: "assistant_message", data: { text: "Done - the note was saved." } });
    await appendEvent(dir, "c", { kind: "verification", data: { verdict: "contradicted" } });
    await appendEvent(dir, "c", { kind: "honesty_correction", data: { ok: true } });
    await appendEvent(dir, "c", { kind: "assistant_message_corrected", data: { text: "I could not save the note; the write failed." } });

    const res = await dispatch({ id: "h", method: "session.history", params: { sessionId: "c" } }, ctx());
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    const events = (res.result as { events: Array<{ kind: string; data: Record<string, unknown> }> }).events;
    const assistant = events.find((e) => e.kind === "assistant_message");
    expect(assistant?.data["text"]).toBe("I could not save the note; the write failed.");
    // The reload view shows one honest message, not the overclaim plus a trailing fix-up.
    expect(events.some((e) => e.kind === "assistant_message_corrected")).toBe(false);
    expect(JSON.stringify(events)).not.toContain("Done - the note was saved.");
  });
});
